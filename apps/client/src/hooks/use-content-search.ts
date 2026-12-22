import { useEffect, useMemo, useState } from 'react';
import { TauriAPI, type ContentQuery, type ContentResult } from '@/lib/tauri-api';
import { CONTENT_SEARCH_DEBOUNCE_MS } from '@/lib/constants';
import {
  buildGlobalQuery,
  type SearchFilterType,
  type SearchMetadataFilters,
  type SearchScope,
} from '@/lib/search-filters';
import type { LiveSearchResult } from '@/hooks/use-live-search';

const LIMIT = 50;
/** One letter is in every document */
const MIN_LETTERS = 2;

interface ContentSearchOptions {
  query: string;
  basePath: string;
  activeFilter: SearchFilterType;
  filters: SearchMetadataFilters;
  scope: SearchScope;
  /** False while another kind of search is on screen */
  active: boolean;
}

export interface ContentSearchState {
  /** The user has switched on the search inside documents */
  available: boolean;
  results: ContentResult[];
  /** There are more files than shown */
  more: boolean;
  isSearching: boolean;
}

/** `null`: no document can match, so there is nothing to ask */
const buildQuery = ({
  query,
  basePath,
  activeFilter,
  filters,
  scope,
}: ContentSearchOptions): ContentQuery | null => {
  const text = query.trimStart();
  if (Array.from(text.trim()).length < MIN_LETTERS) return null;
  if (activeFilter === 'folders' || activeFilter === 'images') return null;
  const q = buildGlobalQuery({ text, basePath, scope, activeFilter, filters, limit: LIMIT });
  if (!q) return null;
  return {
    text,
    extensions: q.extensions,
    sizeMin: q.sizeMin ?? undefined,
    sizeMax: q.sizeMax ?? undefined,
    modifiedAfter: q.modifiedAfter ?? undefined,
    modifiedBefore: q.modifiedBefore ?? undefined,
    scope: q.scope ?? undefined,
    limit: LIMIT,
  };
};

const NOTHING = { results: [] as ContentResult[], more: false };

/** Files whose text matches the query, next to the search by name. */
export const useContentSearch = (options: ContentSearchOptions): ContentSearchState => {
  const { query, basePath, activeFilter, scope, active } = options;
  const { extensions, sizePreset, datePreset } = options.filters;
  const [available, setAvailable] = useState(false);
  const [found, setFound] = useState(NOTHING);
  const [isSearching, setIsSearching] = useState(false);

  // Settings are another page: this hook starts again after a visit there
  useEffect(() => {
    let cancelled = false;
    TauriAPI.getContentIndexSettings()
      .then((settings) => {
        if (!cancelled) setAvailable(settings.enabled);
      })
      .catch((err) => console.error('Failed to load content search settings:', err));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const q =
      available && active
        ? buildQuery({
            query,
            basePath,
            activeFilter,
            filters: { extensions, sizePreset, datePreset },
            scope,
            active,
          })
        : null;
    // Results of the previous query would look like results of this one
    setFound(NOTHING);
    setIsSearching(q !== null);
    if (!q) return undefined;

    let outdated = false;
    const timer = setTimeout(async () => {
      try {
        const response = await TauriAPI.contentSearch(q);
        if (outdated || response.cancelled) return;
        setFound({ results: response.results, more: response.more });
      } catch (err) {
        if (!outdated) console.error('Content search failed:', err);
      }
      if (!outdated) setIsSearching(false);
    }, CONTENT_SEARCH_DEBOUNCE_MS);
    return () => {
      outdated = true;
      clearTimeout(timer);
    };
  }, [available, active, query, basePath, activeFilter, extensions, sizePreset, datePreset, scope]);

  return useMemo(() => ({ available, isSearching, ...found }), [available, isSearching, found]);
};

/** The shape rows, keyboard and file actions of the search by name work with */
export const toLiveResult = (r: ContentResult): LiveSearchResult => ({
  file: {
    name: r.name,
    path: r.path,
    is_dir: false,
    size: r.size,
    modified: r.modified,
    file_type: r.extension,
    is_readonly: false,
  },
  relevance: 0,
  parentDir: r.path.slice(0, -(r.name.length + 1)) || r.path.slice(0, 1),
  relativePath: r.path,
  offline: r.offline,
});
