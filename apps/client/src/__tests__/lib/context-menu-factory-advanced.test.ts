import { describe, it, expect, vi, afterEach } from 'vitest';
import { ContextMenuFactory, type ContextMenuAction } from '@/lib/context-menu-factory';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import type { FileEntry } from '@/lib/tauri-api';
import { saveAdvancedFeatures } from '@/lib/ui-state';

// Every action is a spy; the menu only needs them to exist
const actions = new Proxy({} as ContextMenuAction, { get: () => vi.fn() });

const entry = (name: string, isDir: boolean): FileEntry => ({
  name,
  path: `/Users/u/${name}`,
  size: 0,
  modified: 0,
  is_dir: isDir,
  file_type: isDir ? 'folder' : 'txt',
});

const ids = (items: ContextMenuItem[]): string[] =>
  items.flatMap((item) => [item.id, ...ids(item.submenu ?? [])]);

const menus = () => {
  const factory = new ContextMenuFactory(actions);
  const folder = entry('Docs', true);
  const file = entry('a.txt', false);
  return {
    folder: ids(factory.getFileContextMenu(folder, new Set([folder.path]))),
    file: ids(factory.getFileContextMenu(file, new Set([file.path]))),
    empty: ids(factory.getEmptySpaceContextMenu('/Users/u')),
  };
};

describe('ContextMenuFactory and advanced features', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('leaves out the terminal and new chat while advanced features are off', () => {
    const { folder, file, empty } = menus();
    expect(folder).not.toContain('open-terminal');
    expect(file).not.toContain('open-terminal');
    expect(empty).not.toContain('open-terminal');
    expect(empty).not.toContain('new-chat');
    // Basic items stay
    expect(empty).toContain('new');
  });

  it('offers them with advanced features on', () => {
    saveAdvancedFeatures(true);
    const { folder, file, empty } = menus();
    expect(folder).toContain('open-terminal');
    expect(file).toContain('open-terminal');
    expect(empty).toContain('open-terminal');
    expect(empty).toContain('new-chat');
  });
});
