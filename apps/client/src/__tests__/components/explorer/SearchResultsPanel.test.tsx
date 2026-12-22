import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import SearchResultsPanel from '@/components/explorer/SearchResultsPanel';
import { useLiveSearch, type LiveSearchResult } from '@/hooks/use-live-search';
import { toast } from '@/hooks/use-toast';
import { isMac } from '@/lib/constants';
import { TauriAPI } from '@/lib/tauri-api';
import { DEFAULT_METADATA_FILTERS } from '@/lib/search-filters';
import { saveAdvancedFeatures } from '@/lib/ui-state';

const mockSetQuery = vi.fn();
const mockSetActiveFilter = vi.fn();
const mockSetFilters = vi.fn();
const mockSetScope = vi.fn();
const mockShowMore = vi.fn();
const mockClearSearch = vi.fn();
const mockTriggerContentSearch = vi.fn();

type LiveSearchHookValue = ReturnType<typeof useLiveSearch>;

const makeLiveSearchState = (
  overrides: Partial<LiveSearchHookValue> = {},
): LiveSearchHookValue => ({
  query: '',
  setQuery: mockSetQuery,
  results: [],
  groupedResults: [],
  isSearching: false,
  resultCount: 0,
  totalResultCount: 0,
  folderCount: 0,
  activeFilter: 'all',
  setActiveFilter: mockSetActiveFilter,
  filters: DEFAULT_METADATA_FILTERS,
  setFilters: mockSetFilters,
  scope: 'folder',
  setScope: mockSetScope,
  canToggleScope: true,
  hasActiveFilters: false,
  hasMetadataFilters: false,
  activeMetadataFilterCount: 0,
  filtersUnavailable: false,
  hasMore: false,
  showMore: mockShowMore,
  displayLimit: 200,
  clearSearch: mockClearSearch,
  contentResults: [],
  isContentSearching: false,
  contentSearchTriggered: false,
  triggerContentSearch: mockTriggerContentSearch,
  ...overrides,
});

vi.mock('@/hooks/use-live-search', () => ({
  useLiveSearch: vi.fn(() => makeLiveSearchState()),
}));

vi.mock('@/lib/utils', () => ({
  formatFileSize: vi.fn((bytes: number) => `${bytes} B`),
  getFileIcon: vi.fn((file: { is_dir: boolean; name: string }) => (file.is_dir ? '📁' : '📄')),
}));

vi.mock('@/hooks/use-toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-toast')>()),
  toast: vi.fn(),
}));

const mockScrollToIndex = vi.fn();

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: vi.fn(() => ({
    getTotalSize: () => 0,
    getVirtualItems: () => [],
    scrollToIndex: mockScrollToIndex,
  })),
}));

