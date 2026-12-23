import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useLocation } from 'wouter';
import { useExplorerForOpenedPaths, useOpenedPaths } from '@/hooks/use-opened-paths';
import { TauriAPI } from '@/lib/tauri-api';

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: { listenToEvent: vi.fn(), takeOpenedPaths: vi.fn() },
}));

const api = vi.mocked(TauriAPI);
const unlisten = vi.fn();
let notify: () => void;

beforeEach(() => {
  vi.clearAllMocks();
  api.takeOpenedPaths.mockResolvedValue([]);
  api.listenToEvent.mockImplementation(async (_event, callback) => {
    notify = callback as () => void;
    return unlisten;
  });
});

describe('useOpenedPaths', () => {
  const show = vi.fn();
  const setup = async () => {
    const hook = renderHook(() => useOpenedPaths(show));
    await act(async () => {});
    return hook;
  };

  it('shows the folder that started the app', async () => {
    api.takeOpenedPaths.mockResolvedValue([{ path: '/a/docs', is_dir: true }]);
    await setup();
    expect(show.mock.calls).toEqual([['/a/docs', true]]);
  });

  it('does nothing after a normal start', async () => {
    await setup();
    expect(show).not.toHaveBeenCalled();
  });

  it('shows what is opened while the app runs, the first of several files', async () => {
    await setup();
    api.takeOpenedPaths.mockResolvedValue([
      { path: '/a/1.pdf', is_dir: false },
      { path: '/a/2.pdf', is_dir: false },
    ]);
    await act(async () => notify());
    expect(show.mock.calls).toEqual([['/a/1.pdf', false]]);
  });

  it('stays quiet when the backend does not answer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    api.takeOpenedPaths.mockRejectedValue(new Error('no backend'));
    await setup();
    expect(show).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('stops listening with the page', async () => {
    const { unmount } = await setup();
    unmount();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});

describe('useExplorerForOpenedPaths', () => {
  it.each([
    ['/settings', [['/']]],
    ['/', []],
    ['/explorer', []],
  ])('from %s', async (location, moves) => {
    const setLocation = vi.fn();
    vi.mocked(useLocation).mockReturnValue([location, setLocation]);
    renderHook(() => useExplorerForOpenedPaths());
    await act(async () => notify());
    expect(setLocation.mock.calls).toEqual(moves);
    // The file browser takes the paths, not this hook
    expect(api.takeOpenedPaths).not.toHaveBeenCalled();
  });
});
