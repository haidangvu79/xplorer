import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import FileGrid from '@/components/explorer/FileGrid';
import { groupFilesByDate, type SortField } from '@/lib/utils';
import type { FileEntry } from '@/lib/tauri-api';

vi.unmock('@/lib/utils');
vi.mock('@/hooks/use-draggable', () => ({ useDraggable: () => ({}) }));
vi.mock('@/hooks/use-droppable', () => ({ useDroppable: () => ({ current: null }) }));

const { scrollToIndex, virtual } = vi.hoisted(() => ({
  scrollToIndex: vi.fn(),
  virtual: { options: null as null | { count: number; estimateSize: (i: number) => number } },
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (options: { count: number; estimateSize: (i: number) => number }) => {
    virtual.options = options;
    // The top of a long list is on screen
    const shown = Array.from({ length: Math.min(options.count, 5) }, (_, index) => ({
      index,
      key: index,
      start: 0,
      size: 28,
    }));
    return { getTotalSize: () => 0, getVirtualItems: () => shown, scrollToIndex };
  },
}));

const DAY = 86_400;
const now = Math.floor(Date.now() / 1000);
const file = (name: string, more: Partial<FileEntry> = {}): FileEntry => ({
  name,
  path: `/d/${name}`,
  is_dir: false,
  size: 1000,
  modified: now - 400 * DAY,
  added: now,
  file_type: 'file',
  is_readonly: false,
  ...more,
});

const files = [
  file('big.pdf', { size: 3000, kind: 'PDF Document' }),
  file('small.zip', { size: 2000, kind: 'ZIP archive' }),
  file('older.dmg', { added: now - 3 * DAY, kind: 'Disk Image' }),
  file('folder', { added: now - 3 * DAY, is_dir: true, kind: 'Folder' }),
];

const onSort = vi.fn<(field: SortField) => void>();
const click = vi.fn();
const open = vi.fn();
const calculate = vi.fn();
const show = (more: Partial<React.ComponentProps<typeof FileGrid>> = {}) =>
  render(
    <FileGrid
      files={files}
      isLoading={false}
      viewMode="list"
      selectedFiles={new Set()}
      currentPath="/d"
      groupId="main"
      getFileIcon={() => null}
      formatFileSize={(bytes) => `${bytes} B`}
      formatFolderSize={(info, busy) => (busy ? 'busy' : `${info?.file_count} items`)}
      formatDate={String}
      handleFileClick={click}
      handleFileDoubleClick={open}
      handleFileRightClick={vi.fn()}
      getFolderSize={() => null}
      isCalculatingSize={() => false}
      calculateFolderSize={calculate}
      dateField="added"
      sort={{ sortBy: 'size', sortOrder: 'desc', onSort }}
      {...more}
    />,
  );

const row = (name: string) => within(screen.getByRole('option', { name: new RegExp(`^${name},`) }));

describe('list view', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows size, kind and the day a file came', () => {
    show();
    const cells = row('big.pdf');
    expect(cells.getByText('3000 B')).toBeInTheDocument();
    expect(cells.getByText('PDF Document')).toBeInTheDocument();
    expect(cells.getByText(new RegExp(String(new Date().getFullYear())))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'addedCol' })).toBeInTheDocument();
  });

  it('says which date it is when only the other one is known', () => {
    show({ dateField: 'modified' });
    expect(screen.getByRole('button', { name: 'modifiedCol' })).toBeInTheDocument();
  });

  it('sorts by the column that is clicked and marks it', () => {
    show();
    expect(screen.getByRole('button', { name: 'sizeCol' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'typeCol' }));
    fireEvent.click(screen.getByRole('button', { name: 'addedCol' }));
    expect(onSort.mock.calls).toEqual([['type'], ['dateAdded']]);
  });

  it('calculates the size of a folder on request, without opening it', () => {
    show();
    const size = row('folder').getByText('--');
    fireEvent.click(size);
    fireEvent.doubleClick(size);
    expect(calculate).toHaveBeenCalledWith('/d/folder');
    expect(click).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it('puts the files under the names of their groups', () => {
    show({ fileGroups: groupFilesByDate(files, 'added') });
    const text = screen.getByRole('listbox').textContent ?? '';
    const order = ['Today', 'big.pdf', 'small.zip', 'Previous 7 Days', 'older.dmg', 'folder'];
    const places = order.map((s) => text.indexOf(s));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places).not.toContain(-1);
  });

  it('moves with the arrow keys, over the names of groups', () => {
    show({
      fileGroups: groupFilesByDate(files, 'added'),
      selectedFiles: new Set(['/d/small.zip']),
    });
    screen.getByRole('option', { name: /^small.zip/ }).focus();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' });
    expect(click.mock.calls[0][0].name).toBe('older.dmg');
  });

  it('keeps the groups in long lists and scrolls to the right row', () => {
    const many = Array.from({ length: 300 }, (_, i) =>
      file(`f${i}`, { added: i < 3 ? now : now - 3 * DAY }),
    );
    show({ files: many, fileGroups: groupFilesByDate(many, 'added') });
    expect(virtual.options?.count).toBe(302);
    expect(virtual.options?.estimateSize(0)).toBeGreaterThan(virtual.options?.estimateSize(1) ?? 0);

    // The last file, far below the rows in the document
    screen.getByRole('option', { name: /^f1,/ }).focus();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'End' });
    expect(click.mock.calls[0][0].name).toBe('f299');
    expect(scrollToIndex).toHaveBeenCalledWith(301, { align: 'auto' });
  });
});
