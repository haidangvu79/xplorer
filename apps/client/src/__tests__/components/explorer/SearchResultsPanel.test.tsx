import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import SearchResultsPanel from '@/components/explorer/SearchResultsPanel';
import { useLiveSearch } from '@/hooks/use-live-search';
import { DEFAULT_METADATA_FILTERS } from '@/lib/search-filters';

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

vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: vi.fn(() => ({
    getTotalSize: () => 0,
    getVirtualItems: () => [],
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

    it('triggers AutoContentSearch only with text, no metadata filters, absolute path, and folder scope', () => {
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
      expect(mockTriggerContentSearch).toHaveBeenCalledTimes(1);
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
});
