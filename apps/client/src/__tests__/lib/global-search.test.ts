import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockGlobalSearch, mockGetStatus } = vi.hoisted(() => ({
  mockGlobalSearch: vi.fn(),
  mockGetStatus: vi.fn(),
}));

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    globalSearch: mockGlobalSearch,
    getGlobalIndexStatus: mockGetStatus,
  },
}));

import {
  toGlobalQuery,
  globalResultToSearchResult,
  runGlobalSearch,
  isGlobalIndexReady,
} from '@/lib/global-search';

const hit = {
  path: '/Users/u/Documents/Hợp đồng.pdf',
  name: 'Hợp đồng.pdf',
  extension: 'pdf',
  isDir: false,
  isSymlink: false,
  size: 1234,
  modified: 1_700_000_000,
  cloudOnly: false,
  offline: false,
  root: '/Users/u',
  score: 42,
};

describe('global-search', () => {
  beforeEach(() => {
    mockGlobalSearch.mockReset();
    mockGetStatus.mockReset();
  });

  it('builds a backend query with normalized extensions and null for unset filters', () => {
    expect(toGlobalQuery({ text: '  hop dong ', extensions: ['.PDF', 'Docx'], limit: 50 })).toEqual(
      {
        text: 'hop dong',
        extensions: ['pdf', 'docx'],
        sizeMin: null,
        sizeMax: null,
        modifiedAfter: null,
        scope: null,
        limit: 50,
      },
    );
  });

  it('passes size, date and scope filters through', () => {
    const q = toGlobalQuery({
      text: 'x',
      extensions: [],
      sizeMin: 10,
      sizeMax: 20,
      modifiedAfter: 30,
      scope: '/a',
      limit: 5,
    });
    expect(q).toMatchObject({ sizeMin: 10, sizeMax: 20, modifiedAfter: 30, scope: '/a' });
  });

  it('maps results to the result-list shape', () => {
    expect(globalResultToSearchResult(hit)).toEqual({
      path: hit.path,
      filename: 'Hợp đồng.pdf',
      matches: [],
      score: 42,
      relevance_type: 'metadata',
    });
  });

  it('returns mapped results when the index has data', async () => {
    mockGlobalSearch.mockResolvedValue({
      results: [hit],
      totalMatches: 1,
      elapsedMs: 1,
      entriesSearched: 10,
      scopeIndexed: true,
    });
    const r = await runGlobalSearch({ text: 'hop', extensions: [], limit: 10 });
    expect(r).toHaveLength(1);
    expect(r?.[0].filename).toBe('Hợp đồng.pdf');
  });

  it('returns null (fall back) when the index is empty', async () => {
    mockGlobalSearch.mockResolvedValue({
      results: [],
      totalMatches: 0,
      elapsedMs: 0,
      entriesSearched: 0,
      scopeIndexed: false,
    });
    expect(await runGlobalSearch({ text: 'x', extensions: [], limit: 10 })).toBeNull();
  });

  it('returns null when the command fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockGlobalSearch.mockRejectedValue(new Error('no backend'));
    expect(await runGlobalSearch({ text: 'x', extensions: [], limit: 10 })).toBeNull();
    warn.mockRestore();
  });

  it('reports readiness only when enabled and non-empty', async () => {
    mockGetStatus.mockResolvedValue({ enabled: true, totalEntries: 5 });
    expect(await isGlobalIndexReady()).toBe(true);
    mockGetStatus.mockResolvedValue({ enabled: false, totalEntries: 5 });
    expect(await isGlobalIndexReady()).toBe(false);
    mockGetStatus.mockResolvedValue({ enabled: true, totalEntries: 0 });
    expect(await isGlobalIndexReady()).toBe(false);
    mockGetStatus.mockRejectedValue(new Error('x'));
    expect(await isGlobalIndexReady()).toBe(false);
  });
});
