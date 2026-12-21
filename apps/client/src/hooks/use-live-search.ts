import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  TauriAPI,
  type FileEntry,
  type GlobalQuery,
  type GlobalSearchResponse,
  type GrepSearchMatch,
} from '@/lib/tauri-api';
import { GLOBAL_SEARCH_DEBOUNCE_MS, SEARCH_DEBOUNCE_MS } from '@/lib/constants';
import { isGlobalIndexReady } from '@/lib/global-search';
import {
  CODE_EXTENSIONS,
  DEFAULT_METADATA_FILTERS,
  DOCUMENT_EXTENSIONS,
  IMAGE_EXTENSIONS,
  buildGlobalQuery,
  countActiveMetadataFilters,
  hasAnySearchFilter,
  hasMetadataFilters,
  isAbsolutePath,
  type DatePreset,
  type SearchFilterType,
  type SearchMetadataFilters,
  type SearchScope,
  type SizePreset,
} from '@/lib/search-filters';

// ── Types ────────────────────────────────────────────────────────────────────

export type { SearchFilterType, SearchMetadataFilters, SearchScope, SizePreset, DatePreset };
export { DEFAULT_METADATA_FILTERS };

export interface LiveSearchResult {
  file: FileEntry;
  /** Relevance score: 3 = exact match, 2 = starts with, 1 = contains */
  relevance: number;
  /** Parent directory path */
  parentDir: string;
  /** Relative path from basePath */
  relativePath: string;
  /** The disk holding this entry is currently disconnected */
  offline?: boolean;
  /** macOS cloud placeholder (content not stored locally) */
  cloudOnly?: boolean;
}

export interface GroupedResults {
  parentDir: string;
  items: LiveSearchResult[];
}

// ── Filter helpers (used by findFiles fallback) ──────────────────────────────

const matchesFilter = (file: FileEntry, filter: SearchFilterType): boolean => {
  if (filter === 'all') return true;
  if (filter === 'folders') return file.is_dir;
  if (filter === 'files') return !file.is_dir;

  // Extension-based filters only apply to files
  if (file.is_dir) return false;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (filter === 'documents') return DOCUMENT_EXTENSIONS.has(ext);
  if (filter === 'images') return IMAGE_EXTENSIONS.has(ext);
  if (filter === 'code') return CODE_EXTENSIONS.has(ext);
  return true;
};

// ── Relevance scoring ────────────────────────────────────────────────────────

const scoreRelevance = (name: string, queryParts: string[]): number => {
  const lower = name.toLowerCase();
  let minScore = 3; // Start high and take the minimum across all query parts

  for (const part of queryParts) {
    if (lower === part) {
      // Exact match stays at 3
      continue;
    } else if (lower.startsWith(part)) {
      minScore = Math.min(minScore, 2);
    } else if (lower.includes(part)) {
      minScore = Math.min(minScore, 1);
    } else {
      // Part doesn't match at all
      return 0;
    }
  }

  return minScore;
};

// ── SmartFile global index ──────────────────────────────────────────────────

const toRelativePath = (filePath: string, basePath: string): string => {
  if (!filePath.startsWith(basePath)) return filePath;
  const rel = filePath.slice(basePath.length);
  return rel.startsWith('/') || rel.startsWith('\\') ? rel.slice(1) : rel;
};

type GlobalIndexOutcome = { status: 'ok'; results: LiveSearchResult[] } | { status: 'unavailable' };

/**
 * Search the global metadata index (names and metadata, no disk walk).
 * Returns `{ status: 'unavailable' }` when the index cannot answer: call
 * failed, index is empty (`entriesSearched === 0`), or the scope is not
 * indexed (`scopeIndexed === false`) with no hits.
 */
