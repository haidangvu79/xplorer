import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type React from 'react';
import {
  flattenGroupedResults,
  pinIndexInRange,
  useSearchKeyboard,
  type SearchFlatItem,
  type UseSearchKeyboardOptions,
} from '@/hooks/use-search-keyboard';
import { isMac } from '@/lib/constants';
import type { GroupedResults, LiveSearchResult } from '@/hooks/use-live-search';

const makeResult = (path: string, overrides: Partial<LiveSearchResult> = {}): LiveSearchResult => {
  const parts = path.split('/');
  const name = parts.pop() || '';
  const parentDir = parts.join('/');
  const ext = name.includes('.') ? name.split('.').pop()?.toLowerCase() || '' : '';
  return {
    file: {
      name,
      path,
      is_dir: false,
      size: 128,
      modified: 1_700_000_000,
      file_type: ext,
      is_readonly: false,
    },
    relevance: 2,
    parentDir,
    relativePath: name,
    ...overrides,
  };
};

const makeKeyEvent = (
  key: string,
  opts: {
    metaKey?: boolean;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    isComposing?: boolean;
    keyCode?: number;
  } = {},
) => {
  const preventDefault = vi.fn();
  const keyCode = opts.keyCode ?? 0;
  const event = {
    key,
    metaKey: opts.metaKey ?? false,
    ctrlKey: opts.ctrlKey ?? false,
    shiftKey: opts.shiftKey ?? false,
    altKey: opts.altKey ?? false,
    keyCode,
    preventDefault,
    nativeEvent: {
      isComposing: opts.isComposing ?? false,
      keyCode,
    },
  } as unknown as React.KeyboardEvent;
  return { event, preventDefault };
};

