import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import GalleryView from '@/components/explorer/GalleryView';
import { TauriAPI, type FileEntry } from '@/lib/tauri-api';
import { saveAdvancedFeatures } from '@/lib/ui-state';

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    getAIIndexEntry: vi.fn(() => Promise.resolve(null)),
    triggerAIIndexing: vi.fn(() => Promise.resolve()),
  },
}));

// jsdom has no layout, so the real virtualizer renders no filmstrip items.
// Render every item, 68px apart, like the filmstrip's estimateSize.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: { count: number; estimateSize: () => number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        key: index,
        index,
        start: index * estimateSize(),
        size: estimateSize(),
      })),
    getTotalSize: () => count * estimateSize(),
    scrollToIndex: vi.fn(),
  }),
}));

vi.mock('@/hooks/use-draggable', () => ({
  useDraggable: vi.fn(() => ({})),
}));

vi.mock('@/hooks/use-droppable', () => ({
  useDroppable: vi.fn(() => vi.fn()),
}));

vi.mock('@/hooks/use-thumbnail-cache', () => ({
  useThumbnailCache: vi.fn(() => ({
    getThumbnailUrl: (path: string) => `thumb://${path}`,
    preloadThumbnails: vi.fn(),
  })),
}));

vi.mock('@/components/explorer/FileGridHelpers', () => ({
  isImageFile: (file: FileEntry) => {
    const ext = file.name.split('.').pop()?.toLowerCase();
    return ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext || '');
  },
}));