const searchGlobalIndex = async (
  basePath: string,
  globalQuery: GlobalQuery,
  queryParts: string[],
): Promise<GlobalIndexOutcome> => {
  let res: GlobalSearchResponse;
  try {
    res = await TauriAPI.globalSearch(globalQuery);
  } catch (err) {
    console.warn('Global index search failed:', err);
    return { status: 'unavailable' };
  }

  if (res.entriesSearched === 0) {
    return { status: 'unavailable' };
  }
  if (!res.scopeIndexed && res.results.length === 0) {
    return { status: 'unavailable' };
  }

  // Keep the index's ranking; relevance only drives the row badge.
  // Hidden-file filtering is handled by the index according to user settings.
  const results = res.results.map((r): LiveSearchResult => {
    const sep = r.path.includes('/') ? '/' : '\\';
    const lastSep = r.path.lastIndexOf(sep);
    return {
      file: {
        name: r.name,
        path: r.path,
        is_dir: r.isDir,
        size: r.size,
        modified: r.modified,
        file_type: r.isDir ? 'directory' : r.extension,
        is_readonly: false,
      },
      // Tokens may match a parent folder instead of the name (score 0).
      relevance: queryParts.length === 0 ? 1 : Math.max(1, scoreRelevance(r.name, queryParts)),
      parentDir: lastSep >= 0 ? r.path.slice(0, lastSep) : '',
      relativePath: toRelativePath(r.path, basePath),
      offline: r.offline,
      cloudOnly: r.cloudOnly,
    };
  });

  return { status: 'ok', results };
};

// ── Backend-powered file search (fallback when index cannot answer) ─────────

const searchFiles = async (
  basePath: string,
  searchTerm: string,
  queryParts: string[],
  filter: SearchFilterType,
  maxResults: number,
  abortSignal: { aborted: boolean },
): Promise<LiveSearchResult[]> => {
  // Use the Rust find_files command which walks the directory tree in a single IPC call
  let filePaths: string[];
  try {
    filePaths = await TauriAPI.findFiles(searchTerm, basePath);
  } catch {
    return [];
  }

  if (abortSignal.aborted) return [];

  const results: LiveSearchResult[] = [];

  for (const filePath of filePaths) {
    if (abortSignal.aborted) break;
    if (results.length >= maxResults) break;

    const sep = filePath.includes('/') ? '/' : '\\';
    const pathParts = filePath.split(sep);
    const name = pathParts.pop() || '';

    // Skip hidden files in the folder-walk fallback
    if (name.startsWith('.')) continue;

    const parentDir = pathParts.join(sep);
    // find_files gives no is_dir: approximate it as "no extension". Without a
    // dot, split('.').pop() would return the whole name, so check the dot first.
    const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
    const is_dir = !name.includes('.');

    const entry: FileEntry = {
      name,
      path: filePath,
      is_dir,
      size: 0,
      modified: 0,
      file_type: ext,
      is_readonly: false,
    };

    if (!matchesFilter(entry, filter)) continue;

    const relevance = scoreRelevance(name, queryParts);
    if (relevance === 0) continue;

    let relativePath = filePath;
    if (relativePath.startsWith(basePath)) {
      relativePath = relativePath.slice(basePath.length);
      if (relativePath.startsWith('/') || relativePath.startsWith('\\')) {
        relativePath = relativePath.slice(1);
      }
    }

    results.push({
      file: entry,
      relevance,
      parentDir,
      relativePath,
    });
  }

  // Sort by relevance (desc), then name (asc)
  results.sort((a, b) => {
    if (b.relevance !== a.relevance) return b.relevance - a.relevance;
    return a.file.name.toLowerCase().localeCompare(b.file.name.toLowerCase());
  });

  return results;
};

// ── Main hook ────────────────────────────────────────────────────────────────

const MAX_RESULTS = 250; // Fetch slightly more than 200 so we can show "Show more"
const DISPLAY_LIMIT = 200;