describe('useSearchKeyboard', () => {
  const itemA1 = makeResult('/dirA/a1.txt');
  const itemA2 = makeResult('/dirA/a2.txt');
  const itemB1 = makeResult('/dirB/b1.pdf');

  // Flat indices: 0 = header(/dirA), 1 = a1, 2 = a2, 3 = header(/dirB), 4 = b1
  const grouped: GroupedResults[] = [
    { parentDir: '/dirA', items: [itemA1, itemA2] },
    { parentDir: '/dirB', items: [itemB1] },
  ];
  const sampleFlatItems: SearchFlatItem[] = flattenGroupedResults(grouped);

  const scrollToIndex = vi.fn();
  const onNavigate = vi.fn();
  const onOpen = vi.fn();
  const onReveal = vi.fn();

  const renderKeyboard = (overrides: Partial<UseSearchKeyboardOptions> = {}) => {
    const initialProps: UseSearchKeyboardOptions = {
      flatItems: sampleFlatItems,
      resetKey: 'local\0/dir\0q\0all\0\0any\0any\0folder',
      scrollToIndex,
      onNavigate,
      onOpen,
      onReveal,
      platformIsMac: true,
      ...overrides,
    };
    return renderHook((props: UseSearchKeyboardOptions) => useSearchKeyboard(props), {
      initialProps,
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Arrow navigation, skipping non-results, bounds & scrollToIndex', () => {
    it('moves down and up skipping group headers, stops at ends, and unmarks above first', () => {
      const { result } = renderKeyboard();
      expect(result.current.activeIndex).toBeNull();

      // Down from unmarked -> index 1 (skips group header 0)
      const d1 = makeKeyEvent('ArrowDown');
      act(() => result.current.handleKeyDown(d1.event));
      expect(d1.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.activeIndex).toBe(1);
      expect(scrollToIndex).toHaveBeenLastCalledWith(1);

      // Down -> index 2
      const d2 = makeKeyEvent('ArrowDown');
      act(() => result.current.handleKeyDown(d2.event));
      expect(d2.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.activeIndex).toBe(2);
      expect(scrollToIndex).toHaveBeenLastCalledWith(2);

      // Down -> index 4 (skips group header 3)
      const d3 = makeKeyEvent('ArrowDown');
      act(() => result.current.handleKeyDown(d3.event));
      expect(d3.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.activeIndex).toBe(4);
      expect(scrollToIndex).toHaveBeenLastCalledWith(4);

      // Down at last result -> stops at 4 (never selects "show more" index 5), still prevents caret jump
      scrollToIndex.mockClear();
      const d4 = makeKeyEvent('ArrowDown');
      act(() => result.current.handleKeyDown(d4.event));
      expect(d4.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.activeIndex).toBe(4);
      expect(scrollToIndex).not.toHaveBeenCalled();

      // Up -> index 2 (skips group header 3)
      const u1 = makeKeyEvent('ArrowUp');
      act(() => result.current.handleKeyDown(u1.event));
      expect(u1.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.activeIndex).toBe(2);
      expect(scrollToIndex).toHaveBeenLastCalledWith(2);

      // Up -> index 1
      const u2 = makeKeyEvent('ArrowUp');
      act(() => result.current.handleKeyDown(u2.event));
      expect(result.current.activeIndex).toBe(1);
      expect(scrollToIndex).toHaveBeenLastCalledWith(1);

      // Up above first result -> removes mark (null), does not scroll
      scrollToIndex.mockClear();
      const u3 = makeKeyEvent('ArrowUp');
      act(() => result.current.handleKeyDown(u3.event));
      expect(u3.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.activeIndex).toBeNull();
      expect(scrollToIndex).not.toHaveBeenCalled();

      // Up while unmarked -> stays null
      const u4 = makeKeyEvent('ArrowUp');
      act(() => result.current.handleKeyDown(u4.event));
      expect(u4.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.activeIndex).toBeNull();
      expect(scrollToIndex).not.toHaveBeenCalled();
    });

    it('leaves Home and End untouched for text editing', () => {
      const { result } = renderKeyboard();
      act(() => result.current.setActiveIndex(2));
      expect(result.current.activeIndex).toBe(2);

      const home = makeKeyEvent('Home');
      const end = makeKeyEvent('End');
      act(() => {
        result.current.handleKeyDown(home.event);
        result.current.handleKeyDown(end.event);
      });

      expect(home.preventDefault).not.toHaveBeenCalled();
      expect(end.preventDefault).not.toHaveBeenCalled();
      expect(result.current.activeIndex).toBe(2);
    });

    it('handles empty and header-only lists safely', () => {
      const { result } = renderKeyboard({
        flatItems: [{ type: 'group-header', parentDir: '/empty' }],
      });

      const down = makeKeyEvent('ArrowDown');
      act(() => result.current.handleKeyDown(down.event));
      expect(down.preventDefault).toHaveBeenCalledTimes(1);
      expect(result.current.activeIndex).toBeNull();
      expect(scrollToIndex).not.toHaveBeenCalled();
    });

    it('does not hijack modified arrow keys (e.g. Shift+ArrowDown)', () => {
      const { result } = renderKeyboard();
      const shiftDown = makeKeyEvent('ArrowDown', { shiftKey: true });
      act(() => result.current.handleKeyDown(shiftDown.event));
      expect(shiftDown.preventDefault).not.toHaveBeenCalled();
      expect(result.current.activeIndex).toBeNull();
    });
  });

  describe('Enter, Cmd/Ctrl+Enter, Shift+Cmd/Ctrl+Enter & platform detection', () => {
    it('Enter navigates to the first result when none is marked, or the marked result', () => {
      const { result } = renderKeyboard();

      const enterFirst = makeKeyEvent('Enter');
      act(() => result.current.handleKeyDown(enterFirst.event));
      expect(enterFirst.preventDefault).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledWith(itemA1);

      onNavigate.mockClear();
      act(() => result.current.setActiveIndex(4));

      const enterMarked = makeKeyEvent('Enter');
      act(() => result.current.handleKeyDown(enterMarked.event));
      expect(onNavigate).toHaveBeenCalledWith(itemB1);
    });

    it('uses Meta (Cmd) on macOS for open and reveal, ignoring Ctrl', () => {
      const { result } = renderKeyboard({ platformIsMac: true });
      act(() => result.current.setActiveIndex(2));

      // Cmd+Enter -> open
      const cmdEnter = makeKeyEvent('Enter', { metaKey: true });
      act(() => result.current.handleKeyDown(cmdEnter.event));
      expect(cmdEnter.preventDefault).toHaveBeenCalledTimes(1);
      expect(onOpen).toHaveBeenCalledWith(itemA2);
      expect(onNavigate).not.toHaveBeenCalled();
      expect(onReveal).not.toHaveBeenCalled();

      // Shift+Cmd+Enter -> reveal
      const shiftCmdEnter = makeKeyEvent('Enter', { metaKey: true, shiftKey: true });
      act(() => result.current.handleKeyDown(shiftCmdEnter.event));
      expect(shiftCmdEnter.preventDefault).toHaveBeenCalledTimes(1);
      expect(onReveal).toHaveBeenCalledWith(itemA2);

      // Ctrl+Enter on macOS -> ignored
      onOpen.mockClear();
      onNavigate.mockClear();
      onReveal.mockClear();
      const ctrlEnter = makeKeyEvent('Enter', { ctrlKey: true });
      act(() => result.current.handleKeyDown(ctrlEnter.event));
      expect(ctrlEnter.preventDefault).not.toHaveBeenCalled();
      expect(onOpen).not.toHaveBeenCalled();
      expect(onNavigate).not.toHaveBeenCalled();
      expect(onReveal).not.toHaveBeenCalled();
    });

    it('uses Ctrl on non-Mac systems for open and reveal, ignoring Meta', () => {
      const { result } = renderKeyboard({ platformIsMac: false });
      act(() => result.current.setActiveIndex(4));

      // Ctrl+Enter -> open
      const ctrlEnter = makeKeyEvent('Enter', { ctrlKey: true });
      act(() => result.current.handleKeyDown(ctrlEnter.event));
      expect(ctrlEnter.preventDefault).toHaveBeenCalledTimes(1);
      expect(onOpen).toHaveBeenCalledWith(itemB1);

      // Shift+Ctrl+Enter -> reveal
      const shiftCtrlEnter = makeKeyEvent('Enter', { ctrlKey: true, shiftKey: true });
      act(() => result.current.handleKeyDown(shiftCtrlEnter.event));
      expect(shiftCtrlEnter.preventDefault).toHaveBeenCalledTimes(1);
      expect(onReveal).toHaveBeenCalledWith(itemB1);

      // Meta+Enter on non-Mac -> ignored
      onOpen.mockClear();
      onNavigate.mockClear();
      onReveal.mockClear();
      const metaEnter = makeKeyEvent('Enter', { metaKey: true });
      act(() => result.current.handleKeyDown(metaEnter.event));
      expect(metaEnter.preventDefault).not.toHaveBeenCalled();
      expect(onOpen).not.toHaveBeenCalled();
      expect(onNavigate).not.toHaveBeenCalled();
      expect(onReveal).not.toHaveBeenCalled();
    });

    it('defaults platform modifier to isMac from @/lib/constants', () => {
      const { result } = renderKeyboard({ platformIsMac: undefined });
      const openEv = makeKeyEvent('Enter', isMac ? { metaKey: true } : { ctrlKey: true });
      act(() => result.current.handleKeyDown(openEv.event));
      expect(onOpen).toHaveBeenCalledWith(itemA1);
    });
  });

  describe('IME composition guard', () => {
    it('ignores arrows and Enter combinations while nativeEvent.isComposing is true', () => {
      const { result } = renderKeyboard({ platformIsMac: true });
      const keys = [
        makeKeyEvent('ArrowDown', { isComposing: true }),
        makeKeyEvent('ArrowUp', { isComposing: true }),
        makeKeyEvent('Enter', { isComposing: true }),
        makeKeyEvent('Enter', { metaKey: true, isComposing: true }),
        makeKeyEvent('Enter', { metaKey: true, shiftKey: true, isComposing: true }),
      ];

      act(() => {
        for (const { event } of keys) {
          result.current.handleKeyDown(event);
        }
      });

      for (const { preventDefault } of keys) {
        expect(preventDefault).not.toHaveBeenCalled();
      }
      expect(result.current.activeIndex).toBeNull();
      expect(onNavigate).not.toHaveBeenCalled();
      expect(onOpen).not.toHaveBeenCalled();
      expect(onReveal).not.toHaveBeenCalled();
      expect(scrollToIndex).not.toHaveBeenCalled();
    });

    it('ignores arrows and Enter combinations when keyCode is 229', () => {
      const { result } = renderKeyboard({ platformIsMac: true });
      const keys = [
        makeKeyEvent('ArrowDown', { keyCode: 229 }),
        makeKeyEvent('ArrowUp', { keyCode: 229 }),
        makeKeyEvent('Enter', { keyCode: 229 }),
        makeKeyEvent('Enter', { metaKey: true, keyCode: 229 }),
        makeKeyEvent('Enter', { metaKey: true, shiftKey: true, keyCode: 229 }),
      ];

      act(() => {
        for (const { event } of keys) {
          result.current.handleKeyDown(event);
        }
      });

      for (const { preventDefault } of keys) {
        expect(preventDefault).not.toHaveBeenCalled();
      }
      expect(result.current.activeIndex).toBeNull();
      expect(onNavigate).not.toHaveBeenCalled();
      expect(onOpen).not.toHaveBeenCalled();
      expect(onReveal).not.toHaveBeenCalled();
    });
  });

  describe('Resetting activeIndex on results, text, or filter changes', () => {
    it('clears activeIndex when flatItems changes and never points to a removed row', () => {
      const baseProps: UseSearchKeyboardOptions = {
        flatItems: sampleFlatItems,
        resetKey: 'k1',
        scrollToIndex,
        onNavigate,
        onOpen,
        onReveal,
        platformIsMac: true,
      };
      const { result, rerender } = renderHook(
        (props: UseSearchKeyboardOptions) => useSearchKeyboard(props),
        { initialProps: baseProps },
      );

      act(() => result.current.setActiveIndex(4));
      expect(result.current.activeIndex).toBe(4);

      const shorterList: SearchFlatItem[] = [
        { type: 'group-header', parentDir: '/dirA' },
        { type: 'result', item: itemA1 },
      ];
      rerender({ ...baseProps, flatItems: shorterList });
      expect(result.current.activeIndex).toBeNull();
    });

    it('clears activeIndex when resetKey changes and does not revive it if resetKey reverts', () => {
      const baseProps: UseSearchKeyboardOptions = {
        flatItems: sampleFlatItems,
        resetKey: 'query-a',
        scrollToIndex,
        onNavigate,
        onOpen,
        onReveal,
        platformIsMac: true,
      };
      const { result, rerender } = renderHook(
        (props: UseSearchKeyboardOptions) => useSearchKeyboard(props),
        { initialProps: baseProps },
      );

      act(() => result.current.setActiveIndex(2));
      expect(result.current.activeIndex).toBe(2);

      // Query or filter changed
      rerender({ ...baseProps, resetKey: 'query-b' });
      expect(result.current.activeIndex).toBeNull();

      // Reverting resetKey back to 'query-a' must keep activeIndex cleared
      rerender({ ...baseProps, resetKey: 'query-a' });
      expect(result.current.activeIndex).toBeNull();
    });

    it('rejects non-result or out-of-range indices in setActiveIndex', () => {
      const { result } = renderKeyboard();

      act(() => result.current.setActiveIndex(0)); // group header
      expect(result.current.activeIndex).toBeNull();

      act(() => result.current.setActiveIndex(99)); // out of bounds
      expect(result.current.activeIndex).toBeNull();

      act(() => result.current.setActiveIndex(2));
      expect(result.current.activeIndex).toBe(2);

      act(() => result.current.clearActiveIndex());
      expect(result.current.activeIndex).toBeNull();
    });
  });

  describe('pinIndexInRange', () => {
    it('pins activeIndex in sorted order when scrolled outside the visible window', () => {
      const range = { startIndex: 10, endIndex: 12, overscan: 1, count: 20 };
      expect(pinIndexInRange(range, null)).toEqual([9, 10, 11, 12, 13]);
      expect(pinIndexInRange(range, 2)).toEqual([2, 9, 10, 11, 12, 13]);
      expect(pinIndexInRange(range, 11)).toEqual([9, 10, 11, 12, 13]);
      expect(pinIndexInRange(range, 18)).toEqual([9, 10, 11, 12, 13, 18]);
      expect(pinIndexInRange(range, 20)).toEqual([9, 10, 11, 12, 13]);
    });
  });
});
