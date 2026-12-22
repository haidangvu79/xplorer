import React, { forwardRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Minus,
  PanelLeft,
  PanelRight,
  Square,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTopBarSlots } from '@/contexts/TopBarSlotsContext';
import { useAppWindow } from '@/hooks/use-app-window';
import CrossTabBar from './top-bar/CrossTabBar';
import MoreMenu, { type MoreMenuProps } from './top-bar/MoreMenu';

export interface TopBarHandle {
  // Retained for API compatibility — search now lives in the sidebar
}
interface TopBarProps extends MoreMenuProps {
  leftSidebarCollapsed: boolean;
  setLeftSidebarCollapsed: (collapsed: boolean) => void;
  navigateBackInHistory?: () => void;
  navigateForwardInHistory?: () => void;
  canNavigateBackInHistory?: () => boolean;
  canNavigateForwardInHistory?: () => boolean;
  rightPanelOpen?: boolean;
  onToggleRightPanel?: () => void;
  onClearCollectionFilter?: () => void;
  'data-tour'?: string;
  // Cross-tab selection
  crossTabTotalCount?: number;
  crossTabTabCount?: number;
  hasMultiTabSelection?: boolean;
  onOpenBatchActions?: () => void;
  onClearCrossTabSelection?: () => void;
}

const BUTTON =
  'flex flex-shrink-0 rounded-md p-1.5 text-xp-text-secondary transition-colors hover:bg-xp-surface-light hover:text-xp-text disabled:pointer-events-none disabled:opacity-30';

const isControl = (target: EventTarget): boolean =>
  (target as HTMLElement).closest(
    'button, input, a, select, textarea, [role="button"], [role="menu"], [data-no-drag]',
  ) !== null;

/** The only bar at the top of the window. The active pane fills the address and view slots. */
const TopBar = React.memo(
  forwardRef<TopBarHandle, TopBarProps>(
    (
      {
        leftSidebarCollapsed,
        setLeftSidebarCollapsed,
        navigateBackInHistory,
        navigateForwardInHistory,
        canNavigateBackInHistory,
        canNavigateForwardInHistory,
        rightPanelOpen = false,
        onToggleRightPanel,
        onClearCollectionFilter,
        'data-tour': dataTour,
        crossTabTotalCount = 0,
        crossTabTabCount = 0,
        hasMultiTabSelection = false,
        onOpenBatchActions,
        onClearCrossTabSelection,
        ...menuProps
      },
      _ref,
    ) => {
      const { t } = useTranslation();
      const slots = useTopBarSlots();
      const { appWindowRef, isMaximized } = useAppWindow();
      const isMac = navigator.platform.toUpperCase().includes('MAC');
      const { activeCollectionFilter } = menuProps;

      return (
        <div data-tour={dataTour} className="flex-none border-b border-xp-border bg-xp-surface">
          <div
            className="flex h-10 items-center gap-1 px-2"
            // Leaves room for the macOS window buttons
            style={isMac ? { paddingLeft: '76px' } : undefined}
            onMouseDown={(e) => {
              if (isControl(e.target)) return;
              e.preventDefault();
              appWindowRef.current?.startDragging();
            }}
            onDoubleClick={(e) => {
              if (!isControl(e.target)) appWindowRef.current?.toggleMaximize();
            }}
          >
            <button
              onClick={() => setLeftSidebarCollapsed(!leftSidebarCollapsed)}
              className={BUTTON}
              aria-label={t('topBar.toggleSidebar')}
              aria-pressed={!leftSidebarCollapsed}
              title={t('topBar.toggleSidebarShortcut')}
            >
              <PanelLeft size={16} />
            </button>
            {navigateBackInHistory && (
              <button
                onClick={navigateBackInHistory}
                disabled={!canNavigateBackInHistory?.()}
                className={BUTTON}
                title={t('topBar.goBack')}
                aria-label={t('topBar.goBack')}
              >
                <ChevronLeft size={16} />
              </button>
            )}
            {navigateForwardInHistory && (
              <button
                onClick={navigateForwardInHistory}
                disabled={!canNavigateForwardInHistory?.()}
                className={BUTTON}
                title={t('topBar.goForward')}
                aria-label={t('topBar.goForward')}
              >
                <ChevronRight size={16} />
              </button>
            )}

            <div ref={slots?.setAddress} data-no-drag className="min-w-0 flex-1" />
            {/* Always leaves a place to drag the window by */}
            <div className="h-full w-8 flex-shrink-0" />

            {activeCollectionFilter && (
              <button
                onClick={onClearCollectionFilter}
                className="flex flex-shrink-0 items-center gap-1 rounded-md bg-xp-selected px-2 py-1 text-xs text-xp-text"
                title={t('topBar.clearFilter')}
                aria-label={t('topBar.clearFilter')}
              >
                <span className="max-w-[100px] truncate">{activeCollectionFilter.name}</span>
                <X size={12} />
              </button>
            )}
            <div ref={slots?.setView} data-no-drag className="flex flex-shrink-0 items-center" />
            {onToggleRightPanel && (
              <button
                onClick={onToggleRightPanel}
                className={`${BUTTON} ${rightPanelOpen ? 'bg-xp-selected' : ''}`}
                title={t('topBar.togglePreview')}
                aria-label={t('topBar.togglePreview')}
                aria-pressed={rightPanelOpen}
              >
                <PanelRight size={16} />
              </button>
            )}
            <MoreMenu {...menuProps} />

            {!isMac && (
              <div className="ml-2 flex items-center" role="toolbar" aria-label="Window controls">
                <button
                  onClick={() => appWindowRef.current?.minimize()}
                  className={BUTTON}
                  aria-label={t('topBar.minimize')}
                >
                  <Minus size={14} />
                </button>
                <button
                  onClick={() => appWindowRef.current?.toggleMaximize()}
                  className={BUTTON}
                  aria-label={isMaximized ? t('topBar.restore') : t('topBar.maximize')}
                >
                  {isMaximized ? <Copy size={14} /> : <Square size={14} />}
                </button>
                <button
                  onClick={() => appWindowRef.current?.close()}
                  className="xp-close-btn rounded p-2 transition-colors"
                  aria-label={t('topBar.closeWindow')}
                >
                  <X size={14} />
                </button>
              </div>
            )}
          </div>

          {hasMultiTabSelection && crossTabTotalCount > 0 && (
            <CrossTabBar
              crossTabTotalCount={crossTabTotalCount}
              crossTabTabCount={crossTabTabCount}
              onOpenBatchActions={onOpenBatchActions}
              onClearCrossTabSelection={onClearCrossTabSelection}
            />
          )}
        </div>
      );
    },
  ),
);
TopBar.displayName = 'TopBar';
export default TopBar;
