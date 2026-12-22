import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import LeftSidebar from '@/components/explorer/LeftSidebar';
import { saveSidebarOptionalSections } from '@/lib/ui-state';
import { FileEntry, TauriAPI } from '@/lib/tauri-api';

// Mock constants
vi.mock('@/lib/constants', async (original) => ({
  ...(await original<typeof import('@/lib/constants')>()),
  isWindows: true,
  isMac: false,
  PATH_SEPARATOR: '\\',
  ROOT_PATH: 'C:\\',
}));

// Mock collections
vi.mock('@/lib/collections', () => ({
  getCollections: vi.fn(() => []),
  getAllCollections: vi.fn(() => []),
  deleteCollection: vi.fn(),
  isQuickFilter: vi.fn(() => false),
  isSmartFolder: vi.fn(() => false),
}));

// Mock folder-colors
vi.mock('@/lib/folder-colors', () => ({
  getFolderColorHex: vi.fn(() => null),
  getAllFolderColors: vi.fn(() => ({})),
}));

// Mock path-bookmarks
vi.mock('@/lib/path-bookmarks', () => ({
  getPathBookmarks: vi.fn(() => []),
  removePathBookmark: vi.fn(),
  getFolderName: vi.fn((path: string) => path.split(/[\\/]/).pop() || path),
}));

// Mock extension-host
vi.mock('@/lib/extension-host', () => ({
  extensionHost: {
    isExtensionScheme: vi.fn(() => false),
    getTabRenderer: vi.fn(() => null),
    getNavigationEntries: vi.fn(() => []),
    getSidebarTabs: vi.fn(() => []),
    getSidebarTabRenderer: vi.fn(() => null),
    onChange: vi.fn(() => () => {}),
    subscribe: vi.fn(() => () => {}),
    getSnapshotVersion: vi.fn(() => 0),
  },
}));

// Extend TauriAPI mock for LeftSidebar-specific methods
vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    getContentIndexSettings: vi.fn(() => Promise.resolve({ enabled: false })),
    readDirectory: vi.fn(() => Promise.resolve([])),
    getUserDirectories: vi.fn(() =>
      Promise.resolve({
        home: 'C:\\Users\\Test',
        documents: 'C:\\Users\\Test\\Documents',
        downloads: 'C:\\Users\\Test\\Downloads',
        desktop: 'C:\\Users\\Test\\Desktop',
        pictures: 'C:\\Users\\Test\\Pictures',
        videos: 'C:\\Users\\Test\\Videos',
        music: 'C:\\Users\\Test\\Music',
      }),
    ),
    listDrives: vi.fn(() =>
      Promise.resolve([
        {
          letter: 'C',
          label: 'Local Disk',
          path: 'C:\\',
          total_space: 500000000000,
          free_space: 200000000000,
        },
        {
          letter: 'D',
          label: 'Data',
          path: 'D:\\',
          total_space: 1000000000000,
          free_space: 500000000000,
        },
      ]),
    ),
    getBookmarks: vi.fn(() => Promise.resolve([])),
    removeBookmark: vi.fn(() => Promise.resolve()),
    getRecentFiles: vi.fn(() => Promise.resolve([])),
    getFileIcon: vi.fn(() => '📄'),
    formatFileSize: vi.fn(() => '1 KB'),
    formatDate: vi.fn(() => '2024-01-01'),
  },
  FileEntry: {},
}));

