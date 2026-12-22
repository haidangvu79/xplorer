import { useEffect, useSyncExternalStore } from 'react';
import {
  ADVANCED_FEATURES_EVENT,
  isAdvancedBottomTab,
  isAdvancedRightPanel,
  loadAdvancedFeatures,
} from '@/lib/ui-state';

const subscribe = (onChange: () => void): (() => void) => {
  window.addEventListener(ADVANCED_FEATURES_EVENT, onChange);
  // Another window changed the switch
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(ADVANCED_FEATURES_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
};

/** Whether AI, agents, terminal, developer details and extension panels are shown. */
export const useAdvancedFeatures = (): boolean =>
  useSyncExternalStore(subscribe, loadAdvancedFeatures);

interface PanelGuardOptions {
  rightPanelTab: string;
  setRightPanelTab: (tab: string) => void;
  setRightSidebarCollapsed: (collapsed: boolean) => void;
  bottomPanelTab: string;
  setBottomPanelTab: (tab: string) => void;
  setBottomPanelCollapsed: (collapsed: boolean) => void;
}

/**
 * Closes an advanced panel when advanced features are off: one that was saved
 * from an earlier session, left open when the switch was turned off, or opened
 * by a path that was not hidden.
 */
export const useAdvancedPanelGuard = ({
  rightPanelTab,
  setRightPanelTab,
  setRightSidebarCollapsed,
  bottomPanelTab,
  setBottomPanelTab,
  setBottomPanelCollapsed,
}: PanelGuardOptions): void => {
  const advanced = useAdvancedFeatures();

  useEffect(() => {
    if (advanced || !isAdvancedRightPanel(rightPanelTab)) return;
    setRightPanelTab('preview');
    setRightSidebarCollapsed(true);
  }, [advanced, rightPanelTab, setRightPanelTab, setRightSidebarCollapsed]);

  useEffect(() => {
    if (advanced || !isAdvancedBottomTab(bottomPanelTab)) return;
    // Switching the tab opens the panel, so close it afterwards
    setBottomPanelTab('activity-log');
    setBottomPanelCollapsed(true);
  }, [advanced, bottomPanelTab, setBottomPanelTab, setBottomPanelCollapsed]);
};
