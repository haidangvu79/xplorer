import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import OperationBar from '@/components/explorer/OperationBar';
import { saveAdvancedFeatures } from '@/lib/ui-state';

describe('OperationBar', () => {
  const mockProps = {
    viewMode: 'medium',
    setViewMode: vi.fn(),
    viewModes: {
      large: { id: 'large', name: 'Large Icons', icon: '◼️' },
      medium: { id: 'medium', name: 'Medium Icons', icon: '◽' },
      small: { id: 'small', name: 'Small Icons', icon: '▫️' },
    },
    sortBy: 'name',
    setSortBy: vi.fn(),
    sortOrder: 'asc' as 'asc' | 'desc',
    toggleSortOrder: vi.fn(),
    sortOptions: {
      name: { id: 'name', name: 'Name', icon: '📝' },
      size: { id: 'size', name: 'Size', icon: '📊' },
      modified: { id: 'modified', name: 'Modified', icon: '📅' },
    },
    handleCreateFolder: vi.fn(),
    setBottomPanelCollapsed: vi.fn(),
    setBottomPanelTab: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the operation bar', () => {
    render(<OperationBar {...mockProps} />);

    expect(screen.getByTitle('sortBy')).toBeInTheDocument();
  });

  it('opens and closes sort dropdown', () => {
    render(<OperationBar {...mockProps} />);

    const sortButton = screen.getByTitle('sortBy');
    fireEvent.click(sortButton);

    expect(screen.getByText('Size')).toBeInTheDocument();
    expect(screen.getByText('Modified')).toBeInTheDocument();
  });

  it('changes sort option when clicked', () => {
    render(<OperationBar {...mockProps} />);

    const sortButton = screen.getByTitle('sortBy');
    fireEvent.click(sortButton);

    const sizeOption = screen.getByText('Size');
    fireEvent.click(sizeOption);

    expect(mockProps.setSortBy).toHaveBeenCalledWith('size');
  });

  it('toggles sort order when clicking same sort option', () => {
    render(<OperationBar {...mockProps} />);

    const sortButton = screen.getByTitle('sortBy');
    fireEvent.click(sortButton);

    // Get the dropdown option for Name (there will be two Name texts: button + dropdown)
    const nameOptions = screen.getAllByText('Name');
    const dropdownOption = nameOptions[nameOptions.length - 1];
    fireEvent.click(dropdownOption);

    expect(mockProps.toggleSortOrder).toHaveBeenCalled();
    expect(mockProps.setSortBy).not.toHaveBeenCalled();
  });

  it('opens and closes view mode dropdown', () => {
    render(<OperationBar {...mockProps} />);

    const viewButton = screen.getByTitle('viewMode');
    fireEvent.click(viewButton);

    expect(screen.getByText('Large Icons')).toBeInTheDocument();
    expect(screen.getByText('Small Icons')).toBeInTheDocument();
  });

  it('changes view mode when option is clicked', () => {
    render(<OperationBar {...mockProps} />);

    const viewButton = screen.getByTitle('viewMode');
    fireEvent.click(viewButton);

    const largeOption = screen.getByText('Large Icons');
    fireEvent.click(largeOption);

    expect(mockProps.setViewMode).toHaveBeenCalledWith('large');
  });

  it('calls handleCreateFolder when create folder button is clicked', () => {
    render(<OperationBar {...mockProps} />);

    const createButton = screen.getByRole('menuitem', { name: 'newFolder' });
    fireEvent.click(createButton);

    expect(mockProps.handleCreateFolder).toHaveBeenCalled();
  });

  it('opens terminal panel when terminal button is clicked', () => {
    // The built-in terminal is an advanced feature
    saveAdvancedFeatures(true);
    render(<OperationBar {...mockProps} />);
    saveAdvancedFeatures(false);

    const terminalButton = screen.getByRole('menuitem', { name: 'openInTerminal' });
    fireEvent.click(terminalButton);

    expect(mockProps.setBottomPanelCollapsed).toHaveBeenCalledWith(false);
    expect(mockProps.setBottomPanelTab).toHaveBeenCalledWith('terminal');
  });

  it('closes dropdowns when clicking outside', () => {
    render(<OperationBar {...mockProps} />);

    // Open sort dropdown
    const sortButton = screen.getByTitle('sortBy');
    fireEvent.click(sortButton);

    expect(screen.getByText('Size')).toBeInTheDocument();

    // Dropdowns close on a mousedown outside the bar
    fireEvent.mouseDown(document.body);
    expect(screen.queryByText('Size')).not.toBeInTheDocument();
  });
});
