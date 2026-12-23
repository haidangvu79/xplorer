import { describe, it, expect, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useLayoutState, type LayoutState } from '@/hooks/use-layout-state';
import { STORAGE_KEYS } from '@/lib/storage-keys';

/** The state of the very first render, before any effect can correct it. */
const firstRender = (saved: Record<string, unknown> = {}): LayoutState => {
  localStorage.setItem(STORAGE_KEYS.UI_STATE, JSON.stringify(saved));
  const renders: LayoutState[] = [];
  renderHook(() => {
    const state = useLayoutState();
    renders.push(state);
    return state;
  });
  return renders[0];
};

const OPEN = { rightSidebarCollapsed: false, bottomPanelCollapsed: false };

describe('useLayoutState', () => {
  afterEach(() => {
    localStorage.clear();
  });

  describe('with advanced features off', () => {
    it('starts with basic tabs in closed panels', () => {
      expect(firstRender()).toMatchObject({
        rightPanelTab: 'preview',
        rightSidebarCollapsed: true,
        bottomPanelTab: 'activity-log',
        bottomPanelCollapsed: true,
      });
    });

    it.each([
      ['chat', 'terminal'],
      ['agent-manager', 'agents'],
      ['git-graph', 'git'],
    ])('never mounts the saved %s and %s panels', (rightPanelTab, bottomPanelTab) => {
      expect(firstRender({ ...OPEN, rightPanelTab, bottomPanelTab })).toMatchObject({
        rightPanelTab: 'preview',
        rightSidebarCollapsed: true,
        bottomPanelTab: 'activity-log',
        bottomPanelCollapsed: true,
      });
    });

    it('restores basic panels as they were', () => {
      const saved = { ...OPEN, rightPanelTab: 'tokenizer', bottomPanelTab: 'properties' };
      expect(firstRender(saved)).toMatchObject(saved);
    });

    it.each(['output', 'activity', 'history'])(
      'moves the old %s tab to the activity log and keeps it open',
      (bottomPanelTab) => {
        expect(firstRender({ ...OPEN, bottomPanelTab })).toMatchObject({
          bottomPanelTab: 'activity-log',
          bottomPanelCollapsed: false,
        });
      },
    );
  });

  describe('with advanced features on', () => {
    it('defaults the bottom panel to the terminal', () => {
      expect(firstRender({ advancedFeatures: true }).bottomPanelTab).toBe('terminal');
    });

    it('restores advanced panels as they were', () => {
      const saved = { ...OPEN, rightPanelTab: 'chat', bottomPanelTab: 'terminal' };
      expect(firstRender({ ...saved, advancedFeatures: true })).toMatchObject(saved);
    });
  });
});
