import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  Bot,
  ChevronUp,
  Columns,
  Filter,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  PanelBottom,
  PanelRight,
  Plus,
  Puzzle,
  RefreshCw,
  Rows,
  Search,
  Settings,
  ShoppingCart,
} from 'lucide-react';
import { useLocation } from 'wouter';
import { useTranslation } from 'react-i18next';
import AgentStatusIndicator from '@/components/panels/agent-manager/AgentStatusIndicator';
import { useTopBarSlots } from '@/contexts/TopBarSlotsContext';
import { useWindowEvent } from '@/hooks/use-window-event';
import { useAdvancedFeatures } from '@/hooks/use-advanced-features';
import { type FileCollection, getAllCollections, isQuickFilter } from '@/lib/collections';
import { ROOT_PATH } from '@/lib/constants';
import { extensionHost } from '@/lib/extension-host';
import { TauriAPI } from '@/lib/tauri-api';
import { isAdvancedRightPanel } from '@/lib/ui-state';
import { renderIcon } from '@/lib/utils';
import { MenuGroup, MenuItem, MenuSeparator } from './MenuItem';

export interface MoreMenuProps {
  currentPath: string;
  navigateUp?: () => void;
  refetch?: () => void;
  onAddTab?: () => void;
  onSplitRight?: () => void;
  onSplitDown?: () => void;
  onOpenPanel?: (id: string) => void;
  bottomPanelOpen?: boolean;
  onToggleBottomPanel?: () => void;
  activeCollectionFilter?: FileCollection | null;
  onToggleCollectionFilter?: (collection: FileCollection) => void;
}