export const useLiveSearch = (basePath: string) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LiveSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [activeFilter, setActiveFilter] = useState<SearchFilterType>('all');
  const [filters, setFilters] = useState<SearchMetadataFilters>(DEFAULT_METADATA_FILTERS);
  const [scope, setScope] = useState<SearchScope>('folder');
  const [filtersUnavailable, setFiltersUnavailable] = useState(false);
  const [displayLimit, setDisplayLimit] = useState(DISPLAY_LIMIT);

  // Content (grep) search state
  const [contentResults, setContentResults] = useState<GrepSearchMatch[]>([]);
  const [isContentSearching, setIsContentSearching] = useState(false);
  const [contentSearchTriggered, setContentSearchTriggered] = useState(false);

  const abortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const contentAbortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // SmartFile: the global index answers in milliseconds, so it gets a short
  // debounce; the folder walk keeps the longer one. Known at mount, then
  // updated by every search (the index is always tried first).
  const globalReadyRef = useRef(false);

  const { extensions: filterExtensions, sizePreset, datePreset } = filters;

  const canToggleScope = useMemo(() => isAbsolutePath(basePath), [basePath]);
  const metadataFiltersActive = useMemo(
    () => hasMetadataFilters({ extensions: filterExtensions, sizePreset, datePreset }),
    [filterExtensions, sizePreset, datePreset],
  );
  const activeMetadataFilterCount = useMemo(
    () => countActiveMetadataFilters({ extensions: filterExtensions, sizePreset, datePreset }),
    [filterExtensions, sizePreset, datePreset],
  );
  const hasActiveFilters = useMemo(
    () =>
      hasAnySearchFilter(activeFilter, { extensions: filterExtensions, sizePreset, datePreset }),
    [activeFilter, filterExtensions, sizePreset, datePreset],
  );

  useEffect(() => {
    let cancelled = false;
    isGlobalIndexReady().then((ready) => {
      if (!cancelled) globalReadyRef.current = ready;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset display limit and any triggered content search whenever query,
  // filter, scope, or basePath changes.
  useEffect(() => {
    setDisplayLimit(DISPLAY_LIMIT);
    contentAbortRef.current.aborted = true;
    setContentResults([]);
    setIsContentSearching(false);
    setContentSearchTriggered(false);
  }, [query, basePath, activeFilter, filterExtensions, sizePreset, datePreset, scope]);

  // Perform the search with debounce
  useEffect(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }

    // Abort any in-progress search so outdated answers never replace newer ones
    abortRef.current.aborted = true;

    const trimmed = query.trim();
    const currentFilters: SearchMetadataFilters = {
      extensions: filterExtensions,
      sizePreset,
      datePreset,
    };
    const metadataActive = hasMetadataFilters(currentFilters);
    const anyFilterActive = hasAnySearchFilter(activeFilter, currentFilters);

    if (!trimmed && !anyFilterActive) {
      setResults([]);
      setIsSearching(false);
      setFiltersUnavailable(false);
      return;
    }

    // Check contradictory filter combinations (e.g. folders + size, empty
    // extension intersection) without calling the backend.
    const feasibilityCheck = buildGlobalQuery({
      text: trimmed,
      basePath,
      scope,
      activeFilter,
      filters: currentFilters,
      limit: MAX_RESULTS,
    });
    if (feasibilityCheck === null) {
      setResults([]);
      setIsSearching(false);
      setFiltersUnavailable(false);
      return;
    }

    setIsSearching(true);
    setFiltersUnavailable(false);

    const debounceMs = globalReadyRef.current ? GLOBAL_SEARCH_DEBOUNCE_MS : SEARCH_DEBOUNCE_MS;
    debounceRef.current = setTimeout(async () => {
      const signal = { aborted: false };
      abortRef.current = signal;

      try {
        // Compute date presets right when the search runs.
        const globalQuery = buildGlobalQuery({
          text: trimmed,
          basePath,
          scope,
          activeFilter,
          filters: currentFilters,
          limit: MAX_RESULTS,
        });

        if (globalQuery === null) {
          if (!signal.aborted) {
            setResults([]);
            setFiltersUnavailable(false);
            setIsSearching(false);
          }
          return;
        }

        const queryParts = trimmed ? trimmed.toLowerCase().split(/\s+/).filter(Boolean) : [];
        const indexOutcome = await searchGlobalIndex(basePath, globalQuery, queryParts);
        if (signal.aborted) return;

        if (indexOutcome.status === 'ok') {
          globalReadyRef.current = true;
          setResults(indexOutcome.results);
          setFiltersUnavailable(false);
          setIsSearching(false);
          return;
        }

        // Fall back to findFiles only when there is text, no metadata filters,
        // and the search is scoped to a real folder.
        const canFallbackToFindFiles =
          Boolean(trimmed) && !metadataActive && globalQuery.scope !== null;

        if (canFallbackToFindFiles) {
          const fallbackResults = await searchFiles(
            basePath,
            trimmed,
            queryParts,
            activeFilter,
            MAX_RESULTS,
            signal,
          );
          if (!signal.aborted) {
            setResults(fallbackResults);
            setFiltersUnavailable(false);
            setIsSearching(false);
          }
          return;
        }

        const indexRequired = metadataActive || (!trimmed && anyFilterActive);
        setResults([]);
        setFiltersUnavailable(indexRequired);
        setIsSearching(false);
      } catch (err) {
        if (!signal.aborted) {
          console.error('Live search error:', err);
          setResults([]);
          setFiltersUnavailable(false);
          setIsSearching(false);
        }
      }
    }, debounceMs);

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      abortRef.current.aborted = true;
    };
  }, [query, basePath, activeFilter, filterExtensions, sizePreset, datePreset, scope]);

  // Group results by parent directory
  const groupedResults = useMemo((): GroupedResults[] => {
    const limited = results.slice(0, displayLimit);
    const groups = new Map<string, LiveSearchResult[]>();

    for (const result of limited) {
      const group = groups.get(result.parentDir);
      if (group) {
        group.push(result);
      } else {
        groups.set(result.parentDir, [result]);
      }
    }

    return Array.from(groups.entries()).map(([parentDir, items]) => ({
      parentDir,
      items,
    }));
  }, [results, displayLimit]);

  // Count of unique parent dirs in displayed results
  const folderCount = useMemo(() => groupedResults.length, [groupedResults]);

  const resultCount = useMemo(
    () => Math.min(results.length, displayLimit),
    [results.length, displayLimit],
  );

  const totalResultCount = results.length;

  const hasMore = results.length > displayLimit;

  const showMore = useCallback(() => {
    setDisplayLimit((prev) => prev + DISPLAY_LIMIT);
  }, []);

  const clearSearch = useCallback(() => {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    abortRef.current.aborted = true;
    contentAbortRef.current.aborted = true;

    setQuery('');
    setActiveFilter('all');
    setFilters(DEFAULT_METADATA_FILTERS);
    setResults([]);
    setIsSearching(false);
    setFiltersUnavailable(false);
    setDisplayLimit(DISPLAY_LIMIT);
    setContentResults([]);
    setIsContentSearching(false);
    setContentSearchTriggered(false);
  }, []);

  const triggerContentSearch = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed || metadataFiltersActive || !isAbsolutePath(basePath) || scope !== 'folder') {
      return;
    }

    contentAbortRef.current.aborted = true;
    const signal = { aborted: false };
    contentAbortRef.current = signal;

    setIsContentSearching(true);
    setContentSearchTriggered(true);
    setContentResults([]);

    try {
      const grepResults = await TauriAPI.grepSearch(trimmed, basePath, 500);
      if (!signal.aborted) {
        setContentResults(grepResults);
      }
    } catch (err) {
      if (!signal.aborted) {
        console.error('Content search error:', err);
        setContentResults([]);
      }
    } finally {
      if (!signal.aborted) {
        setIsContentSearching(false);
      }
    }
  }, [query, basePath, metadataFiltersActive, scope]);

  return {
    query,
    setQuery,
    results,
    groupedResults,
    isSearching,
    resultCount,
    totalResultCount,
    folderCount,
    activeFilter,
    setActiveFilter,
    filters,
    setFilters,
    scope,
    setScope,
    canToggleScope,
    hasActiveFilters,
    hasMetadataFilters: metadataFiltersActive,
    activeMetadataFilterCount,
    filtersUnavailable,
    hasMore,
    showMore,
    displayLimit,
    clearSearch,
    // Content search
    contentResults,
    isContentSearching,
    contentSearchTriggered,
    triggerContentSearch,
  };
};
