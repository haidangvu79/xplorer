import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  findInheritedViewMode,
  useFolderViewSettings,
  type FolderSettings,
} from '@/hooks/use-folder-view-settings';
import { STORAGE_KEYS } from '@/lib/storage-keys';

const saveSettings = (settings: Record<string, FolderSettings>) => {
  localStorage.setItem(STORAGE_KEYS.FOLDER_SETTINGS, JSON.stringify(settings));
};

const renderSettings = (path: string, globalViewMode: string) =>
  renderHook(
    (props: { path: string; globalViewMode: string }) =>
      useFolderViewSettings(props.path, props.globalViewMode),
    { initialProps: { path, globalViewMode } },
  );

describe('findInheritedViewMode', () => {
  it('takes the closest ancestor that has a view mode', () => {
    const settings: Record<string, FolderSettings> = {
      '/': { viewMode: 'small' },
      '/Users/a': { viewMode: 'list' },
      '/Users/a/b': { sortBy: 'size' },
    };

    expect(findInheritedViewMode('/Users/a/b/c', settings)).toBe('list');
    expect(findInheritedViewMode('/Users/other', settings)).toBe('small');
  });

  it('ignores the folder itself, its siblings and names that only start alike', () => {
    const settings: Record<string, FolderSettings> = {
      '/Users/a/b': { viewMode: 'list' },
      '/Users/a/bc': { viewMode: 'gallery' },
    };

    expect(findInheritedViewMode('/Users/a/b', settings)).toBeUndefined();
    expect(findInheritedViewMode('/Users/a/bcd', settings)).toBeUndefined();
  });

  it.each([
    ['C:\\a', 'C:\\a\\b\\c'],
    ['C:/a', 'C:/a/b/c'],
    ['C:\\a', 'C:/a/b'],
    ['C:/a/', 'c:\\A\\b\\'],
    ['C:\\', 'C:\\a'],
    ['\\\\server\\share', '\\\\server\\share\\a\\b'],
    ['\\\\server\\share\\a\\', '\\\\server\\share\\a\\b\\'],
    ['/', '/Users/'],
    ['/Users/a/', '/Users/a/b'],
    ['/Users/a', '/Users/a/b/'],
  ])('inherits from %s in %s', (parent, child) => {
    expect(findInheritedViewMode(child, { [parent]: { viewMode: 'list' } })).toBe('list');
  });

  it.each(['/', 'C:\\', 'C:/', 'C:', '\\\\server\\share', '\\\\server\\share\\', '\\\\server'])(
    'stops at the root %s',
    (root) => {
      const settings: Record<string, FolderSettings> = {
        [root]: { viewMode: 'list' },
        '/': { viewMode: 'list' },
      };
      expect(findInheritedViewMode(root, settings)).toBeUndefined();
    },
  );

  it('does not cross from one drive or share to another', () => {
    const settings: Record<string, FolderSettings> = {
      '/': { viewMode: 'list' },
      'C:\\': { viewMode: 'list' },
      '\\\\server\\share': { viewMode: 'list' },
    };

    expect(findInheritedViewMode('D:\\a\\b', settings)).toBeUndefined();
    expect(findInheritedViewMode('\\\\server\\other\\a', settings)).toBeUndefined();
  });

  it('keeps POSIX paths case-sensitive', () => {
    expect(
      findInheritedViewMode('/users/a/b', { '/Users/a': { viewMode: 'list' } }),
    ).toBeUndefined();
  });

  it.each(['', 'xplorer://home/a', 'gdrive://account/folder/child', 'collection://id/a'])(
    'inherits nothing in "%s"',
    (path) => {
      const settings: Record<string, FolderSettings> = {
        '': { viewMode: 'list' },
        '/': { viewMode: 'list' },
        'xplorer://home': { viewMode: 'list' },
        'gdrive://account/folder': { viewMode: 'list' },
        'collection://id': { viewMode: 'list' },
      };
      expect(findInheritedViewMode(path, settings)).toBeUndefined();
    },
  );
});

describe('useFolderViewSettings', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('gives a child the view mode set on its parent, not the global one', () => {
    const { result, rerender } = renderSettings('/Users/a', 'medium');
    act(() => result.current.setViewMode('list'));

    rerender({ path: '/Users/a/b', globalViewMode: 'gallery' });

    expect(result.current.viewMode).toBe('list');
  });

  it('gives a deep folder the view mode of its closest ancestor', () => {
    saveSettings({ '/Users': { viewMode: 'small' }, '/Users/a': { viewMode: 'list' } });

    const { result } = renderSettings('/Users/a/b/c/d', 'gallery');

    expect(result.current.viewMode).toBe('list');
  });

  it("prefers the child's own view mode", () => {
    saveSettings({ '/Users/a': { viewMode: 'list' }, '/Users/a/b': { viewMode: 'large' } });

    const { result } = renderSettings('/Users/a/b', 'gallery');

    expect(result.current.viewMode).toBe('large');
  });

  it('keeps an inherited view mode when the global one changes', () => {
    saveSettings({ '/Users/a': { viewMode: 'list' } });
    const { result, rerender } = renderSettings('/Users/a/b', 'medium');

    rerender({ path: '/Users/a/b', globalViewMode: 'gallery' });

    expect(result.current.viewMode).toBe('list');
  });

  it('follows the global view mode when no ancestor has one', () => {
    saveSettings({ '/Users/a': { sortBy: 'size' }, '/Users/other': { viewMode: 'list' } });
    const { result, rerender } = renderSettings('/Users/a/b', 'medium');
    expect(result.current.viewMode).toBe('medium');

    rerender({ path: '/Users/a/b', globalViewMode: 'gallery' });

    expect(result.current.viewMode).toBe('gallery');
  });

  it('follows the global view mode in virtual folders', () => {
    saveSettings({ '/': { viewMode: 'list' }, 'gdrive://account': { viewMode: 'list' } });

    expect(renderSettings('xplorer://home', 'gallery').result.current.viewMode).toBe('gallery');
    expect(renderSettings('gdrive://account/a', 'gallery').result.current.viewMode).toBe('gallery');
  });

  it('does not inherit sorting or grouping', () => {
    saveSettings({
      '/Users/a': { viewMode: 'list', sortBy: 'size', sortOrder: 'asc', groupByDate: false },
    });

    const downloads = renderSettings('/Users/a/Downloads', 'medium').result.current;
    expect(downloads.viewMode).toBe('list');
    expect(downloads.sortBy).toBe('dateAdded');
    expect(downloads.sortOrder).toBe('desc');
    expect(downloads.groupByDate).toBe(true);

    const other = renderSettings('/Users/a/b', 'medium').result.current;
    expect(other.sortBy).toBe('name');
  });
});