const useExtensionPanels = () => {
  const version = useSyncExternalStore(extensionHost.subscribe, extensionHost.getSnapshotVersion);
  return useMemo(() => {
    try {
      return extensionHost.getRegisteredPanels();
    } catch {
      return [];
    }
    // `version` changes whenever an extension adds or removes a panel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);
};

const moveFocus = (menu: HTMLElement, step: 1 | -1): void => {
  const items = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')];
  if (items.length === 0) return;
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = at === -1 && step === -1 ? items.length - 1 : at + step;
  items[(next + items.length) % items.length].focus();
};

/** The “…” menu: everything that does not need a button of its own. */
const MoreMenu = ({
  currentPath,
  navigateUp,
  refetch,
  onAddTab,
  onSplitRight,
  onSplitDown,
  onOpenPanel,
  bottomPanelOpen = false,
  onToggleBottomPanel,
  activeCollectionFilter,
  onToggleCollectionFilter,
}: MoreMenuProps) => {
  const { t } = useTranslation();
  const [, setLocation] = useLocation();
  const slots = useTopBarSlots();
  const open = slots?.menuOpen ?? false;
  const setOpen = slots?.setMenuOpen;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [group, setGroup] = useState<'split' | 'filters' | 'panels' | null>(null);
  const toggleGroup = (next: 'split' | 'filters' | 'panels') =>
    setGroup(group === next ? null : next);
  const advanced = useAdvancedFeatures();
  const extensionPanels = useExtensionPanels();
  const [quickFilters, setQuickFilters] = useState<FileCollection[]>(() =>
    getAllCollections().filter(isQuickFilter),
  );
  useWindowEvent('collections-changed', () =>
    setQuickFilters(getAllCollections().filter(isQuickFilter)),
  );

  useEffect(() => {
    if (!open) return;
    setGroup(null);
    const close = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen?.(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open, setOpen]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open) return;
    if (e.key === 'Escape') {
      setOpen?.(false);
      triggerRef.current?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      moveFocus(e.currentTarget, e.key === 'ArrowDown' ? 1 : -1);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const createChat = async () => {
    try {
      await TauriAPI.createChatFile(currentPath);
      refetch?.();
    } catch (err) {
      console.error('Failed to create chat:', err);
    }
  };

  const panels: { id: string; icon: React.ReactNode; label: string }[] = [
    { id: 'preview', icon: <PanelRight size={14} />, label: t('topBar.panels.preview') },
    { id: 'tokenizer', icon: <Search size={14} />, label: t('topBar.panels.contentSearch') },
    { id: 'chat', icon: <MessageSquare size={14} />, label: t('topBar.panels.chat') },
    {
      id: 'agent-manager',
      icon: (
        <AgentStatusIndicator>
          <Bot size={14} />
        </AgentStatusIndicator>
      ),
      label: t('topBar.panels.agents'),
    },
    ...extensionPanels.map(({ id, icon, title }) => ({ id, icon, label: title })),
    { id: 'performance', icon: <Activity size={14} />, label: t('topBar.panels.performance') },
    { id: 'extensions', icon: <Puzzle size={14} />, label: t('topBar.panels.extensions') },
    { id: 'marketplace', icon: <ShoppingCart size={14} />, label: t('topBar.panels.marketplace') },
  ];

  const panelItems = panels
    .filter(({ id }) => advanced || !isAdvancedRightPanel(id))
    .map(({ id, icon, label }) => (
      <MenuItem key={id} icon={icon} label={label} onSelect={() => onOpenPanel?.(id)} />
    ));

  return (
    <div
      ref={rootRef}
      data-tour="extensions-bar"
      className="relative flex-shrink-0"
      onKeyDown={handleKeyDown}
    >
      <button
        ref={triggerRef}
        type="button"
        data-tour="bottom-panel-toggle"
        onClick={() => setOpen?.(!open)}
        className={`flex rounded-md p-1.5 text-xp-text-secondary transition-colors hover:bg-xp-surface-light hover:text-xp-text ${
          open ? 'bg-xp-surface-light' : ''
        }`}
        title={t('topBar.more')}
        aria-label={t('topBar.more')}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreHorizontal size={16} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('topBar.more')}
          className="absolute right-0 top-full z-[9999] mt-1 w-60 overflow-y-auto rounded-lg border border-xp-border bg-xp-popover p-1 shadow-xl"
          style={{ maxHeight: 'calc(100vh - 64px)' }}
        >
          {/* File actions of the active pane */}
          <div ref={slots?.setMenu} />

          {navigateUp && (
            <MenuItem
              icon={<ChevronUp size={14} />}
              label={t('topBar.goUp')}
              onSelect={navigateUp}
              disabled={currentPath === ROOT_PATH}
            />
          )}
          {refetch && (
            <MenuItem
              icon={<RefreshCw size={14} />}
              label={t('topBar.refresh')}
              onSelect={refetch}
            />
          )}
          {advanced && !currentPath.startsWith('xplorer://') && (
            <MenuItem
              icon={<MessageSquarePlus size={14} />}
              label={t('topBar.newChat')}
              onSelect={createChat}
            />
          )}
          <MenuSeparator />
          {onAddTab && (
            <MenuItem icon={<Plus size={14} />} label={t('topBar.newTab')} onSelect={onAddTab} />
          )}
          {(onSplitRight || onSplitDown) && (
            <MenuGroup
              icon={<Columns size={14} />}
              label={t('topBar.split')}
              open={group === 'split'}
              onToggle={() => toggleGroup('split')}
            >
              {onSplitRight && (
                <MenuItem
                  icon={<Columns size={14} />}
                  label={t('topBar.splitRight')}
                  onSelect={onSplitRight}
                />
              )}
              {onSplitDown && (
                <MenuItem
                  icon={<Rows size={14} />}
                  label={t('topBar.splitDown')}
                  onSelect={onSplitDown}
                />
              )}
            </MenuGroup>
          )}
          <MenuSeparator />
          <MenuGroup
            icon={<Filter size={14} />}
            label={t('topBar.quickFilters')}
            open={group === 'filters'}
            onToggle={() => toggleGroup('filters')}
          >
            {quickFilters.map((col) => (
              <MenuItem
                key={col.id}
                icon={renderIcon(col.icon, 14)}
                label={col.name}
                checked={activeCollectionFilter?.id === col.id}
                onSelect={() => onToggleCollectionFilter?.(col)}
              />
            ))}
          </MenuGroup>
          {advanced ? (
            <MenuGroup
              icon={<PanelRight size={14} />}
              label={t('topBar.panels.title')}
              open={group === 'panels'}
              onToggle={() => toggleGroup('panels')}
            >
              {panelItems}
            </MenuGroup>
          ) : (
            // Only the basic panels are left: show them without a group
            panelItems
          )}
          {onToggleBottomPanel && (
            <MenuItem
              icon={<PanelBottom size={14} />}
              label={t('topBar.bottomPanel')}
              checked={bottomPanelOpen}
              onSelect={onToggleBottomPanel}
            />
          )}
          <MenuSeparator />
          <MenuItem
            icon={<Settings size={14} />}
            label={t('topBar.settings')}
            onSelect={() => setLocation('/settings')}
          />
        </div>
      )}
    </div>
  );
};

export default MoreMenu;