describe('GalleryView', () => {
  const imageFiles: FileEntry[] = [
    {
      name: 'photo1.jpg',
      path: 'C:\\Photos\\photo1.jpg',
      size: 10240,
      is_dir: false,
      modified: 1000,
      file_type: 'image',
    },
    {
      name: 'photo2.png',
      path: 'C:\\Photos\\photo2.png',
      size: 20480,
      is_dir: false,
      modified: 2000,
      file_type: 'image',
    },
  ];

  const mixedFiles: FileEntry[] = [
    ...imageFiles,
    {
      name: 'document.pdf',
      path: 'C:\\Photos\\document.pdf',
      size: 5120,
      is_dir: false,
      modified: 3000,
      file_type: 'pdf',
    },
    {
      name: 'folder',
      path: 'C:\\Photos\\folder',
      size: 0,
      is_dir: true,
      modified: 4000,
      file_type: '',
    },
  ];

  const defaultProps = {
    files: mixedFiles,
    selectedFiles: new Set<string>(),
    currentPath: 'C:\\Photos',
    groupId: 'g1',
    getFileIcon: vi.fn((file: FileEntry) => (file.is_dir ? '📁' : '📄')),
    formatFileSize: vi.fn((bytes: number) => `${bytes} B`),
    formatFolderSize: vi.fn(() => ''),
    formatDate: vi.fn(() => '2026-01-01'),
    handleFileClick: vi.fn(),
    handleFileDoubleClick: vi.fn(),
    handleFileRightClick: vi.fn(),
    handleBackgroundRightClick: vi.fn(),
    getFolderSize: vi.fn(() => null),
    isCalculatingSize: vi.fn(() => false),
    calculateFolderSize: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Rendering', () => {
    it('renders Gallery view container', () => {
      render(<GalleryView {...defaultProps} />);
      expect(screen.getByLabelText('Gallery view')).toBeInTheDocument();
    });

    it('renders filmstrip thumbnails for all files', () => {
      render(<GalleryView {...defaultProps} />);
      const options = screen.getAllByRole('option');
      expect(options.length).toBe(4); // 4 files in filmstrip
    });

    it('shows file names as titles on filmstrip items', () => {
      render(<GalleryView {...defaultProps} />);
      expect(screen.getByTitle('photo1.jpg')).toBeInTheDocument();
      expect(screen.getByTitle('photo2.png')).toBeInTheDocument();
      expect(screen.getByTitle('document.pdf')).toBeInTheDocument();
    });
  });

  describe('Preview area', () => {
    it('auto-focuses first file by default', () => {
      render(<GalleryView {...defaultProps} />);
      // The first file's name appears in the info overlay
      expect(screen.getByText('photo1.jpg')).toBeInTheDocument();
    });

    it('shows selected file in preview when one is selected', () => {
      const selected = new Set(['C:\\Photos\\photo2.png']);
      render(<GalleryView {...defaultProps} selectedFiles={selected} />);
      // File info overlay should show selected file's name
      expect(screen.getByText('photo2.png')).toBeInTheDocument();
    });

    it('shows No files message when file list is empty', () => {
      render(<GalleryView {...defaultProps} files={[]} />);
      expect(screen.getByText('No files')).toBeInTheDocument();
    });

    it('shows file size for non-directory files', () => {
      render(<GalleryView {...defaultProps} />);
      // formatFileSize is called for the display file
      expect(defaultProps.formatFileSize).toHaveBeenCalled();
    });

    it('shows Folder text for directory files', () => {
      render(
        <GalleryView
          {...defaultProps}
          files={[
            {
              name: 'myfolder',
              path: 'C:\\Photos\\myfolder',
              size: 0,
              is_dir: true,
              modified: 0,
              file_type: '',
            },
          ]}
        />,
      );
      // "Folder" appears in both the preview area and the info overlay
      const folderTexts = screen.getAllByText('Folder');
      expect(folderTexts.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Filmstrip interactions', () => {
    it('calls handleFileClick when filmstrip item is clicked', () => {
      render(<GalleryView {...defaultProps} />);
      const items = screen.getAllByRole('option');
      fireEvent.click(items[1]);
      expect(defaultProps.handleFileClick).toHaveBeenCalled();
    });

    it('calls handleFileDoubleClick on double-click', () => {
      render(<GalleryView {...defaultProps} />);
      const items = screen.getAllByRole('option');
      fireEvent.doubleClick(items[0]);
      expect(defaultProps.handleFileDoubleClick).toHaveBeenCalledWith(mixedFiles[0]);
    });

    it('calls handleFileRightClick on context menu', () => {
      render(<GalleryView {...defaultProps} />);
      const items = screen.getAllByRole('option');
      fireEvent.contextMenu(items[0]);
      expect(defaultProps.handleFileRightClick).toHaveBeenCalled();
    });
  });

  describe('Selection', () => {
    it('marks selected files as selected in filmstrip', () => {
      const selected = new Set(['C:\\Photos\\photo1.jpg']);
      render(<GalleryView {...defaultProps} selectedFiles={selected} />);
      const items = screen.getAllByRole('option');
      expect(items[0]).toHaveAttribute('aria-selected', 'true');
    });

    it('shows aria labels for files and folders', () => {
      render(<GalleryView {...defaultProps} />);
      expect(screen.getByLabelText('photo1.jpg, file')).toBeInTheDocument();
      expect(screen.getByLabelText('folder, folder')).toBeInTheDocument();
    });
  });

  describe('AI descriptions', () => {
    const describeAs = (description: string) =>
      vi.mocked(TauriAPI.getAIIndexEntry).mockResolvedValue({
        path: imageFiles[0].path,
        description,
        tags: [],
        model_used: 'llava',
        indexed_at: 0,
      });

    afterEach(() => {
      act(() => saveAdvancedFeatures(false));
      vi.mocked(TauriAPI.getAIIndexEntry).mockResolvedValue(null);
    });

    it('neither looks up nor indexes images while advanced features are off', async () => {
      describeAs('A red car');
      render(<GalleryView {...defaultProps} />);
      await act(async () => {});

      expect(TauriAPI.getAIIndexEntry).not.toHaveBeenCalled();
      expect(TauriAPI.triggerAIIndexing).not.toHaveBeenCalled();
      expect(screen.queryByText('A red car')).not.toBeInTheDocument();
      expect(screen.queryByText('Generating description...')).not.toBeInTheDocument();
    });

    it('follows the switch while the gallery is open', async () => {
      describeAs('A red car');
      render(<GalleryView {...defaultProps} />);

      act(() => saveAdvancedFeatures(true));
      expect(await screen.findByText('A red car')).toBeInTheDocument();

      vi.mocked(TauriAPI.getAIIndexEntry).mockClear();
      await act(async () => saveAdvancedFeatures(false));
      expect(screen.queryByText('A red car')).not.toBeInTheDocument();
      expect(TauriAPI.getAIIndexEntry).not.toHaveBeenCalled();
    });

    it('stops showing indexing progress when advanced features are turned off', async () => {
      saveAdvancedFeatures(true);
      render(<GalleryView {...defaultProps} />);
      expect(await screen.findByText('Generating description...')).toBeInTheDocument();
      expect(TauriAPI.triggerAIIndexing).toHaveBeenCalledWith(imageFiles.map((f) => f.path));

      act(() => saveAdvancedFeatures(false));
      expect(screen.queryByText('Generating description...')).not.toBeInTheDocument();
    });

    it('keeps the image size on screen when the switch changes', async () => {
      render(<GalleryView {...defaultProps} />);
      // The large preview comes before the filmstrip; jsdom images are 0 x 0
      fireEvent.load(screen.getAllByAltText('photo1.jpg')[0]);
      expect(screen.getByText('0 x 0')).toBeInTheDocument();

      await act(async () => saveAdvancedFeatures(true));
      expect(screen.getByText('0 x 0')).toBeInTheDocument();
    });
  });
});
