import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const { mockAddWhitelistedPath } = vi.hoisted(() => ({
  mockAddWhitelistedPath: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    indexDirectory: vi.fn(() => Promise.resolve()),
    setSearchContext: vi.fn(() => Promise.resolve()),
    startWatching: vi.fn(() => Promise.resolve()),
    addWhitelistedPath: mockAddWhitelistedPath,
  },
}));

vi.mock('@/lib/extension-host', () => ({
  extensionHost: { isExtensionScheme: vi.fn(() => false), getTabRenderer: vi.fn(() => null) },
}));

import { useNavigation } from '@/hooks/use-navigation';

const deps = () => ({
  currentPath: '/Users/test',
  splitLayout: {
    navigate: vi.fn(),
    navigateBack: vi.fn(),
    navigateForward: vi.fn(),
    addTab: vi.fn(),
    switchTab: vi.fn(),
  },
  activeGroup: {
    id: 'default',
    tabs: [{ id: 'tab-1', name: 'test', path: '/Users/test', type: 'folder' as const }],
    activeTabId: 'tab-1',
    pathHistory: ['/Users/test'],
    historyIndex: 0,
  },
});

describe('useNavigation content-index whitelist', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.removeItem('xplorer:auto-whitelist-visited');
  });

  it('does not whitelist a visited folder by default', () => {
    const { result } = renderHook(() => useNavigation(deps()));
    act(() => {
      result.current.navigateToPath('/Users/test/Documents');
    });
    expect(mockAddWhitelistedPath).not.toHaveBeenCalled();
  });

  it('whitelists a visited folder when the user opted in', () => {
    localStorage.setItem('xplorer:auto-whitelist-visited', 'true');
    const { result } = renderHook(() => useNavigation(deps()));
    act(() => {
      result.current.navigateToPath('/Users/test/Documents');
    });
    expect(mockAddWhitelistedPath).toHaveBeenCalledWith('/Users/test/Documents');
  });
});
