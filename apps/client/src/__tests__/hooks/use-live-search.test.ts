import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLiveSearch } from '@/hooks/use-live-search';
import {
  TauriAPI,
  type GlobalResult,
  type GlobalSearchResponse,
  type GrepSearchMatch,
} from '@/lib/tauri-api';
import { BYTES } from '@/lib/constants';

// SEARCH_DEBOUNCE_MS is 300 from constants
vi.mock('@/lib/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/constants')>()),
  SEARCH_DEBOUNCE_MS: 300,
  GLOBAL_SEARCH_DEBOUNCE_MS: 50,
}));

describe('useLiveSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Initial state', () => {
    it('returns empty query and no results initially', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      expect(result.current.query).toBe('');
      expect(result.current.results).toEqual([]);
      expect(result.current.isSearching).toBe(false);
      expect(result.current.resultCount).toBe(0);
      expect(result.current.totalResultCount).toBe(0);
      expect(result.current.folderCount).toBe(0);
      expect(result.current.activeFilter).toBe('all');
      expect(result.current.hasMore).toBe(false);
      expect(result.current.displayLimit).toBe(200);
    });

    it('returns grouped results as empty array', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));
      expect(result.current.groupedResults).toEqual([]);
    });
  });

  describe('setQuery', () => {
    it('updates query state immediately', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setQuery('hello');
      });

      expect(result.current.query).toBe('hello');
    });

    it('sets isSearching to true when query is non-empty', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setQuery('test');
      });

      expect(result.current.isSearching).toBe(true);
    });

    it('clears results and stops searching when query is empty', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setQuery('something');
      });

      act(() => {
        result.current.setQuery('');
      });

      expect(result.current.results).toEqual([]);
      expect(result.current.isSearching).toBe(false);
    });

    it('clears results when query is only whitespace', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setQuery('   ');
      });

      expect(result.current.results).toEqual([]);
      expect(result.current.isSearching).toBe(false);
    });
  });

  describe('Debounced search', () => {
    it('calls TauriAPI.findFiles after debounce delay', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/test/test.txt']);

      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setQuery('test');
      });

      // Before debounce fires
      expect(mockFindFiles).not.toHaveBeenCalled();

      // Advance past the debounce delay (300ms)
      await act(async () => {
        vi.advanceTimersByTime(300);
        // Allow the promise chain to settle
        await vi.runAllTimersAsync();
      });

      expect(mockFindFiles).toHaveBeenCalled();
    });

    it('does not search before debounce delay expires', () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setQuery('test');
      });

      // Only advance 100ms - not enough
      act(() => {
        vi.advanceTimersByTime(100);
      });

      expect(mockFindFiles).not.toHaveBeenCalled();
    });

    it('cancels previous debounce when query changes rapidly', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue([]);

      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setQuery('a');
      });

      act(() => {
        vi.advanceTimersByTime(100);
      });

      act(() => {
        result.current.setQuery('ab');
      });

      act(() => {
        vi.advanceTimersByTime(100);
      });

      act(() => {
        result.current.setQuery('abc');
      });

      // Advance past the debounce from the last query change
      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      // Only the final query reaches the backend; intermediate ones were cancelled.
      expect(mockFindFiles).toHaveBeenCalledTimes(1);
      expect(mockFindFiles).toHaveBeenCalledWith('abc', '/test');
    });
  });

  describe('Search results', () => {
    it('returns matching files after search completes', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/base/hello.txt', '/base/world.txt']);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setQuery('hello');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      expect(result.current.results.length).toBe(1);
      expect(result.current.results[0].file.name).toBe('hello.txt');
      expect(result.current.isSearching).toBe(false);
    });

    it('sorts results by relevance (exact > starts with > contains)', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue([
        '/base/my-test-file.txt',
        '/base/test',
        '/base/testing.txt',
      ]);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setQuery('test');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      // "test" exact match (3), "testing.txt" starts-with (2), "my-test-file.txt" contains (1)
      expect(result.current.results.length).toBe(3);
      expect(result.current.results[0].file.name).toBe('test');
      expect(result.current.results[0].relevance).toBe(3);
      expect(result.current.results[1].file.name).toBe('testing.txt');
      expect(result.current.results[1].relevance).toBe(2);
      expect(result.current.results[2].file.name).toBe('my-test-file.txt');
      expect(result.current.results[2].relevance).toBe(1);
    });

    it('skips hidden files (starting with .)', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/base/.hidden', '/base/visible.txt']);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setQuery('hid');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      // .hidden should be skipped
      expect(result.current.results.length).toBe(0);
    });

    it('handles findFiles errors gracefully', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockRejectedValue(new Error('Permission denied'));

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setQuery('test');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      // Should handle gracefully with empty results
      expect(result.current.results).toEqual([]);
      expect(result.current.isSearching).toBe(false);
    });
  });

  describe('Grouped results', () => {
    it('groups results by parent directory', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/base/test.txt', '/base/sub/test2.txt']);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setQuery('test');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      expect(result.current.groupedResults.map((g) => g.parentDir)).toEqual(['/base', '/base/sub']);
      expect(result.current.folderCount).toBe(2);
    });
  });

  describe('Filters', () => {
    it('defaults to "all" filter', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));
      expect(result.current.activeFilter).toBe('all');
    });

    it('allows changing the active filter', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setActiveFilter('folders');
      });

      expect(result.current.activeFilter).toBe('folders');
    });

    it('filters by folders only', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/base/mydir', '/base/myfile.txt']);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setActiveFilter('folders');
        result.current.setQuery('my');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      expect(result.current.results.length).toBe(1);
      expect(result.current.results[0].file.name).toBe('mydir');
      expect(result.current.results[0].file.is_dir).toBe(true);
    });

    it('filters by files only', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/base/mydir', '/base/myfile.txt']);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setActiveFilter('files');
        result.current.setQuery('my');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      expect(result.current.results.length).toBe(1);
      expect(result.current.results[0].file.name).toBe('myfile.txt');
    });

    it('filters by documents extension', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/base/report.pdf', '/base/report.txt', '/base/report.ts']);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setActiveFilter('documents');
        result.current.setQuery('report');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      const names = result.current.results.map((r) => r.file.name);
      expect(names).toContain('report.pdf');
      expect(names).toContain('report.txt');
      expect(names).not.toContain('report.ts');
    });

    it('filters by images extension', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/base/photo.jpg', '/base/photo.png', '/base/photo.txt']);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setActiveFilter('images');
        result.current.setQuery('photo');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      const names = result.current.results.map((r) => r.file.name);
      expect(names).toContain('photo.jpg');
      expect(names).toContain('photo.png');
      expect(names).not.toContain('photo.txt');
    });

    it('filters by code extension', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      mockFindFiles.mockResolvedValue(['/base/app.tsx', '/base/main.rs', '/base/data.csv']);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setActiveFilter('code');
        result.current.setQuery('a');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      const names = result.current.results.map((r) => r.file.name);
      expect(names).toContain('app.tsx');
      expect(names).toContain('main.rs');
      expect(names).not.toContain('data.csv');
    });

    it('resets displayLimit when filter changes', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.showMore();
      });

      expect(result.current.displayLimit).toBe(400);

      act(() => {
        result.current.setActiveFilter('images');
      });

      expect(result.current.displayLimit).toBe(200);
    });
  });

  describe('Pagination', () => {
    it('showMore increases displayLimit by 200', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      expect(result.current.displayLimit).toBe(200);

      act(() => {
        result.current.showMore();
      });

      expect(result.current.displayLimit).toBe(400);
    });

    it('resets displayLimit when query changes', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.showMore();
      });

      expect(result.current.displayLimit).toBe(400);

      act(() => {
        result.current.setQuery('new search');
      });

      expect(result.current.displayLimit).toBe(200);
    });
  });

  describe('clearSearch', () => {
    it('resets query, results, and searching state', () => {
      const { result } = renderHook(() => useLiveSearch('/test'));

      act(() => {
        result.current.setQuery('something');
      });

      act(() => {
        result.current.clearSearch();
      });

      expect(result.current.query).toBe('');
      expect(result.current.results).toEqual([]);
      expect(result.current.isSearching).toBe(false);
    });
  });

  describe('resultCount and totalResultCount', () => {
    it('resultCount is capped at displayLimit', async () => {
      const mockFindFiles = vi.mocked(TauriAPI.findFiles);
      // Create 250 files that match
      const files = Array.from({ length: 250 }, (_, i) => `/base/test${i}.txt`);
      mockFindFiles.mockResolvedValue(files);

      const { result } = renderHook(() => useLiveSearch('/base'));

      act(() => {
        result.current.setQuery('test');
      });

      await act(async () => {
        vi.advanceTimersByTime(300);
        await vi.runAllTimersAsync();
      });

      expect(result.current.resultCount).toBeLessThanOrEqual(200);
      expect(result.current.totalResultCount).toBe(250);
      expect(result.current.hasMore).toBe(true);
    });
  });

  describe('SmartFile global index', () => {
    const hit = (path: string, isDir = false) => ({
      path,
      name: path.split('/').pop() ?? '',
      extension: isDir ? '' : (path.split('.').pop() ?? ''),
      isDir,
      isSymlink: false,
      size: 42,
      modified: 1_700_000_000,
      cloudOnly: false,
      offline: false,
      root: '/Users/u',
      score: 100,
    });
    const indexAnswer = (results: ReturnType<typeof hit>[]) => ({
      results,
      totalMatches: results.length,
      elapsedMs: 1,
      entriesSearched: 200_000,
      scopeIndexed: true,
    });
    const search = async (basePath: string, text: string) => {
      const view = renderHook(() => useLiveSearch(basePath));
      act(() => {
        view.result.current.setQuery(text);
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });
      return view.result;
    };

    it('answers from the index everywhere when the view is not a folder (Home)', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        indexAnswer([hit('/Users/u/dev/docs/PHASE1_REPORT.md'), hit('/Users/u/Reports', true)]),
      );
      const result = await search('xplorer://home', 'report');

      expect(TauriAPI.globalSearch).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'report', scope: null, kind: null, extensions: [] }),
      );
      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(result.current.results.map((r) => r.file.path)).toEqual([
        '/Users/u/dev/docs/PHASE1_REPORT.md',
        '/Users/u/Reports',
      ]);
      const [file, dir] = result.current.results;
      expect(file.parentDir).toBe('/Users/u/dev/docs');
      expect(file.file.size).toBe(42);
      expect(dir.file.is_dir).toBe(true);
    });

    it('keeps matches whose words are in a parent folder name', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        indexAnswer([hit('/Users/u/invoices/2024/scan.pdf')]),
      );
      const result = await search('/Users/u', 'invoices scan');
      expect(result.current.results).toHaveLength(1);
      expect(result.current.results[0].relativePath).toBe('invoices/2024/scan.pdf');
    });

    it('scopes to the current folder and maps filters to kind and extensions', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(indexAnswer([hit('/Users/u/Docs/a.pdf')]));
      const view = renderHook(() => useLiveSearch('/Users/u/Docs'));
      act(() => {
        view.result.current.setActiveFilter('documents');
        view.result.current.setQuery('a');
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });
      const q = vi.mocked(TauriAPI.globalSearch).mock.calls.at(-1)?.[0];
      expect(q?.scope).toBe('/Users/u/Docs');
      expect(q?.kind).toBe('file');
      expect(q?.extensions).toContain('pdf');
    });

    it('falls back to the folder walk when nothing is found under an unindexed folder', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue({
        ...indexAnswer([]),
        scopeIndexed: false,
      });
      vi.mocked(TauriAPI.findFiles).mockResolvedValue(['/Volumes/X/test.txt']);
      const result = await search('/Volumes/X', 'test');
      expect(TauriAPI.findFiles).toHaveBeenCalledWith('test', '/Volumes/X');
      expect(result.current.results.map((r) => r.file.path)).toEqual(['/Volumes/X/test.txt']);
    });

    it('falls back to the folder walk when the index is empty or fails', async () => {
      vi.mocked(TauriAPI.globalSearch).mockRejectedValue(new Error('not ready'));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.mocked(TauriAPI.findFiles).mockResolvedValue(['/test/test.txt']);
      const result = await search('/test', 'test');
      expect(result.current.results).toHaveLength(1);
      warn.mockRestore();
    });
  });

  describe('Metadata filters, scope and R5 fixes', () => {
    const makeHit = (path: string, overrides: Partial<GlobalResult> = {}): GlobalResult => {
      const isDir = overrides.isDir ?? false;
      const name = path.split('/').pop() ?? '';
      let extension = '';
      if (!isDir && name.includes('.')) {
        extension = name.split('.').pop() ?? '';
      }
      return {
        path,
        name,
        extension,
        isDir,
        isSymlink: false,
        size: 1024,
        modified: 1_700_000_000,
        cloudOnly: false,
        offline: false,
        root: '/Users/u',
        score: 100,
        ...overrides,
      };
    };

    const makeResponse = (
      results: GlobalResult[],
      overrides: Partial<GlobalSearchResponse> = {},
    ): GlobalSearchResponse => ({
      results,
      totalMatches: results.length,
      elapsedMs: 1,
      entriesSearched: 100_000,
      scopeIndexed: true,
      ...overrides,
    });

    beforeEach(() => {
      vi.mocked(TauriAPI.globalSearch).mockReset().mockResolvedValue({
        results: [],
        totalMatches: 0,
        elapsedMs: 0,
        entriesSearched: 0,
        scopeIndexed: false,
      });
      vi.mocked(TauriAPI.findFiles).mockReset().mockResolvedValue([]);
      TauriAPI.grepSearch = vi.fn(async () => [] as GrepSearchMatch[]);
    });

    it('sends exact GlobalQuery with parsed extensions, size, and date computed when search runs', async () => {
      const fixedNow = new Date(2026, 5, 15, 10, 0, 0);
      vi.setSystemTime(fixedNow);
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([makeHit('/Users/u/Docs/report.pdf')]),
      );

      const { result } = renderHook(() => useLiveSearch('/Users/u/Docs'));

      act(() => {
        result.current.setQuery('report');
        result.current.setFilters({
          extensions: 'pdf, .DOCX, pdf',
          sizePreset: '1mb-100mb',
          datePreset: 'last7',
        });
      });

      await act(async () => {
        await vi.runAllTimersAsync();
      });

      const expectedNowSec = Math.floor(Date.now() / 1000);
      expect(TauriAPI.globalSearch).toHaveBeenCalledWith({
        text: 'report',
        extensions: ['pdf', 'docx'],
        kind: null,
        sizeMin: BYTES.MB,
        sizeMax: 100 * BYTES.MB,
        modifiedAfter: expectedNowSec - 7 * 86_400,
        modifiedBefore: null,
        scope: '/Users/u/Docs',
        limit: 250,
      });
      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
    });

    it('intersects type chip extensions with typed extensions and skips backend on empty intersection', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([makeHit('/Users/u/Docs/a.pdf')]),
      );

      const { result } = renderHook(() => useLiveSearch('/Users/u/Docs'));

      // Non-empty intersection: documents chip + "pdf, png" -> ["pdf"]
      act(() => {
        result.current.setActiveFilter('documents');
        result.current.setFilters({
          extensions: 'pdf, png',
          sizePreset: 'any',
          datePreset: 'any',
        });
      });

      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.globalSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          text: '',
          extensions: ['pdf'],
          kind: 'file',
        }),
      );

      vi.mocked(TauriAPI.globalSearch).mockClear();

      // Empty intersection: images chip + "pdf, docx" -> no backend call
      act(() => {
        result.current.setActiveFilter('images');
        result.current.setFilters({
          extensions: 'pdf, docx',
          sizePreset: 'any',
          datePreset: 'any',
        });
      });

      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.globalSearch).not.toHaveBeenCalled();
      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(TauriAPI.grepSearch).not.toHaveBeenCalled();
      expect(result.current.results).toEqual([]);
      expect(result.current.filtersUnavailable).toBe(false);
    });

    it('returns no results without calling backend for folders chip with size or extension filter', async () => {
      const { result } = renderHook(() => useLiveSearch('/Users/u'));

      act(() => {
        result.current.setActiveFilter('folders');
        result.current.setFilters({
          extensions: '',
          sizePreset: 'lt1mb',
          datePreset: 'any',
        });
      });

      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.globalSearch).not.toHaveBeenCalled();
      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(TauriAPI.grepSearch).not.toHaveBeenCalled();
      expect(result.current.results).toEqual([]);

      act(() => {
        result.current.setFilters({
          extensions: 'pdf',
          sizePreset: 'any',
          datePreset: 'any',
        });
      });

      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.globalSearch).not.toHaveBeenCalled();
      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(result.current.results).toEqual([]);
    });

    it('runs a real search with an empty text box when filters are active', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([makeHit('/Users/u/Docs/archive.zip', { size: 2 * BYTES.GB })]),
      );

      const { result } = renderHook(() => useLiveSearch('/Users/u/Docs'));

      act(() => {
        result.current.setFilters({
          extensions: '',
          sizePreset: 'gt1gb',
          datePreset: 'any',
        });
      });

      expect(result.current.hasActiveFilters).toBe(true);
      expect(result.current.hasMetadataFilters).toBe(true);

      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.globalSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          text: '',
          sizeMin: BYTES.GB,
          sizeMax: null,
          scope: '/Users/u/Docs',
        }),
      );
      expect(result.current.results).toHaveLength(1);
      expect(result.current.results[0].file.name).toBe('archive.zip');
    });

    it('supports scope switch: defaults to folder, sends scope null for everywhere, hidden on virtual path', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([makeHit('/Volumes/Backup/notes.md')]),
      );

      const { result: folderHook } = renderHook(() => useLiveSearch('/Users/u/Docs'));
      expect(folderHook.current.canToggleScope).toBe(true);
      expect(folderHook.current.scope).toBe('folder');

      act(() => {
        folderHook.current.setQuery('notes');
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });
      expect(TauriAPI.globalSearch).toHaveBeenLastCalledWith(
        expect.objectContaining({ scope: '/Users/u/Docs' }),
      );

      act(() => {
        folderHook.current.setScope('everywhere');
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });
      expect(TauriAPI.globalSearch).toHaveBeenLastCalledWith(
        expect.objectContaining({ scope: null }),
      );

      const { result: homeHook } = renderHook(() => useLiveSearch('xplorer://home'));
      expect(homeHook.current.canToggleScope).toBe(false);
    });

    it('keeps dot-prefixed hidden files returned by the global index', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([makeHit('/Users/u/project/.env'), makeHit('/Users/u/project/.gitignore')]),
      );

      const { result } = renderHook(() => useLiveSearch('/Users/u/project'));

      act(() => {
        result.current.setQuery('env');
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(result.current.results.map((r) => r.file.name)).toEqual(['.env', '.gitignore']);
    });

    it('does not fall back to findFiles when scopeIndexed is true and index returns 0 matches', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(makeResponse([], { scopeIndexed: true }));

      const { result } = renderHook(() => useLiveSearch('/Users/u/Docs'));

      act(() => {
        result.current.setQuery('nonexistent');
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(result.current.results).toEqual([]);
      expect(result.current.filtersUnavailable).toBe(false);
    });

    it('never calls findFiles with metadata filters and exposes filtersUnavailable when index cannot answer', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // Case 1: scopeIndexed is false with 0 results
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([], { entriesSearched: 1000, scopeIndexed: false }),
      );
      const { result } = renderHook(() => useLiveSearch('/Volumes/External'));

      act(() => {
        result.current.setQuery('doc');
        result.current.setFilters({
          extensions: 'pdf',
          sizePreset: 'any',
          datePreset: 'any',
        });
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(result.current.filtersUnavailable).toBe(true);
      expect(result.current.results).toEqual([]);

      // Case 2: index empty (entriesSearched: 0)
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([], { entriesSearched: 0, scopeIndexed: false }),
      );
      act(() => {
        result.current.setFilters({
          extensions: '',
          sizePreset: 'gt1gb',
          datePreset: 'any',
        });
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(result.current.filtersUnavailable).toBe(true);

      // Case 3: index call fails
      vi.mocked(TauriAPI.globalSearch).mockRejectedValue(new Error('offline'));
      act(() => {
        result.current.setFilters({
          extensions: '',
          sizePreset: 'any',
          datePreset: 'today',
        });
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(result.current.filtersUnavailable).toBe(true);

      warn.mockRestore();
    });

    it('preserves virtual basePath (Home) behavior without filters when index is unavailable', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([], { entriesSearched: 0, scopeIndexed: false }),
      );

      const { result } = renderHook(() => useLiveSearch('xplorer://home'));

      act(() => {
        result.current.setQuery('notes');
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(TauriAPI.findFiles).not.toHaveBeenCalled();
      expect(result.current.results).toEqual([]);
      expect(result.current.filtersUnavailable).toBe(false);
    });

    it('never calls grepSearch with metadata filters, empty text, virtual basePath, or everywhere scope', async () => {
      const { result } = renderHook(() => useLiveSearch('/Users/u/Docs'));

      // With metadata filters
      act(() => {
        result.current.setQuery('needle');
        result.current.setFilters({ extensions: 'txt', sizePreset: 'any', datePreset: 'any' });
      });
      await act(async () => {
        await result.current.triggerContentSearch();
      });
      expect(TauriAPI.grepSearch).not.toHaveBeenCalled();

      // With everywhere scope
      act(() => {
        result.current.setFilters({ extensions: '', sizePreset: 'any', datePreset: 'any' });
        result.current.setScope('everywhere');
      });
      await act(async () => {
        await result.current.triggerContentSearch();
      });
      expect(TauriAPI.grepSearch).not.toHaveBeenCalled();

      // With empty text
      act(() => {
        result.current.setScope('folder');
        result.current.setQuery('');
      });
      await act(async () => {
        await result.current.triggerContentSearch();
      });
      expect(TauriAPI.grepSearch).not.toHaveBeenCalled();

      // With virtual basePath
      const { result: homeHook } = renderHook(() => useLiveSearch('xplorer://home'));
      act(() => {
        homeHook.current.setQuery('needle');
      });
      await act(async () => {
        await homeHook.current.triggerContentSearch();
      });
      expect(TauriAPI.grepSearch).not.toHaveBeenCalled();

      // Allowed: text + no metadata filters + absolute basePath + folder scope
      act(() => {
        result.current.setQuery('needle');
      });
      await act(async () => {
        await result.current.triggerContentSearch();
      });
      expect(TauriAPI.grepSearch).toHaveBeenCalledWith('needle', '/Users/u/Docs', 500);
    });

    it('populates offline and cloudOnly from GlobalResult', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(
        makeResponse([
          makeHit('/Volumes/USB/backup.tar', { offline: true, cloudOnly: false }),
          makeHit('/Users/u/iCloud/deck.key', { offline: false, cloudOnly: true }),
        ]),
      );

      const { result } = renderHook(() => useLiveSearch('/Users/u'));

      act(() => {
        result.current.setScope('everywhere');
        result.current.setQuery('a');
      });
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(result.current.results[0].offline).toBe(true);
      expect(result.current.results[0].cloudOnly).toBe(false);
      expect(result.current.results[1].offline).toBe(false);
      expect(result.current.results[1].cloudOnly).toBe(true);
    });

    it('clearSearch clears text and all filters; changing filters or scope resets displayLimit and content search', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(makeResponse([]));
      TauriAPI.grepSearch = vi.fn(async () => [
        { file: '/Users/u/a.txt', line: 1, content: 'hello', filename: 'a.txt' },
      ]);

      const { result } = renderHook(() => useLiveSearch('/Users/u'));

      act(() => {
        result.current.setQuery('hello');
      });
      act(() => {
        result.current.showMore();
      });
      await act(async () => {
        await result.current.triggerContentSearch();
      });

      expect(result.current.displayLimit).toBe(400);
      expect(result.current.contentSearchTriggered).toBe(true);
      expect(result.current.contentResults).toHaveLength(1);

      // Changing scope resets displayLimit and content search
      act(() => {
        result.current.setScope('everywhere');
      });
      expect(result.current.displayLimit).toBe(200);
      expect(result.current.contentSearchTriggered).toBe(false);
      expect(result.current.contentResults).toEqual([]);

      // Changing metadata filters resets displayLimit
      act(() => {
        result.current.showMore();
      });
      expect(result.current.displayLimit).toBe(400);

      act(() => {
        result.current.setActiveFilter('documents');
        result.current.setFilters({ extensions: 'pdf', sizePreset: 'lt1mb', datePreset: 'today' });
      });
      expect(result.current.displayLimit).toBe(200);

      // clearSearch resets text, type chip, and metadata filters
      act(() => {
        result.current.clearSearch();
      });
      expect(result.current.query).toBe('');
      expect(result.current.activeFilter).toBe('all');
      expect(result.current.filters).toEqual({
        extensions: '',
        sizePreset: 'any',
        datePreset: 'any',
      });
      expect(result.current.hasActiveFilters).toBe(false);
      expect(result.current.filtersUnavailable).toBe(false);
    });

    it('discards outdated responses when a newer filter or scope request finishes first', async () => {
      let resolveFirst!: (val: GlobalSearchResponse) => void;
      let resolveSecond!: (val: GlobalSearchResponse) => void;

      const firstPromise = new Promise<GlobalSearchResponse>((resolve) => {
        resolveFirst = resolve;
      });
      const secondPromise = new Promise<GlobalSearchResponse>((resolve) => {
        resolveSecond = resolve;
      });

      vi.mocked(TauriAPI.globalSearch)
        .mockReturnValueOnce(firstPromise)
        .mockReturnValueOnce(secondPromise);

      const { result } = renderHook(() => useLiveSearch('/Users/u'));

      // Fire first request
      act(() => {
        result.current.setFilters({ extensions: 'pdf', sizePreset: 'any', datePreset: 'any' });
      });
      act(() => {
        vi.advanceTimersByTime(300);
      });

      // Change filter and fire second request before first resolves
      act(() => {
        result.current.setFilters({ extensions: 'docx', sizePreset: 'any', datePreset: 'any' });
      });
      act(() => {
        vi.advanceTimersByTime(300);
      });

      expect(TauriAPI.globalSearch).toHaveBeenCalledTimes(2);

      // Second request resolves first
      await act(async () => {
        resolveSecond(makeResponse([makeHit('/Users/u/new.docx')]));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(result.current.results.map((r) => r.file.name)).toEqual(['new.docx']);

      // Stale first request resolves later — must NOT overwrite newer results
      await act(async () => {
        resolveFirst(makeResponse([makeHit('/Users/u/stale.pdf')]));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(result.current.results.map((r) => r.file.name)).toEqual(['new.docx']);
    });
  });
});
