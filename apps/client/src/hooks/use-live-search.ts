import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  TauriAPI,
  type FileEntry,
  type GlobalSearchResponse,
  type GrepSearchMatch,
} from '@/lib/tauri-api';
import { GLOBAL_SEARCH_DEBOUNCE_MS, SEARCH_DEBOUNCE_MS } from '@/lib/constants';
import { isGlobalIndexReady } from '@/lib/global-search';

// ── Types ────────────────────────────────────────────────────────────────────

export type SearchFilterType = 'all' | 'files' | 'folders' | 'documents' | 'images' | 'code';

export interface LiveSearchResult {
  file: FileEntry;
  /** Relevance score: 3 = exact match, 2 = starts with, 1 = contains */
  relevance: number;
  /** Parent directory path */
  parentDir: string;
  /** Relative path from basePath */
  relativePath: string;
}

export interface GroupedResults {
  parentDir: string;
  items: LiveSearchResult[];
}

// ── Extension sets for filter matching ────────────────────────────────────────

const DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  'rtf',
  'txt',
  'csv',
  'md',
]);

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'bmp',
  'svg',
  'webp',
  'ico',
  'tiff',
  'tif',
  'avif',
  'heic',
  'heif',
]);

const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'rs',
  'py',
  'go',
  'java',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'rb',
  'php',
  'swift',
  'kt',
  'scala',
  'vue',
  'svelte',
  'css',
  'scss',
  'less',
  'html',
  'json',
  'yaml',
  'yml',
  'toml',
  'xml',
  'sh',
  'bash',
  'sql',
  'lua',
  'r',
  'dart',
  'zig',
  'nim',
]);

// ── Filter helpers ───────────────────────────────────────────────────────────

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

const FILTER_EXTENSIONS: Partial<Record<SearchFilterType, Set<string>>> = {
  documents: DOCUMENT_EXTENSIONS,
  images: IMAGE_EXTENSIONS,
  code: CODE_EXTENSIONS,
};

const isAbsolutePath = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);

const toRelativePath = (filePath: string, basePath: string): string => {
  if (!filePath.startsWith(basePath)) return filePath;
  const rel = filePath.slice(basePath.length);
  return rel.startsWith('/') || rel.startsWith('\\') ? rel.slice(1) : rel;
};

/**
 * Search the global metadata index (names and paths, no disk walk). Searches
 * under `basePath` when it is a real folder, everywhere otherwise (Home and
 * other virtual views). Returns `null` when the caller should fall back to the
 * folder walk: index empty or unavailable, or nothing found under a folder
 * (it may be outside the indexed roots, or hidden).
 */
const searchGlobalIndex = async (
  basePath: string,
  searchTerm: string,
  queryParts: string[],
  filter: SearchFilterType,
  maxResults: number,
): Promise<LiveSearchResult[] | null> => {
  const scope = isAbsolutePath(basePath) ? basePath : null;
  const extensions = FILTER_EXTENSIONS[filter];
  let kind: 'file' | 'dir' | null = null;
  if (filter === 'folders') kind = 'dir';
  else if (filter === 'files' || extensions) kind = 'file';
  let res: GlobalSearchResponse;
  try {
    res = await TauriAPI.globalSearch({
      text: searchTerm,
      extensions: extensions ? [...extensions] : [],
      kind,
      scope,
      limit: maxResults,
    });
  } catch (err) {
    console.warn('Global index search failed:', err);
    return null;
  }
  if (res.entriesSearched === 0) return null;
  if (res.results.length === 0 && scope) return null;

  // Keep the index's ranking; relevance only drives the row badge.
  return res.results
    .filter((r) => !r.name.startsWith('.'))
    .map((r) => {
      const sep = r.path.includes('/') ? '/' : '\\';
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
        relevance: Math.max(1, scoreRelevance(r.name, queryParts)),
        parentDir: r.path.slice(0, r.path.lastIndexOf(sep)),
        relativePath: toRelativePath(r.path, basePath),
      };
    });
};

// ── Backend-powered file search ─────────────────────────────────────────────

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

    // Skip hidden files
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
  const [displayLimit, setDisplayLimit] = useState(DISPLAY_LIMIT);

  const abortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // SmartFile: the global index answers in milliseconds, so it gets a short
  // debounce; the folder walk keeps the longer one. Known at mount, then
  // updated by every search (the index is always tried first).
  const globalReadyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    isGlobalIndexReady().then((ready) => {
      if (!cancelled) globalReadyRef.current = ready;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset display limit when query or filter changes
  useEffect(() => {
    setDisplayLimit(DISPLAY_LIMIT);
  }, [query, activeFilter]);

  // Perform the search with debounce
  useEffect(() => {
    // Clear any pending debounce
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }

    // Abort any in-progress search
    abortRef.current.aborted = true;

    const trimmed = query.trim();

    if (!trimmed) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);

    const debounceMs = globalReadyRef.current ? GLOBAL_SEARCH_DEBOUNCE_MS : SEARCH_DEBOUNCE_MS;
    debounceRef.current = setTimeout(async () => {
      const signal = { aborted: false };
      abortRef.current = signal;

      try {
        const queryParts = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
        const fromIndex = await searchGlobalIndex(
          basePath,
          trimmed,
          queryParts,
          activeFilter,
          MAX_RESULTS,
        );
        if (signal.aborted) return;
        if (fromIndex) globalReadyRef.current = true;
        const searchResults =
          fromIndex ??
          (await searchFiles(basePath, trimmed, queryParts, activeFilter, MAX_RESULTS, signal));

        if (!signal.aborted) {
          setResults(searchResults);
          setIsSearching(false);
        }
      } catch (err) {
        if (!signal.aborted) {
          console.error('Live search error:', err);
          setResults([]);
          setIsSearching(false);
        }
      }
    }, debounceMs);

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
      abortRef.current.aborted = true;
    };
  }, [query, basePath, activeFilter]);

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
    setQuery('');
    setResults([]);
    setIsSearching(false);
    setContentResults([]);
    setIsContentSearching(false);
    setContentSearchTriggered(false);
  }, []);

  // ── Content (grep) search ───────────────────────────────────────────────
  const [contentResults, setContentResults] = useState<GrepSearchMatch[]>([]);
  const [isContentSearching, setIsContentSearching] = useState(false);
  const [contentSearchTriggered, setContentSearchTriggered] = useState(false);

  // Reset content search when query changes
  useEffect(() => {
    setContentResults([]);
    setIsContentSearching(false);
    setContentSearchTriggered(false);
  }, [query, activeFilter]);

  const triggerContentSearch = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) return;

    setIsContentSearching(true);
    setContentSearchTriggered(true);
    setContentResults([]);

    try {
      const grepResults = await TauriAPI.grepSearch(trimmed, basePath, 500);
      setContentResults(grepResults);
    } catch (err) {
      console.error('Content search error:', err);
      setContentResults([]);
    } finally {
      setIsContentSearching(false);
    }
  }, [query, basePath]);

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