describe('SearchResultsPanel', () => {
  const defaultProps = {
    basePath: 'C:\\Projects',
    navigateToPath: vi.fn(),
    onFileSelect: vi.fn(),
    onFileOpen: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Rendering', () => {
    it('renders search input', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      expect(screen.getByLabelText('Search files and folders')).toBeInTheDocument();
    });

    it('renders filter chips', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      expect(screen.getByText('All')).toBeInTheDocument();
      expect(screen.getByText('Files')).toBeInTheDocument();
      expect(screen.getByText('Folders')).toBeInTheDocument();
      expect(screen.getByText('Documents')).toBeInTheDocument();
      expect(screen.getByText('Images')).toBeInTheDocument();
      expect(screen.getByText('Code')).toBeInTheDocument();
    });

    it('renders results list container', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      expect(screen.getByRole('listbox')).toBeInTheDocument();
    });
  });

  describe('Empty state', () => {
    it('shows placeholder text when no query', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      expect(screen.getByText('Type to search files and folders')).toBeInTheDocument();
    });

    it('shows keyboard shortcut hint', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      expect(screen.getByText('Ctrl+Shift+F to toggle this panel')).toBeInTheDocument();
    });
  });

  describe('Search input', () => {
    it('calls setQuery when typing', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      const input = screen.getByLabelText('Search files and folders');
      fireEvent.change(input, { target: { value: 'test' } });
      expect(mockSetQuery).toHaveBeenCalledWith('test');
    });
  });

  describe('Filter chips', () => {
    it('calls setActiveFilter when chip is clicked', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      fireEvent.click(screen.getByText('Documents'));
      expect(mockSetActiveFilter).toHaveBeenCalledWith('documents');
    });

    it('marks active filter with aria-pressed', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      const allChip = screen.getByText('All');
      expect(allChip).toHaveAttribute('aria-pressed', 'true');
    });
  });

  describe('With search results', () => {
    it('shows results list via useLiveSearch hook', async () => {
      // The results are rendered via the virtualizer, which is mocked
      // This test verifies that the hook is properly integrated
      const { useLiveSearch } = await import('@/hooks/use-live-search');
      (useLiveSearch as unknown).mockReturnValue({
        query: 'test',
        setQuery: mockSetQuery,
        groupedResults: [
          {
            parentDir: 'C:\\Projects',
            items: [
              {
                file: {
                  name: 'test.txt',
                  path: 'C:\\Projects\\test.txt',
                  size: 100,
                  is_dir: false,
                  modified: 0,
                  file_type: 'text',
                },
                relevance: 3,
                parentDir: 'C:\\Projects',
                relativePath: 'test.txt',
              },
            ],
          },
        ],
        isSearching: false,
        resultCount: 1,
        totalResultCount: 1,
        folderCount: 1,
        activeFilter: 'all',
        setActiveFilter: mockSetActiveFilter,
        hasMore: false,
        showMore: mockShowMore,
        clearSearch: mockClearSearch,
      });

      render(<SearchResultsPanel {...defaultProps} />);

      // Status line should show result count
      expect(screen.getByText(/Found 1 file in 1 folder/)).toBeInTheDocument();
    });
  });

  describe('Keyboard navigation', () => {
    it('calls clearSearch on Escape in input', () => {
      render(<SearchResultsPanel {...defaultProps} />);
      const input = screen.getByLabelText('Search files and folders');
      fireEvent.keyDown(input, { key: 'Escape' });
      expect(mockClearSearch).toHaveBeenCalled();
    });

    it('calls clearSearch on Escape pressed inside filter inputs', () => {
      vi.mocked(useLiveSearch).mockReturnValue(makeLiveSearchState());
      render(<SearchResultsPanel {...defaultProps} />);

      fireEvent.click(screen.getByRole('button', { name: /toggle/i }));
      const extInput = screen.getByLabelText('extensions');
      fireEvent.keyDown(extInput, { key: 'Escape' });

      expect(mockClearSearch).toHaveBeenCalledTimes(1);
    });
  });

  describe('Filter-only search, scope, unavailable index and content search fixes', () => {
    beforeEach(() => {
      vi.mocked(useLiveSearch).mockReturnValue(makeLiveSearchState());
    });

    it('treats empty text with active filters as a real search (no EmptyState)', () => {
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: '',
          hasActiveFilters: true,
          hasMetadataFilters: true,
          activeMetadataFilterCount: 1,
          filters: { extensions: 'pdf', sizePreset: 'any', datePreset: 'any' },
          resultCount: 0,
        }),
      );

      render(<SearchResultsPanel {...defaultProps} />);

      expect(screen.queryByText('Type to search files and folders')).not.toBeInTheDocument();
      expect(screen.getAllByText('noMatchingFiles').length).toBeGreaterThanOrEqual(1);
      expect(mockTriggerContentSearch).not.toHaveBeenCalled();
    });

    it('shows scope switch for absolute basePath and hides it for virtual basePath', () => {
      const { rerender } = render(
        <SearchResultsPanel {...defaultProps} basePath="/Users/u/Docs" />,
      );
      expect(screen.getByRole('button', { name: 'scopeFolder' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'scopeEverywhere' })).toBeInTheDocument();

      vi.mocked(useLiveSearch).mockReturnValue(makeLiveSearchState({ canToggleScope: false }));
      rerender(<SearchResultsPanel {...defaultProps} basePath="xplorer://home" />);
      expect(screen.queryByRole('button', { name: 'scopeFolder' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'scopeEverywhere' })).not.toBeInTheDocument();
    });

    it('shows filters unavailable message instead of no results and skips AutoContentSearch', () => {
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: 'report',
          hasActiveFilters: true,
          hasMetadataFilters: true,
          activeMetadataFilterCount: 1,
          filters: { extensions: 'pdf', sizePreset: 'any', datePreset: 'any' },
          filtersUnavailable: true,
          resultCount: 0,
        }),
      );

      render(<SearchResultsPanel {...defaultProps} />);

      expect(screen.getAllByText('unavailableTitle').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('unavailableHint')).toBeInTheDocument();
      expect(screen.queryByText(/No files matching/)).not.toBeInTheDocument();
      expect(mockTriggerContentSearch).not.toHaveBeenCalled();
    });

    it('triggers AutoContentSearch only with text, no metadata filters, absolute path, and folder scope', async () => {
      // Allowed case
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: 'needle',
          hasActiveFilters: false,
          hasMetadataFilters: false,
          canToggleScope: true,
          scope: 'folder',
          resultCount: 0,
          contentSearchTriggered: false,
        }),
      );

      const { unmount } = render(<SearchResultsPanel {...defaultProps} basePath="/Users/u/Docs" />);
      expect(mockTriggerContentSearch).not.toHaveBeenCalled(); // not at once
      await waitFor(() => expect(mockTriggerContentSearch).toHaveBeenCalledTimes(1));
      unmount();
      mockTriggerContentSearch.mockClear();

      // Blocked: metadata filters active
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: 'needle',
          hasActiveFilters: true,
          hasMetadataFilters: true,
          filters: { extensions: '', sizePreset: 'lt1mb', datePreset: 'any' },
          canToggleScope: true,
          scope: 'folder',
          resultCount: 0,
          contentSearchTriggered: false,
        }),
      );
      const r1 = render(<SearchResultsPanel {...defaultProps} basePath="/Users/u/Docs" />);
      expect(mockTriggerContentSearch).not.toHaveBeenCalled();
      expect(screen.getAllByText(/No files matching 'needle'/).length).toBeGreaterThanOrEqual(1);
      r1.unmount();

      // Blocked: everywhere scope
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: 'needle',
          canToggleScope: true,
          scope: 'everywhere',
          resultCount: 0,
          contentSearchTriggered: false,
        }),
      );
      const r2 = render(<SearchResultsPanel {...defaultProps} basePath="/Users/u/Docs" />);
      expect(mockTriggerContentSearch).not.toHaveBeenCalled();
      r2.unmount();

      // Blocked: virtual basePath
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: 'needle',
          canToggleScope: false,
          scope: 'folder',
          resultCount: 0,
          contentSearchTriggered: false,
        }),
      );
      const r3 = render(<SearchResultsPanel {...defaultProps} basePath="xplorer://home" />);
      expect(mockTriggerContentSearch).not.toHaveBeenCalled();
      r3.unmount();
    });

    it('does not show "No files matching" next to content matches', () => {
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: 'needle',
          resultCount: 0,
          contentSearchTriggered: true,
          isContentSearching: false,
          contentResults: [
            {
              file: '/Users/u/Docs/notes.txt',
              line: 3,
              content: 'found needle here',
              filename: 'notes.txt',
            },
          ],
        }),
      );

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u/Docs" />);

      expect(screen.getByText(/Content matches \(1\)/)).toBeInTheDocument();
      expect(screen.queryByText(/No files matching/)).not.toBeInTheDocument();
    });

    it('does not show "No files matching" while content search is running', () => {
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: 'needle',
          resultCount: 0,
          contentSearchTriggered: true,
          isContentSearching: true,
          contentResults: [],
        }),
      );

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u/Docs" />);

      expect(screen.getAllByText('Searching file contents...').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText(/No files matching/)).not.toBeInTheDocument();
    });

    it('shows one no-results message, not two, when both filename and content search find nothing', () => {
      vi.mocked(useLiveSearch).mockReturnValue(
        makeLiveSearchState({
          query: 'needle',
          resultCount: 0,
          contentSearchTriggered: true,
          isContentSearching: false,
          contentResults: [],
        }),
      );

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u/Docs" />);

      expect(screen.getAllByText(/No files matching 'needle'/)).toHaveLength(1);
      expect(screen.queryByText(/No content matches for/)).not.toBeInTheDocument();
    });
  });

  describe('Local keyboard navigation, ARIA combobox and offline results (step 3.7)', () => {
    const mockShowInFolder = vi.fn(async (_path: string): Promise<void> => undefined);
    const primaryMod = isMac ? { metaKey: true } : { ctrlKey: true };

    const makeResult = (
      path: string,
      overrides: Partial<LiveSearchResult> = {},
    ): LiveSearchResult => {
      const parts = path.split('/');
      const name = parts.pop() || '';
      const parentDir = parts.join('/');
      const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
      return {
        file: {
          name,
          path,
          is_dir: false,
          size: 512,
          modified: 1_700_000_000,
          file_type: ext,
          is_readonly: false,
        },
        relevance: 2,
        parentDir,
        relativePath: name,
        ...overrides,
      };
    };

    const enableVirtualRows = (visibleRange?: { startIndex: number; endIndex: number }) => {
      vi.mocked(useVirtualizer).mockImplementation((opts) => {
        const count = opts.count;
        let indices: number[];
        if (count === 0) {
          indices = [];
        } else if (visibleRange && opts.rangeExtractor) {
          indices = opts.rangeExtractor({
            startIndex: visibleRange.startIndex,
            endIndex: visibleRange.endIndex,
            overscan: 0,
            count,
          });
        } else {
          indices = Array.from({ length: count }, (_, i) => i);
        }
        return {
          getTotalSize: () => count * 26,
          getVirtualItems: () =>
            indices.map((index) => ({
              key: index,
              index,
              start: index * 26,
              end: (index + 1) * 26,
              size: 26,
              lane: 0,
            })),
          scrollToIndex: mockScrollToIndex,
        } as unknown as ReturnType<typeof useVirtualizer>;
      });
    };

    const makeSampleState = (overrides: Partial<LiveSearchHookValue> = {}) => {
      const file1 = makeResult('/Users/u/Docs/alpha.txt');
      const file2 = makeResult('/Users/u/Docs/beta.txt');
      const file3 = makeResult('/Users/u/Photos/gamma.png');
      const state = makeLiveSearchState({
        query: 'a',
        groupedResults: [
          { parentDir: '/Users/u/Docs', items: [file1, file2] },
          { parentDir: '/Users/u/Photos', items: [file3] },
        ],
        results: [file1, file2, file3],
        resultCount: 3,
        totalResultCount: 3,
        folderCount: 2,
        ...overrides,
      });
      return { state, file1, file2, file3 };
    };

    beforeEach(() => {
      vi.clearAllMocks();
      mockShowInFolder.mockReset().mockResolvedValue(undefined);
      TauriAPI.showInFolder = mockShowInFolder;
      vi.mocked(useLiveSearch).mockReturnValue(makeLiveSearchState());
      enableVirtualRows();
    });

    afterEach(() => {
      vi.mocked(useVirtualizer).mockImplementation(
        () =>
          ({
            getTotalSize: () => 0,
            getVirtualItems: () => [],
            scrollToIndex: mockScrollToIndex,
          }) as unknown as ReturnType<typeof useVirtualizer>,
      );
    });

    it('wires combobox ARIA attributes and keeps DOM focus in the search input', () => {
      const { state } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);

      const input = screen.getByRole('combobox', { name: 'Search files and folders' });
      const listbox = screen.getByRole('listbox');
      expect(listbox.id).toBeTruthy();
      expect(input).toHaveAttribute('aria-controls', listbox.id);
      expect(input).toHaveAttribute('aria-expanded', 'true');
      expect(input).not.toHaveAttribute('aria-activedescendant');

      input.focus();
      expect(document.activeElement).toBe(input);

      // ArrowDown marks first result (flat index 1, skipping group header 0)
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(input);
      expect(mockScrollToIndex).toHaveBeenCalledWith(1, { align: 'auto' });

      const activeId = input.getAttribute('aria-activedescendant');
      expect(activeId).toBeTruthy();
      const activeEl = document.getElementById(activeId!);
      expect(activeEl).not.toBeNull();
      expect(activeEl).toHaveAttribute('role', 'option');
      expect(activeEl).toHaveAttribute('aria-selected', 'true');
      expect(activeEl?.textContent).toContain('alpha.txt');

      // Other options are not selected
      const options = screen.getAllByRole('option');
      expect(options).toHaveLength(3);
      expect(options[1]).toHaveAttribute('aria-selected', 'false');
      expect(options[2]).toHaveAttribute('aria-selected', 'false');

      // ArrowUp above first result clears the mark
      fireEvent.keyDown(input, { key: 'ArrowUp' });
      expect(input).not.toHaveAttribute('aria-activedescendant');
      expect(options[0]).toHaveAttribute('aria-selected', 'false');
    });

    it('keeps the marked row rendered via rangeExtractor even when scrolled away, and omits aria-activedescendant if no rows render', () => {
      // Simulate scrolled viewport showing only indices 3..4 while index 1 is active
      enableVirtualRows({ startIndex: 3, endIndex: 4 });
      const { state } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      const { unmount } = render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const input = screen.getByRole('combobox');

      fireEvent.keyDown(input, { key: 'ArrowDown' });
      const activeId = input.getAttribute('aria-activedescendant');
      expect(activeId).toBeTruthy();
      // rangeExtractor pinned index 1 so the DOM element exists
      expect(document.getElementById(activeId!)).not.toBeNull();
      unmount();

      // If virtualizer renders 0 rows (unmeasured container), aria-activedescendant must not dangle
      vi.mocked(useVirtualizer).mockReturnValue({
        getTotalSize: () => 0,
        getVirtualItems: () => [],
        scrollToIndex: mockScrollToIndex,
      } as unknown as ReturnType<typeof useVirtualizer>);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const unmeasuredInput = screen.getByRole('combobox');
      fireEvent.keyDown(unmeasuredInput, { key: 'ArrowDown' });
      expect(unmeasuredInput).not.toHaveAttribute('aria-activedescendant');
    });

    it('skips group headers and the show-more row, and stops at the last result', () => {
      const { state, file3 } = makeSampleState({ hasMore: true, totalResultCount: 10 });
      vi.mocked(useLiveSearch).mockReturnValue(state);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const input = screen.getByRole('combobox');

      // 3 ArrowDowns -> index 1, 2, 4 (skipping headers 0 and 3)
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      // 4th ArrowDown must stop at index 4 and not select show-more at index 5
      fireEvent.keyDown(input, { key: 'ArrowDown' });

      fireEvent.keyDown(input, { key: 'Enter' });
      expect(defaultProps.navigateToPath).toHaveBeenCalledWith(file3.parentDir);
      expect(defaultProps.onFileSelect).toHaveBeenCalledWith(file3.file);
    });

    it('supports Enter (navigate), Cmd/Ctrl+Enter (open), and Shift+Cmd/Ctrl+Enter (showInFolder)', () => {
      const { state, file1, file2 } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const input = screen.getByRole('combobox');

      // Enter with no mark navigates to first result
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(defaultProps.navigateToPath).toHaveBeenCalledWith(file1.parentDir);
      expect(defaultProps.onFileSelect).toHaveBeenCalledWith(file1.file);

      // Mark second result (index 2)
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      fireEvent.keyDown(input, { key: 'ArrowDown' });

      // Cmd/Ctrl+Enter opens marked result
      fireEvent.keyDown(input, { key: 'Enter', ...primaryMod });
      expect(defaultProps.onFileOpen).toHaveBeenCalledWith(file2.file);

      // Shift+Cmd/Ctrl+Enter reveals marked result
      fireEvent.keyDown(input, { key: 'Enter', ...primaryMod, shiftKey: true });
      expect(mockShowInFolder).toHaveBeenCalledWith(file2.file.path);
    });

    it('shows a destructive toast with no unhandled rejection when showInFolder rejects', async () => {
      mockShowInFolder.mockRejectedValueOnce(new Error('Finder unavailable'));
      const { state } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const input = screen.getByRole('combobox');

      fireEvent.keyDown(input, { key: 'Enter', ...primaryMod, shiftKey: true });

      await waitFor(() => {
        expect(toast).toHaveBeenCalledWith(
          expect.objectContaining({
            variant: 'destructive',
            title: 'revealFailedTitle',
            description: 'revealFailedDescription',
          }),
        );
      });
    });

    it('ignores ArrowDown and Enter while IME composition is active', () => {
      const { state } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const input = screen.getByRole('combobox');

      fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true });
      fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
      fireEvent.keyDown(input, { key: 'ArrowDown', keyCode: 229 });
      fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });

      expect(input).not.toHaveAttribute('aria-activedescendant');
      expect(defaultProps.navigateToPath).not.toHaveBeenCalled();
      expect(defaultProps.onFileSelect).not.toHaveBeenCalled();
      expect(mockScrollToIndex).not.toHaveBeenCalled();
    });

    it('clears the active mark when query, filters, or results change', () => {
      const { state } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      // SearchResultsPanel is wrapped in React.memo, so pass a changing width
      // prop on rerender to force re-evaluation of the mocked hook.
      const { rerender } = render(
        <SearchResultsPanel {...defaultProps} basePath="/Users/u" width={300} />,
      );
      const input = screen.getByRole('combobox');

      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input).toHaveAttribute('aria-activedescendant');

      // Changing width alone keeps the mark intact
      rerender(<SearchResultsPanel {...defaultProps} basePath="/Users/u" width={301} />);
      expect(input).toHaveAttribute('aria-activedescendant');

      // Query text changes -> mark cleared
      const stateQueryChanged = { ...state, query: 'al' };
      vi.mocked(useLiveSearch).mockReturnValue(stateQueryChanged);
      rerender(<SearchResultsPanel {...defaultProps} basePath="/Users/u" width={302} />);
      expect(input).not.toHaveAttribute('aria-activedescendant');

      // Mark again, then change active filter -> mark cleared
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input).toHaveAttribute('aria-activedescendant');
      const stateFilterChanged = { ...stateQueryChanged, activeFilter: 'documents' as const };
      vi.mocked(useLiveSearch).mockReturnValue(stateFilterChanged);
      rerender(<SearchResultsPanel {...defaultProps} basePath="/Users/u" width={303} />);
      expect(input).not.toHaveAttribute('aria-activedescendant');

      // Mark again, then change metadata filters -> mark cleared
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input).toHaveAttribute('aria-activedescendant');
      const stateMetaChanged = {
        ...stateFilterChanged,
        filters: { extensions: 'pdf', sizePreset: 'any' as const, datePreset: 'any' as const },
      };
      vi.mocked(useLiveSearch).mockReturnValue(stateMetaChanged);
      rerender(<SearchResultsPanel {...defaultProps} basePath="/Users/u" width={304} />);
      expect(input).not.toHaveAttribute('aria-activedescendant');

      // Mark again, then change results -> mark cleared
      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input).toHaveAttribute('aria-activedescendant');
      const next = makeSampleState({
        query: 'al',
        activeFilter: 'documents',
        filters: stateMetaChanged.filters,
      });
      vi.mocked(useLiveSearch).mockReturnValue(next.state);
      rerender(<SearchResultsPanel {...defaultProps} basePath="/Users/u" width={305} />);
      expect(input).not.toHaveAttribute('aria-activedescendant');
    });

    it('marks row on click, navigates on click, and opens on double click', () => {
      const { state, file2 } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const input = screen.getByRole('combobox');
      const options = screen.getAllByRole('option');

      fireEvent.click(options[1]);
      expect(options[1]).toHaveAttribute('aria-selected', 'true');
      expect(input).toHaveAttribute('aria-activedescendant', options[1].id);
      expect(defaultProps.navigateToPath).toHaveBeenCalledWith(file2.parentDir);
      expect(defaultProps.onFileSelect).toHaveBeenCalledWith(file2.file);

      fireEvent.doubleClick(options[1]);
      expect(defaultProps.onFileOpen).toHaveBeenCalledWith(file2.file);
    });

    it('blocks navigate, open and reveal for offline results by keyboard or mouse and shows toast', () => {
      const offlineFile = makeResult('/Volumes/ExtDrive/movie.mkv', { offline: true });
      const offlineState = makeLiveSearchState({
        query: 'movie',
        groupedResults: [{ parentDir: '/Volumes/ExtDrive', items: [offlineFile] }],
        results: [offlineFile],
        resultCount: 1,
        totalResultCount: 1,
        folderCount: 1,
      });
      vi.mocked(useLiveSearch).mockReturnValue(offlineState);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const input = screen.getByRole('combobox');
      const option = screen.getByRole('option');

      expect(screen.getByText('offline')).toBeInTheDocument();
      expect(Number(option.style.opacity)).toBeLessThan(1);

      // Mouse click & double click
      fireEvent.click(option);
      fireEvent.doubleClick(option);

      // Keyboard Enter, Cmd/Ctrl+Enter, Shift+Cmd/Ctrl+Enter
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.keyDown(input, { key: 'Enter', ...primaryMod });
      fireEvent.keyDown(input, { key: 'Enter', ...primaryMod, shiftKey: true });

      expect(defaultProps.navigateToPath).not.toHaveBeenCalled();
      expect(defaultProps.onFileSelect).not.toHaveBeenCalled();
      expect(defaultProps.onFileOpen).not.toHaveBeenCalled();
      expect(mockShowInFolder).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledTimes(5);
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'offlineToastTitle',
          description: 'offlineToastDescription',
        }),
      );
    });

    it('offers no AI search while advanced features are off', () => {
      const { state } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      expect(screen.getByRole('combobox')).toBeInTheDocument();
      expect(screen.queryByText('AI Search')).not.toBeInTheDocument();
    });

    it('clears the active mark and calls clearSearch on Escape, and keeps AI mode input unchanged', () => {
      saveAdvancedFeatures(true);
      const { state } = makeSampleState();
      vi.mocked(useLiveSearch).mockReturnValue(state);

      render(<SearchResultsPanel {...defaultProps} basePath="/Users/u" />);
      const input = screen.getByRole('combobox');

      fireEvent.keyDown(input, { key: 'ArrowDown' });
      expect(input).toHaveAttribute('aria-activedescendant');

      fireEvent.keyDown(input, { key: 'Escape' });
      expect(mockClearSearch).toHaveBeenCalledTimes(1);
      expect(input).not.toHaveAttribute('aria-activedescendant');

      // Switch to AI mode -> no combobox ARIA attributes
      fireEvent.click(screen.getByText('AI Search'));
      const aiInput = screen.getByLabelText('AI search');
      expect(aiInput).not.toHaveAttribute('role');
      expect(aiInput).not.toHaveAttribute('aria-expanded');
      expect(aiInput).not.toHaveAttribute('aria-controls');
      expect(aiInput).not.toHaveAttribute('aria-activedescendant');
      saveAdvancedFeatures(false);
    });
  });
});
