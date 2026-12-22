import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { toLiveResult, useContentSearch } from '@/hooks/use-content-search';
import { DEFAULT_METADATA_FILTERS } from '@/lib/search-filters';
import { TauriAPI, type ContentResult, type ContentSearchResponse } from '@/lib/tauri-api';

const result = (path: string): ContentResult => ({
  path,
  name: path.split('/').pop() ?? '',
  extension: 'pdf',
  size: 10,
  modified: 5,
  offline: false,
  matched: 'phrase',
  excerpt: null,
});
const answer = (...paths: string[]): ContentSearchResponse => ({
  results: paths.map(result),
  more: false,
  cancelled: false,
  elapsedMs: 1,
});

type Options = Parameters<typeof useContentSearch>[0];
const base: Options = {
  query: '',
  basePath: '/docs',
  activeFilter: 'all',
  filters: DEFAULT_METADATA_FILTERS,
  scope: 'folder',
  active: true,
};

describe('useContentSearch', () => {
  const search = vi.mocked(TauriAPI.contentSearch);
  const settings = vi.mocked(TauriAPI.getContentIndexSettings);

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    search.mockResolvedValue(answer('/docs/a.pdf'));
    const off = await TauriAPI.getContentIndexSettings();
    settings.mockResolvedValue({ ...off, enabled: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const start = async (options: Partial<Options>) => {
    const hook = renderHook((props: Options) => useContentSearch(props), {
      initialProps: { ...base, ...options },
    });
    await wait(0);
    return hook;
  };

  it('asks for the folder on screen, with the filters', async () => {
    const { result: r } = await start({
      query: ' hop dong ',
      activeFilter: 'documents',
      filters: { extensions: 'pdf', sizePreset: 'lt1mb', datePreset: 'any' },
    });
    expect(r.current).toMatchObject({ available: true, isSearching: true, results: [] });
    await wait(200);
    expect(search).toHaveBeenCalledTimes(1);
    // The space at the end tells that the last word is complete
    expect(search.mock.calls[0][0]).toMatchObject({
      text: 'hop dong ',
      scope: '/docs',
      extensions: ['pdf'],
      sizeMax: 1024 * 1024,
    });
    expect(r.current.isSearching).toBe(false);
    expect(r.current.results.map((x) => x.path)).toEqual(['/docs/a.pdf']);
  });

  it('stays quiet when it is off or nothing can match', async () => {
    settings.mockResolvedValueOnce({ enabled: false } as never);
    const { result: off } = await start({ query: 'report' });
    expect(off.current.available).toBe(false);
    for (const options of [
      { query: 'a' },
      { query: 'report', active: false },
      { query: 'report', activeFilter: 'folders' as const },
      { query: 'report', activeFilter: 'images' as const },
    ]) {
      const { result: r } = await start(options);
      expect(r.current.isSearching).toBe(false);
    }
    await wait(500);
    expect(search).not.toHaveBeenCalled();
  });

  it('shows only the answer to the latest query', async () => {
    let answerFirst: (r: ContentSearchResponse) => void = () => {};
    search.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    const { result: r, rerender } = await start({ query: 'first' });
    await wait(200);
    search.mockResolvedValueOnce(answer('/docs/second.pdf'));
    rerender({ ...base, query: 'second' });
    expect(r.current.results).toEqual([]);
    await wait(200);
    await act(async () => answerFirst(answer('/docs/first.pdf')));
    expect(r.current.results.map((x) => x.name)).toEqual(['second.pdf']);
  });

  it('survives an error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    search.mockRejectedValueOnce(new Error('database is busy'));
    const { result: r } = await start({ query: 'report' });
    await wait(200);
    expect(r.current).toMatchObject({ isSearching: false, results: [] });
    error.mockRestore();
  });

  it('gives files the shape the list works with', () => {
    expect(toLiveResult(result('/docs/a.pdf'))).toMatchObject({
      parentDir: '/docs',
      file: { name: 'a.pdf', path: '/docs/a.pdf', is_dir: false },
    });
    expect(toLiveResult(result('/a.pdf')).parentDir).toBe('/');
  });
});
