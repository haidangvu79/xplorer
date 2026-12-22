import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useLocation } from 'wouter';
import { useNavigationActions, type NavigationActionsDeps } from '@/hooks/use-navigation-actions';

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    indexDirectory: vi.fn(() => Promise.resolve()),
    setSearchContext: vi.fn(() => Promise.resolve()),
    addWhitelistedPath: vi.fn(() => Promise.resolve()),
  },
}));

const setLocation = vi.fn();
const navigate = vi.fn();

const deps = () =>
  ({
    currentPath: '/Users/test',
    splitLayoutRef: { current: { navigate } },
    activeGroupRef: {
      current: {
        id: 'default',
        tabs: [{ id: 'tab-1', name: 'test', path: '/Users/test', type: 'folder' }],
        activeTabId: 'tab-1',
        pathHistory: ['/Users/test'],
        historyIndex: 0,
      },
    },
  }) as unknown as NavigationActionsDeps;

describe('useNavigationActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useLocation).mockReturnValue(['/', setLocation] as never);
  });

  it('opens the Settings page instead of an empty folder tab', () => {
    const { result } = renderHook(() => useNavigationActions(deps()));
    act(() => result.current.navigateToPath('xplorer://settings'));
    expect(setLocation).toHaveBeenCalledWith('/settings');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps other special pages and folders in the tab', () => {
    const { result } = renderHook(() => useNavigationActions(deps()));
    act(() => result.current.navigateToPath('xplorer://trash'));
    act(() => result.current.navigateToPath('/Users/test/Documents'));
    expect(navigate).toHaveBeenCalledWith('default', 'xplorer://trash', 'trash');
    expect(navigate).toHaveBeenCalledWith('default', '/Users/test/Documents', 'Documents');
    expect(setLocation).not.toHaveBeenCalled();
  });
});
