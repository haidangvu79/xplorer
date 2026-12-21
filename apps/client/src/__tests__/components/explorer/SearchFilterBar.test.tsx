import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  SearchFilterBar,
  type SearchFilterBarProps,
} from '@/components/explorer/search-results/SearchFilterBar';
import { DEFAULT_METADATA_FILTERS } from '@/lib/search-filters';

describe('SearchFilterBar', () => {
  const createProps = (overrides: Partial<SearchFilterBarProps> = {}): SearchFilterBarProps => ({
    activeFilter: 'all',
    setActiveFilter: vi.fn(),
    filters: DEFAULT_METADATA_FILTERS,
    onFiltersChange: vi.fn(),
    activeMetadataFilterCount: 0,
    scope: 'folder',
    setScope: vi.fn(),
    showScope: true,
    onClear: vi.fn(),
    hasActiveFilters: false,
    ...overrides,
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('starts collapsed and expands metadata controls when the toggle button is clicked', () => {
    render(<SearchFilterBar {...createProps()} />);

    const toggle = screen.getByRole('button', { name: /toggle/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('extensions')).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('extensions')).toBeInTheDocument();
    expect(screen.getByLabelText('size')).toBeInTheDocument();
    expect(screen.getByLabelText('date')).toBeInTheDocument();
  });

  it('displays the active metadata filter count badge only when count > 0', () => {
    const { rerender } = render(
      <SearchFilterBar {...createProps({ activeMetadataFilterCount: 0 })} />,
    );
    expect(screen.queryByTestId('active-filter-count')).not.toBeInTheDocument();

    rerender(<SearchFilterBar {...createProps({ activeMetadataFilterCount: 2 })} />);
    expect(screen.getByTestId('active-filter-count')).toHaveTextContent('2');
  });

  it('calls onFiltersChange when extension input, size select, or date select change', () => {
    const onFiltersChange = vi.fn();
    render(<SearchFilterBar {...createProps({ onFiltersChange })} />);

    fireEvent.click(screen.getByRole('button', { name: /toggle/i }));

    fireEvent.change(screen.getByLabelText('extensions'), { target: { value: 'pdf, .docx' } });
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_METADATA_FILTERS,
      extensions: 'pdf, .docx',
    });

    fireEvent.change(screen.getByLabelText('size'), { target: { value: '1mb-100mb' } });
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_METADATA_FILTERS,
      sizePreset: '1mb-100mb',
    });

    fireEvent.change(screen.getByLabelText('date'), { target: { value: 'last7' } });
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_METADATA_FILTERS,
      datePreset: 'last7',
    });
  });

  it('renders the scope switch only when showScope is true and switches scope', () => {
    const setScope = vi.fn();
    const { rerender } = render(
      <SearchFilterBar {...createProps({ showScope: true, setScope })} />,
    );

    const folderBtn = screen.getByRole('button', { name: 'scopeFolder' });
    const everywhereBtn = screen.getByRole('button', { name: 'scopeEverywhere' });
    expect(folderBtn).toHaveAttribute('aria-pressed', 'true');
    expect(everywhereBtn).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(everywhereBtn);
    expect(setScope).toHaveBeenCalledWith('everywhere');

    rerender(<SearchFilterBar {...createProps({ showScope: false, setScope })} />);
    expect(screen.queryByRole('button', { name: 'scopeFolder' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'scopeEverywhere' })).not.toBeInTheDocument();
  });

  it('shows Clear button when filters are active and invokes onClear', () => {
    const onClear = vi.fn();
    render(<SearchFilterBar {...createProps({ hasActiveFilters: true, onClear })} />);

    fireEvent.click(screen.getByRole('button', { name: /toggle/i }));
    fireEvent.click(screen.getByRole('button', { name: 'clear' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('does not swallow Escape key events from filter inputs or selects', () => {
    const parentKeyDown = vi.fn();
    render(
      <div onKeyDown={parentKeyDown}>
        <SearchFilterBar {...createProps()} />
      </div>,
    );

    fireEvent.click(screen.getByRole('button', { name: /toggle/i }));

    fireEvent.keyDown(screen.getByLabelText('extensions'), { key: 'Escape' });
    fireEvent.keyDown(screen.getByLabelText('size'), { key: 'Escape' });
    fireEvent.keyDown(screen.getByLabelText('date'), { key: 'Escape' });

    expect(parentKeyDown).toHaveBeenCalledTimes(3);
  });
});
