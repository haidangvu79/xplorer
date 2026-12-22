import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import OperationBar from '@/components/explorer/OperationBar';
import type { SortField } from '@/lib/utils';

describe('OperationBar', () => {
  const mockViewModes: Record<string, { id: string; name: string; icon: React.ReactNode }> = {
    small: { id: 'small', name: 'Small Icons', icon: '🔹' },
    medium: { id: 'medium', name: 'Medium Icons', icon: '🔷' },
    large: { id: 'large', name: 'Large Icons', icon: '🔶' },
    list: { id: 'list', name: 'List', icon: '📋' },
    details: { id: 'details', name: 'Details', icon: '📊' },
  };

  const mockSortOptions: Record<string, { id: string; name: string; icon: React.ReactNode }> = {
    name: { id: 'name', name: 'Name', icon: '🔤' },
    dateModified: { id: 'dateModified', name: 'Date Modified', icon: '📅' },
    size: { id: 'size', name: 'Size', icon: '📏' },
    type: { id: 'type', name: 'Type', icon: '📁' },
  };

  const mockProps = {
    viewMode: 'medium',
    setViewMode: vi.fn(),
    viewModes: mockViewModes,
    sortBy: 'name',
    setSortBy: vi.fn(),
    sortOrder: 'asc' as const,
    toggleSortOrder: vi.fn(),
    sortOptions: mockSortOptions,
    handleCreateFolder: vi.fn(),
    handleDelete: vi.fn(),
    selectedFiles: new Set<string>(),
    setBottomPanelCollapsed: vi.fn(),
    setBottomPanelTab: vi.fn(),
    onSelectAll: vi.fn(),
    onSelectNone: vi.fn(),
    onInvertSelection: vi.fn(),
    onAdvancedSelection: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Basic Rendering', () => {
    it('renders sort dropdown with current sort name', () => {
      render(<OperationBar {...mockProps} />);

      expect(screen.getByTitle('sortBy')).toBeInTheDocument();
    });

    it('renders view mode dropdown with current view mode name', () => {
      render(<OperationBar {...mockProps} />);

      expect(screen.getByTitle('viewMode')).toBeInTheDocument();
    });

    it('renders create folder button', () => {
      render(<OperationBar {...mockProps} />);

      expect(screen.getByRole('menuitem', { name: 'newFolder' })).toBeInTheDocument();
    });

    it('renders the terminal item', () => {
      render(<OperationBar {...mockProps} />);

      expect(screen.getByRole('menuitem', { name: 'openInTerminal' })).toBeInTheDocument();
    });
  });

  describe('Delete', () => {
    it('disables delete when no files are selected', () => {
      render(<OperationBar {...mockProps} />);

      expect(screen.getByRole('menuitem', { name: 'delete' })).toBeDisabled();
    });

    it('enables delete when files are selected', () => {
      const selectedProps = {
        ...mockProps,
        selectedFiles: new Set(['file1.txt', 'file2.txt']),
      };
      render(<OperationBar {...selectedProps} />);

      expect(screen.getByRole('menuitem', { name: 'delete' })).toBeEnabled();
    });
  });

  describe('Action Buttons', () => {
    it('calls handleCreateFolder when create folder button is clicked', () => {
      render(<OperationBar {...mockProps} />);

      const createFolderButton = screen.getByRole('menuitem', { name: 'newFolder' });
      fireEvent.click(createFolderButton);

      expect(mockProps.handleCreateFolder).toHaveBeenCalledTimes(1);
    });

    it('calls handleDelete when delete button is clicked', () => {
      const selectedProps = {
        ...mockProps,
        selectedFiles: new Set(['file1.txt']),
      };
      render(<OperationBar {...selectedProps} />);

      const deleteButton = screen.getByRole('menuitem', { name: 'delete' });
      fireEvent.click(deleteButton);

      expect(mockProps.handleDelete).toHaveBeenCalledTimes(1);
    });

    it('opens terminal when terminal button is clicked', () => {
      render(<OperationBar {...mockProps} />);

      const terminalButton = screen.getByRole('menuitem', { name: 'openInTerminal' });
      fireEvent.click(terminalButton);

      expect(mockProps.setBottomPanelCollapsed).toHaveBeenCalledWith(false);
      expect(mockProps.setBottomPanelTab).toHaveBeenCalledWith('terminal');
    });
  });

  describe('Sort Dropdown', () => {
    it('opens sort dropdown when sort button is clicked', () => {
      render(<OperationBar {...mockProps} />);

      const sortButton = screen.getByTitle('sortBy');
      fireEvent.click(sortButton);

      // All sort options should appear
      expect(screen.getByText('Date Modified')).toBeInTheDocument();
      expect(screen.getByText('Size')).toBeInTheDocument();
      expect(screen.getByText('Type')).toBeInTheDocument();
    });

    it('calls setSortBy when a different sort option is clicked', () => {
      render(<OperationBar {...mockProps} />);

      // Open the dropdown
      const sortButton = screen.getByTitle('sortBy');
      fireEvent.click(sortButton);

      // Click on Size
      fireEvent.click(screen.getByText('Size'));

      expect(mockProps.setSortBy).toHaveBeenCalledWith('size');
    });

    it('calls toggleSortOrder when same sort option is clicked', () => {
      render(<OperationBar {...mockProps} />);

      // Open the dropdown
      const sortButton = screen.getByTitle('sortBy');
      fireEvent.click(sortButton);

      // Click on Name again (same option)
      const allNameButtons = screen.getAllByText('Name');
      // The last one is in the dropdown
      fireEvent.click(allNameButtons[allNameButtons.length - 1]);

      expect(mockProps.toggleSortOrder).toHaveBeenCalledTimes(1);
    });

    it('closes sort dropdown after selecting an option', () => {
      render(<OperationBar {...mockProps} />);

      // Open the dropdown
      fireEvent.click(screen.getByTitle('sortBy'));
      expect(screen.getByText('Date Modified')).toBeInTheDocument();

      // Click on Size
      fireEvent.click(screen.getByText('Size'));

      expect(screen.queryByText('Date Modified')).not.toBeInTheDocument();
    });
  });

  describe('View Mode Dropdown', () => {
    it('opens view mode dropdown when clicked', () => {
      render(<OperationBar {...mockProps} />);

      const viewButton = screen.getByTitle('viewMode');
      fireEvent.click(viewButton);

      expect(screen.getByText('Small Icons')).toBeInTheDocument();
      expect(screen.getByText('Large Icons')).toBeInTheDocument();
      expect(screen.getByText('List')).toBeInTheDocument();
      expect(screen.getByText('Details')).toBeInTheDocument();
    });

    it('calls setViewMode when a view mode is selected', () => {
      render(<OperationBar {...mockProps} />);

      fireEvent.click(screen.getByTitle('viewMode'));
      fireEvent.click(screen.getByText('Large Icons'));

      expect(mockProps.setViewMode).toHaveBeenCalledWith('large');
    });

    it('highlights active view mode in dropdown', () => {
      render(<OperationBar {...mockProps} />);

      fireEvent.click(screen.getByTitle('viewMode'));

      const allMedium = screen.getAllByText('Medium Icons');
      const dropdownItem = allMedium[allMedium.length - 1].closest('button');
      expect(dropdownItem).toHaveAttribute('aria-checked', 'true');
    });
  });

  describe('Selection Dropdown Visibility', () => {
    it('does not render selection dropdown when no selection handlers provided', () => {
      const noSelectionProps = {
        ...mockProps,
        onSelectAll: undefined,
        onSelectNone: undefined,
        onInvertSelection: undefined,
        onAdvancedSelection: undefined,
      };
      render(<OperationBar {...noSelectionProps} />);

      expect(screen.queryByTitle('selectionOptions')).not.toBeInTheDocument();
    });
  });

  describe('Dropdown Close Behavior', () => {
    it('closes dropdowns on mousedown outside the bar', () => {
      render(<OperationBar {...mockProps} />);

      fireEvent.click(screen.getByTitle('sortBy'));
      expect(screen.getByText('Date Modified')).toBeInTheDocument();

      fireEvent.mouseDown(document.body);

      expect(screen.queryByText('Date Modified')).not.toBeInTheDocument();
    });
  });

  describe('Edge Cases', () => {
    it('handles missing sort option gracefully', () => {
      const invalidProps = { ...mockProps, sortBy: 'nonexistent' as SortField };
      expect(() => render(<OperationBar {...invalidProps} />)).not.toThrow();
    });

    it('handles missing view mode gracefully', () => {
      const invalidProps = { ...mockProps, viewMode: 'nonexistent' };
      expect(() => render(<OperationBar {...invalidProps} />)).not.toThrow();
    });

    it('handles empty selectedFiles set', () => {
      const emptySelectedProps = { ...mockProps, selectedFiles: new Set<string>() };
      expect(() => render(<OperationBar {...emptySelectedProps} />)).not.toThrow();
    });
  });
});
