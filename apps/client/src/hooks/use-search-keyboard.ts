import { useState, useCallback, useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { isMac } from '@/lib/constants';
import type { GroupedResults, LiveSearchResult } from '@/hooks/use-live-search';
import type { ContentResult } from '@/lib/tauri-api';

// ── Types ────────────────────────────────────────────────────────────────────

export type SearchFlatItem =
  | { type: 'group-header'; parentDir: string }
  | { type: 'show-more' }
  | { type: 'content-header' }
  /** `content`: found by its text, not by its name */
  | { type: 'result'; item: LiveSearchResult; content?: ContentResult };

export interface VirtualRange {
  startIndex: number;
  endIndex: number;
  overscan: number;
  count: number;
}

export interface UseSearchKeyboardOptions {
  /** Flat list of rendered items; only results can be marked. */
  flatItems: readonly SearchFlatItem[];
  /**
   * Captures text, filters, scope, mode, and basePath. The active mark is
   * cleared immediately when this changes or the marked row does.
   */
  resetKey: string;
  /** Keep the marked virtualized row visible. */
  scrollToIndex: (index: number) => void;
  /** Plain Enter: navigate to the result's parent folder and select it. */
  onNavigate: (item: LiveSearchResult) => void;
  /** Cmd+Enter (macOS) or Ctrl+Enter (other): open the result. */
  onOpen: (item: LiveSearchResult) => void;
  /** Shift+Cmd+Enter (macOS) or Shift+Ctrl+Enter (other): reveal in OS file manager. */
  onReveal: (item: LiveSearchResult) => void;
  /** Override platform detection (defaults to `isMac` from `@/lib/constants`). */
  platformIsMac?: boolean;
}

export interface UseSearchKeyboardReturn {
  /** Index into `flatItems` of the marked result, or `null` when unmarked. */
  activeIndex: number | null;
  /** Mark a specific flat index (cleared if out of range or not a result row). */
  setActiveIndex: (index: number | null) => void;
  /** Remove the active mark. */
  clearActiveIndex: () => void;
  /** Input keyDown handler for local search mode. */
  handleKeyDown: (e: KeyboardEvent) => void;
}

interface ActiveSelection {
  index: number;
  items: readonly SearchFlatItem[];
  resetKey: string;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

export const isImeComposing = (e: KeyboardEvent): boolean =>
  e.nativeEvent.isComposing || e.keyCode === 229 || e.nativeEvent.keyCode === 229;

export const flattenGroupedResults = (
  groupedResults: readonly GroupedResults[],
): SearchFlatItem[] => {
  const items: SearchFlatItem[] = [];
  for (const group of groupedResults) {
    items.push({ type: 'group-header', parentDir: group.parentDir });
    for (const item of group.items) {
      items.push({ type: 'result', item });
    }
  }
  return items;
};

/**
 * Virtualizer range extractor that keeps `activeIndex` rendered even when
 * scrolled outside the viewport, so `aria-activedescendant` never dangles.
 */
export const pinIndexInRange = (range: VirtualRange, activeIndex: number | null): number[] => {
  const start = Math.max(range.startIndex - range.overscan, 0);
  const end = Math.min(range.endIndex + range.overscan, range.count - 1);
  const indices: number[] = [];
  for (let i = start; i <= end; i++) {
    indices.push(i);
  }
  if (
    activeIndex !== null &&
    activeIndex >= 0 &&
    activeIndex < range.count &&
    !indices.includes(activeIndex)
  ) {
    indices.push(activeIndex);
    indices.sort((a, b) => a - b);
  }
  return indices;
};

const findFirstResultIndex = (items: readonly SearchFlatItem[]): number | null => {
  for (let i = 0; i < items.length; i++) {
    if (items[i].type === 'result') return i;
  }
  return null;
};

const findNextResultIndex = (
  items: readonly SearchFlatItem[],
  fromIndex: number | null,
): number | null => {
  if (fromIndex === null) {
    return findFirstResultIndex(items);
  }
  for (let i = fromIndex + 1; i < items.length; i++) {
    if (items[i].type === 'result') return i;
  }
  return fromIndex;
};

const findPrevResultIndex = (
  items: readonly SearchFlatItem[],
  fromIndex: number | null,
): number | null => {
  if (fromIndex === null) {
    return null;
  }
  for (let i = fromIndex - 1; i >= 0; i--) {
    if (items[i].type === 'result') return i;
  }
  return null;
};

const resolveValidIndex = (
  selection: ActiveSelection | null,
  flatItems: readonly SearchFlatItem[],
  resetKey: string,
): number | null => {
  if (selection === null) return null;
  if (selection.resetKey !== resetKey) return null;
  const entry = flatItems[selection.index];
  // The same entry: rows added below it do not matter
  if (entry !== selection.items[selection.index]) return null;
  if (!entry || entry.type !== 'result') return null;
  return selection.index;
};

// ── Hook ─────────────────────────────────────────────────────────────────────

export const useSearchKeyboard = ({
  flatItems,
  resetKey,
  scrollToIndex,
  onNavigate,
  onOpen,
  onReveal,
  platformIsMac,
}: UseSearchKeyboardOptions): UseSearchKeyboardReturn => {
  const [selection, setSelection] = useState<ActiveSelection | null>(null);
  const selectionRef = useRef<ActiveSelection | null>(null);
  const useMacShortcuts = platformIsMac ?? isMac;

  // Derived synchronously during render so activeIndex never points at a stale
  // or removed row even for a single render frame.
  const activeIndex = useMemo(
    () => resolveValidIndex(selection, flatItems, resetKey),
    [selection, flatItems, resetKey],
  );

  // Clean up any stale selection so reverting resetKey later cannot revive it.
  useEffect(() => {
    const current = selectionRef.current;
    if (current !== null && resolveValidIndex(current, flatItems, resetKey) === null) {
      selectionRef.current = null;
    }
    setSelection((prev) => {
      if (prev === null) return null;
      return resolveValidIndex(prev, flatItems, resetKey) === null ? null : prev;
    });
  }, [flatItems, resetKey]);

  const setActiveIndex = useCallback(
    (index: number | null) => {
      if (index === null) {
        selectionRef.current = null;
        setSelection(null);
        return;
      }
      const entry = flatItems[index];
      if (!entry || entry.type !== 'result') {
        selectionRef.current = null;
        setSelection(null);
        return;
      }
      const next: ActiveSelection = { index, items: flatItems, resetKey };
      selectionRef.current = next;
      setSelection(next);
    },
    [flatItems, resetKey],
  );

  const clearActiveIndex = useCallback(() => {
    selectionRef.current = null;
    setSelection(null);
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (isImeComposing(e)) return;

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();

        const current = resolveValidIndex(selectionRef.current, flatItems, resetKey);
        const next =
          e.key === 'ArrowDown'
            ? findNextResultIndex(flatItems, current)
            : findPrevResultIndex(flatItems, current);

        if (next === current) return;

        const nextSelection: ActiveSelection | null =
          next === null ? null : { index: next, items: flatItems, resetKey };
        selectionRef.current = nextSelection;
        setSelection(nextSelection);

        if (next !== null) {
          scrollToIndex(next);
        }
        return;
      }

      if (e.key === 'Enter') {
        const primaryMod = useMacShortcuts ? e.metaKey : e.ctrlKey;
        const otherMod = useMacShortcuts ? e.ctrlKey : e.metaKey;

        if (e.altKey || otherMod) return;
        if (e.shiftKey && !primaryMod) return;

        e.preventDefault();

        const current = resolveValidIndex(selectionRef.current, flatItems, resetKey);
        const targetIndex = current !== null ? current : findFirstResultIndex(flatItems);
        if (targetIndex === null) return;

        const entry = flatItems[targetIndex];
        if (!entry || entry.type !== 'result') return;

        if (primaryMod && e.shiftKey) {
          onReveal(entry.item);
        } else if (primaryMod) {
          onOpen(entry.item);
        } else {
          onNavigate(entry.item);
        }
      }
    },
    [flatItems, resetKey, scrollToIndex, useMacShortcuts, onNavigate, onOpen, onReveal],
  );

  return {
    activeIndex,
    setActiveIndex,
    clearActiveIndex,
    handleKeyDown,
  };
};
