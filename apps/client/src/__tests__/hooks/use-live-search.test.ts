import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useLiveSearch } from '@/hooks/use-live-search';
import { TauriAPI } from '@/lib/tauri-api';

// SEARCH_DEBOUNCE_MS is 300 from constants
vi.mock('@/lib/constants', () => ({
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

    it('falls back to the folder walk when nothing is found under a folder', async () => {
      vi.mocked(TauriAPI.globalSearch).mockResolvedValue(indexAnswer([]));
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
});
