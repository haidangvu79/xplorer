import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useXplorerEffects, type XplorerEffectsDeps } from '@/hooks/use-xplorer-effects';
import { saveAdvancedFeatures } from '@/lib/ui-state';

vi.mock('@/lib/extension-host', () => ({
  extensionHost: {
    loadInstalledExtensions: vi.fn(),
    onCommandsChanged: vi.fn(() => ({ dispose: vi.fn() })),
    getCommandPaletteEntries: vi.fn(() => [
      { id: 'git.commit', title: 'Commit', category: 'Git', action: vi.fn() },
    ]),
  },
}));

vi.mock('@/hooks/use-shortcuts', () => ({ useShortcuts: vi.fn() }));

vi.mock('@/hooks/use-vim-mode', () => ({
  useVimMode: vi.fn(() => ({ enabled: false })),
  isVimModeEnabled: vi.fn(() => false),
}));

vi.mock('@/components/ui/Toast', () => ({ showInputToast: vi.fn() }));

// Only what the hook reads while rendering and in its mount effects
const makeDeps = () =>
  ({
    currentPath: 'xplorer://home',
    files: [],
    filteredFiles: [],
    selectedFiles: new Set<string>(),
    selectedFile: null,
    fileChanges: null,
    pathHistory: [],
    historyIndex: 0,
    tabs: [],
    navigateToPathRef: { current: vi.fn() },
    setCommandPaletteOpen: vi.fn(),
    fileOps: { clipboard: null },
  }) as unknown as XplorerEffectsDeps;

describe('useXplorerEffects', () => {
  afterEach(() => {
    act(() => saveAdvancedFeatures(false));
  });

  it('offers extension commands in the palette only while advanced features are on', () => {
    const deps = makeDeps();
    const { result } = renderHook(() => useXplorerEffects(deps));
    const ids = () => result.current.commandPaletteCommands.map((c) => c.id);

    expect(ids()).toContain('home');
    expect(ids()).not.toContain('git.commit');

    act(() => saveAdvancedFeatures(true));
    expect(ids()).toContain('home');
    expect(ids()).toContain('git.commit');

    act(() => saveAdvancedFeatures(false));
    expect(ids()).not.toContain('git.commit');
  });
});