describe('LeftSidebar', () => {
  const mockFiles: FileEntry[] = [
    {
      name: 'folder1',
      path: 'C:\\Users\\Test\\folder1',
      size: 0,
      is_dir: true,
      modified: Date.now(),
      file_type: 'folder',
    },
    {
      name: 'file1.txt',
      path: 'C:\\Users\\Test\\file1.txt',
      size: 1024,
      is_dir: false,
      modified: Date.now(),
      file_type: 'text',
    },
  ];

  const mockProps = {
    currentPath: 'C:\\Users\\Test',
    files: mockFiles,
    navigateToPath: vi.fn(),
    handleFileClick: vi.fn(),
    selectWhenListed: vi.fn(),
    handleFileRightClick: vi.fn(),
    getFileIcon: vi.fn((file: FileEntry) => (file.is_dir ? '📁' : '📄')),
    sortBy: 'name',
    sortOrder: 'asc' as const,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  describe('Optional Sections', () => {
    it('renders only Quick Access and Drives by default', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('quickAccess')).toBeInTheDocument();
        expect(screen.getByText('drives')).toBeInTheDocument();
      });

      expect(screen.queryByText('favorites')).not.toBeInTheDocument();
      expect(screen.queryByText('RECENT')).not.toBeInTheDocument();
      expect(screen.queryByText('collections')).not.toBeInTheDocument();
      expect(screen.queryByText('fileTree')).not.toBeInTheDocument();
    });

    it('renders each optional section after saveSidebarOptionalSections turns it on', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('quickAccess')).toBeInTheDocument();
      });

      act(() => saveSidebarOptionalSections({ recent: true, collections: false, fileTree: false }));
      expect(screen.getByText('RECENT')).toBeInTheDocument();
      expect(screen.queryByText('collections')).not.toBeInTheDocument();
      expect(screen.queryByText('fileTree')).not.toBeInTheDocument();

      act(() => saveSidebarOptionalSections({ recent: false, collections: true, fileTree: false }));
      expect(screen.queryByText('RECENT')).not.toBeInTheDocument();
      expect(screen.getByText('collections')).toBeInTheDocument();
      expect(screen.queryByText('fileTree')).not.toBeInTheDocument();

      act(() => saveSidebarOptionalSections({ recent: false, collections: false, fileTree: true }));
      expect(screen.queryByText('RECENT')).not.toBeInTheDocument();
      expect(screen.queryByText('collections')).not.toBeInTheDocument();
      expect(screen.getByText('fileTree')).toBeInTheDocument();
    });
  });

  describe('Quick Access Section', () => {
    it('renders quick access header', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('quickAccess')).toBeInTheDocument();
      });
    });

    it('renders Home quick access item', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('home')).toBeInTheDocument();
      });
    });

    it('renders Documents quick access item', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('documents')).toBeInTheDocument();
      });
    });

    it('renders Downloads quick access item', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('downloads')).toBeInTheDocument();
      });
    });

    it('renders Desktop quick access item', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('desktop')).toBeInTheDocument();
      });
    });

    it('renders Pictures quick access item', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('pictures')).toBeInTheDocument();
      });
    });

    it('navigates to Home when Home is clicked', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('home')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('home'));
      // Quick Access Home opens the Home view, not the user folder (upstream b6a99144).
      expect(mockProps.navigateToPath).toHaveBeenCalledWith('xplorer://home');
    });

    it('navigates to Documents when Documents is clicked', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('documents')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('documents'));
      expect(mockProps.navigateToPath).toHaveBeenCalledWith('C:\\Users\\Test\\Documents');
    });

    it('navigates to Downloads when Downloads is clicked', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('downloads')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('downloads'));
      expect(mockProps.navigateToPath).toHaveBeenCalledWith('C:\\Users\\Test\\Downloads');
    });

    it('highlights the active row with bg-xp-selected text-xp-text', async () => {
      render(<LeftSidebar {...mockProps} currentPath={'C:\\Users\\Test\\Documents'} />);

      await waitFor(() => {
        expect(screen.getByText('documents')).toBeInTheDocument();
      });

      const docsButton = screen.getByText('documents').closest('button')!;
      expect(docsButton).toHaveClass('bg-xp-selected', 'text-xp-text');
    });
  });

  describe('Search and places', () => {
    const lastPlaces = () => screen.queryByText('quickAccess');

    it('shows the search box above the places', async () => {
      render(<LeftSidebar {...mockProps} />);
      expect(screen.getByRole('combobox')).toBeInTheDocument();
      await waitFor(() => expect(lastPlaces()).toBeInTheDocument());
    });

    it('swaps the places for results while there is text to search', async () => {
      render(<LeftSidebar {...mockProps} />);
      const input = screen.getByRole('combobox');

      fireEvent.change(input, { target: { value: 'report' } });
      expect(lastPlaces()).not.toBeInTheDocument();
      expect(screen.getByRole('listbox')).toBeInTheDocument();

      fireEvent.change(input, { target: { value: '' } });
      expect(lastPlaces()).toBeInTheDocument();
    });

    it('asks for the search options with the button in the box', () => {
      const onToggleSearchPanel = vi.fn();
      render(<LeftSidebar {...mockProps} onToggleSearchPanel={onToggleSearchPanel} />);
      fireEvent.click(screen.getByRole('button', { name: 'options' }));
      expect(onToggleSearchPanel).toHaveBeenCalledTimes(1);
    });

    it('does not take the focus when it first shows', async () => {
      render(<LeftSidebar {...mockProps} />);
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(screen.getByRole('combobox')).not.toHaveFocus();
    });
  });

  describe('Bookmarks in Quick Access', () => {
    it('does not render a separate Favorites section or empty bookmarks message', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('quickAccess')).toBeInTheDocument();
      });

      expect(screen.queryByText('favorites')).not.toBeInTheDocument();
      expect(screen.queryByText('noBookmarks')).not.toBeInTheDocument();
    });

    it('renders bookmark items inside Quick Access when bookmarks exist', async () => {
      vi.mocked(TauriAPI.getBookmarks).mockResolvedValueOnce([
        { name: 'MyFolder', path: 'C:\\Users\\Test\\MyFolder', is_dir: true },
        { name: 'readme.md', path: 'C:\\Users\\Test\\readme.md', is_dir: false },
      ]);

      render(<LeftSidebar {...mockProps} />);

      const quickAccess = screen.getByRole('region', { name: 'Quick access' });
      await waitFor(() => {
        expect(within(quickAccess).getByText('MyFolder')).toBeInTheDocument();
        expect(within(quickAccess).getByText('readme.md')).toBeInTheDocument();
      });
    });

    it('navigates to bookmark when clicked', async () => {
      vi.mocked(TauriAPI.getBookmarks).mockResolvedValueOnce([
        { name: 'MyFolder', path: 'C:\\Users\\Test\\MyFolder', is_dir: true },
      ]);

      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('MyFolder')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('MyFolder'));
      expect(mockProps.navigateToPath).toHaveBeenCalledWith('C:\\Users\\Test\\MyFolder');
    });

    it('opens file context menu when bookmark is right-clicked', async () => {
      vi.mocked(TauriAPI.getBookmarks).mockResolvedValueOnce([
        { name: 'MyFolder', path: 'C:\\Users\\Test\\MyFolder', is_dir: true },
      ]);

      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('MyFolder')).toBeInTheDocument();
      });

      fireEvent.contextMenu(screen.getByText('MyFolder'));
      expect(mockProps.handleFileRightClick).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'MyFolder',
          path: 'C:\\Users\\Test\\MyFolder',
          is_dir: true,
          file_type: 'folder',
        }),
        expect.anything(),
      );
    });

    it('removes bookmark when remove button is clicked', async () => {
      vi.mocked(TauriAPI.getBookmarks).mockResolvedValueOnce([
        { name: 'MyFolder', path: 'C:\\Users\\Test\\MyFolder', is_dir: true },
      ]);

      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('MyFolder')).toBeInTheDocument();
      });

      const removeButton = screen.getByTitle('Remove bookmark');
      fireEvent.click(removeButton);

      expect(TauriAPI.removeBookmark).toHaveBeenCalledWith('C:\\Users\\Test\\MyFolder');
      await waitFor(() => {
        expect(screen.queryByText('MyFolder')).not.toBeInTheDocument();
      });
    });
  });

  describe('Drives Section', () => {
    it('renders drives header for Windows', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('drives')).toBeInTheDocument();
      });
    });

    it('renders drive list', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        // Component renders drive.letter ? `${drive.letter}:` : drive.label
        expect(screen.getByText('C:')).toBeInTheDocument();
        expect(screen.getByText('D:')).toBeInTheDocument();
      });
    });

    it('navigates to drive when drive is clicked', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('C:')).toBeInTheDocument();
      });

      // The drive button wraps the text; click the text element
      fireEvent.click(screen.getByText('C:'));
      expect(mockProps.navigateToPath).toHaveBeenCalledWith('C:\\');
    });
  });

  describe('Recent Files Section', () => {
    beforeEach(() => {
      saveSidebarOptionalSections({ recent: true, collections: false, fileTree: false });
    });

    it('renders recent header', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('RECENT')).toBeInTheDocument();
      });
    });

    it('expands recent files section when clicked', async () => {
      vi.mocked(TauriAPI.getRecentFiles).mockResolvedValueOnce([
        {
          name: 'recent.txt',
          path: 'C:\\Users\\Test\\recent.txt',
          file_type: 'text',
          opened_at: '2024-01-01T00:00:00Z',
        },
      ]);

      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('RECENT')).toBeInTheDocument();
      });

      // Click to expand the RECENT section
      fireEvent.click(screen.getByText('RECENT'));

      await waitFor(() => {
        expect(screen.getByText('recent.txt')).toBeInTheDocument();
      });
    });

    it('shows "No recent files" when recent list is empty and expanded', async () => {
      vi.mocked(TauriAPI.getRecentFiles).mockResolvedValue([]);

      await act(async () => {
        render(<LeftSidebar {...mockProps} />);
      });

      const toggleBtn = await waitFor(() => {
        const btn = screen.getByLabelText('Toggle recent files');
        expect(btn).toBeInTheDocument();
        return btn;
      });

      // Expand the recent section
      await act(async () => {
        fireEvent.click(toggleBtn);
      });

      await waitFor(() => {
        expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
      });

      expect(screen.getByText('No recent files')).toBeInTheDocument();
    });
  });

  // Google Drive section was extracted to an extension and is no longer
  // part of the core LeftSidebar component.

  describe('File Tree Section', () => {
    beforeEach(() => {
      saveSidebarOptionalSections({ recent: false, collections: false, fileTree: true });
    });

    it('renders file tree header', async () => {
      render(<LeftSidebar {...mockProps} />);

      await waitFor(() => {
        expect(screen.getByText('fileTree')).toBeInTheDocument();
      });
    });
  });

  describe('Layout', () => {
    it('applies correct container styles', () => {
      const { container } = render(<LeftSidebar {...mockProps} />);

      const sidebar = container.firstChild as HTMLElement;
      expect(sidebar).toHaveClass(
        'bg-xp-surface',
        'border-r',
        'border-xp-border',
        'flex',
        'flex-col',
      );
    });

    it('applies default width when width prop not provided', () => {
      const { container } = render(<LeftSidebar {...mockProps} />);

      const sidebar = container.firstChild as HTMLElement;
      expect(sidebar.style.width).toBe('256px');
    });

    it('applies custom width when width prop provided', () => {
      const { container } = render(<LeftSidebar {...mockProps} width={300} />);

      const sidebar = container.firstChild as HTMLElement;
      expect(sidebar.style.width).toBe('300px');
    });

    it('forwards data-tour attribute', () => {
      const { container } = render(<LeftSidebar {...mockProps} data-tour="sidebar-tour" />);

      const sidebar = container.firstChild as HTMLElement;
      expect(sidebar.getAttribute('data-tour')).toBe('sidebar-tour');
    });
  });

  describe('Edge Cases', () => {
    it('handles getUserDirectories failure gracefully', async () => {
      vi.mocked(TauriAPI.getUserDirectories).mockRejectedValueOnce(new Error('Access denied'));

      expect(() => render(<LeftSidebar {...mockProps} />)).not.toThrow();

      // Should still render with fallback directories
      await waitFor(() => {
        expect(screen.getByText('home')).toBeInTheDocument();
      });
    });

    it('handles listDrives failure gracefully', async () => {
      vi.mocked(TauriAPI.listDrives).mockRejectedValueOnce(new Error('Access denied'));

      expect(() => render(<LeftSidebar {...mockProps} />)).not.toThrow();
    });

    it('handles getBookmarks failure gracefully', async () => {
      vi.mocked(TauriAPI.getBookmarks).mockRejectedValueOnce(new Error('DB error'));

      expect(() => render(<LeftSidebar {...mockProps} />)).not.toThrow();
    });

    it('handles empty files array', () => {
      const emptyProps = { ...mockProps, files: [] };
      expect(() => render(<LeftSidebar {...emptyProps} />)).not.toThrow();
    });
  });
});
