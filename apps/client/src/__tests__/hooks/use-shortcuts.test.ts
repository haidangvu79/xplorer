import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useShortcuts, type ShortcutHandlers } from '@/hooks/use-shortcuts';
import { saveAdvancedFeatures } from '@/lib/ui-state';

vi.mock('@/lib/tauri-api', () => {
  const bind = (action: string, key_combination: string) => ({
    id: `${action}-${key_combination}`,
    keys: key_combination.split('+'),
    action,
    context: null,
    enabled: true,
    profile: 'default',
    global: false,
    key_combination,
  });
  return {
    TauriAPI: {
      getShortcuts: vi.fn(() =>
        Promise.resolve([
          bind('Copy', 'ctrl+c'),
          bind('OpenTerminal', 'ctrl+`'),
          // Both on one key, the advanced one first
          bind('NaturalLanguageSearch', 'ctrl+e'),
          bind('Search', 'ctrl+e'),
        ]),
      ),
    },
  };
});

vi.mock('@/lib/transport', () => ({
  listenToEvent: vi.fn(() => Promise.resolve(() => {})),
}));

const setup = async () => {
  const handlers = {
    onCopy: vi.fn(),
    onOpenTerminal: vi.fn(),
    onNaturalLanguageSearch: vi.fn(),
    onSearch: vi.fn(),
  } satisfies ShortcutHandlers;
  renderHook(() => useShortcuts(handlers));
  // Let the bindings load
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return handlers;
};

const pressCtrl = (key: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', {
    key,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  document.body.dispatchEvent(event);
  return event;
};

describe('useShortcuts', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('runs a basic shortcut and claims its key', async () => {
    const handlers = await setup();
    expect(pressCtrl('c').defaultPrevented).toBe(true);
    expect(handlers.onCopy).toHaveBeenCalledTimes(1);
  });

  it('leaves the key of a hidden advanced shortcut alone', async () => {
    const handlers = await setup();
    expect(pressCtrl('`').defaultPrevented).toBe(false);
    expect(handlers.onOpenTerminal).not.toHaveBeenCalled();
  });

  it('runs the next binding when the first one on the key is hidden', async () => {
    const handlers = await setup();
    expect(pressCtrl('e').defaultPrevented).toBe(true);
    expect(handlers.onNaturalLanguageSearch).not.toHaveBeenCalled();
    expect(handlers.onSearch).toHaveBeenCalledTimes(1);
  });

  it('runs advanced shortcuts as soon as advanced features are turned on', async () => {
    const handlers = await setup();
    saveAdvancedFeatures(true);

    expect(pressCtrl('`').defaultPrevented).toBe(true);
    expect(handlers.onOpenTerminal).toHaveBeenCalledTimes(1);
    pressCtrl('e');
    expect(handlers.onNaturalLanguageSearch).toHaveBeenCalledTimes(1);
    expect(handlers.onSearch).not.toHaveBeenCalled();
  });
});
