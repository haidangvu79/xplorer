import { TauriAPI, type GlobalQuery, type GlobalResult, type SearchResult } from '@/lib/tauri-api';

export interface GlobalSearchParams {
  text: string;
  extensions: string[];
  sizeMin?: number;
  sizeMax?: number;
  /** Unix seconds */
  modifiedAfter?: number;
  /** Absolute folder to search under; undefined = everywhere */
  scope?: string;
  limit: number;
}

/** Build the backend query from the search box state. */
export const toGlobalQuery = (p: GlobalSearchParams): GlobalQuery => ({
  text: p.text.trim(),
  extensions: p.extensions.map((e) => e.toLowerCase().replace(/^\./, '')),
  sizeMin: p.sizeMin ?? null,
  sizeMax: p.sizeMax ?? null,
  modifiedAfter: p.modifiedAfter ?? null,
  scope: p.scope ?? null,
  limit: p.limit,
});

/** Map a global index hit to the SearchResult shape the result list renders. */
export const globalResultToSearchResult = (r: GlobalResult): SearchResult => ({
  path: r.path,
  filename: r.name,
  matches: [],
  score: r.score,
  relevance_type: 'metadata',
});

/**
 * Query the global metadata index. Returns `null` when the index cannot be
 * used (not built yet, disabled, or the command failed) so the caller can fall
 * back to the older search paths.
 */
export const runGlobalSearch = async (p: GlobalSearchParams): Promise<SearchResult[] | null> => {
  try {
    const res = await TauriAPI.globalSearch(toGlobalQuery(p));
    if (res.entriesSearched === 0) return null;
    return res.results.map(globalResultToSearchResult);
  } catch (err) {
    console.warn('Global index search failed:', err);
    return null;
  }
};

/** True when the global index has data to search. */
export const isGlobalIndexReady = async (): Promise<boolean> => {
  try {
    const status = await TauriAPI.getGlobalIndexStatus();
    return status.enabled && status.totalEntries > 0;
  } catch {
    return false;
  }
};
