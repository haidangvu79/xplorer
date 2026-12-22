import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Check,
  FilePlus,
  FolderPlus,
  Info,
  Link,
  Package,
  PackageOpen,
  Rows3,
  Terminal,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { TopBarSlot } from '@/contexts/TopBarSlotsContext';
import { useAdvancedFeatures } from '@/hooks/use-advanced-features';
import type { SortField } from '@/lib/utils';
import { MenuItem, MenuSeparator } from './top-bar/MenuItem';

interface ViewMode {
  id: string;
  name: string;
  icon: React.ReactNode;
}

interface SortOption {
  id: SortField;
  name: string;
  icon: React.ReactNode;
}

interface OperationBarProps {
  viewMode: string;
  setViewMode: (mode: string) => void;
  viewModes: Record<string, ViewMode>;
  sortBy: SortField;
  setSortBy: (sortBy: SortField) => void;
  sortOrder: 'asc' | 'desc';
  toggleSortOrder: () => void;
  sortOptions: Record<SortField, SortOption>;
  groupByDate?: boolean;
  setGroupByDate?: (enabled: boolean) => void;
  handleCreateFolder: () => void;
  setBottomPanelCollapsed: (collapsed: boolean) => void;
  setBottomPanelTab: (tab: 'terminal' | 'output' | 'git' | string) => void;
  onSelectAll?: () => void;
  onSelectNone?: () => void;
  onInvertSelection?: () => void;
  onAdvancedSelection?: () => void;
  /** Whether size heatmap badges are shown */
  showSizeBadges?: boolean;
  /** Toggle size heatmap badges */
  onToggleSizeBadges?: () => void;
  /** Whether the current view mode was auto-detected */
  isAutoDetected?: boolean;
  /** Callback to clear the auto-detected view and re-trigger detection */
  onClearAutoDetect?: () => void;
  /** Optional action callbacks for the gear menu */
  onCreateFile?: () => void;
  onCompress?: () => void;
  onExtract?: () => void;
  onProperties?: () => void;
  onCopyPath?: () => void;
  /** Current directory path (used for Open in Terminal fallback) */
  currentPath?: string;
}

const TRIGGER =
  'flex items-center gap-1.5 rounded-md p-1.5 text-xs text-xp-text-secondary transition-colors hover:bg-xp-surface-light hover:text-xp-text';
const POPUP =
  'absolute right-0 top-full z-[9999] mt-1 min-w-[180px] rounded-lg border border-xp-border bg-xp-popover p-1 shadow-xl';

const Option = ({
  icon,
  label,
  active,
  mark,
  onClick,
}: {
  icon?: React.ReactNode;
  label: string;
  active: boolean;
  mark?: React.ReactNode;
  onClick: () => void;
}) => (
  <button
    type="button"
    role="menuitemradio"
    aria-checked={active}
    onClick={onClick}
    className={`flex w-full items-center gap-2.5 rounded px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-xp-surface-light ${
      active ? 'bg-xp-selected font-medium' : ''
    }`}
  >
    {icon && <span className="flex w-4 justify-center text-xp-text-secondary">{icon}</span>}
    <span className="flex-1">{label}</span>
    {active && (mark ?? <Check size={13} />)}
  </button>
);

/**
 * View and file actions of a pane. They show in the window's top bar: view and
 * sort as buttons, the rest in its “…” menu.
 */
const OperationBar = ({
  viewMode,
  setViewMode,
  viewModes,
  sortBy,
  setSortBy,
  sortOrder,
  toggleSortOrder,
  sortOptions,
  groupByDate,
  setGroupByDate,
  handleCreateFolder,
  setBottomPanelCollapsed,
  setBottomPanelTab,
  showSizeBadges,
  onToggleSizeBadges,
  onCreateFile,
  onCompress,
  onExtract,
  onProperties,
  onCopyPath,
}: OperationBarProps) => {
  const { t } = useTranslation();
  const advanced = useAdvancedFeatures();
  const [openDropdown, setOpenDropdown] = useState<'view' | 'sort' | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openDropdown) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!barRef.current?.contains(e.target as Node)) setOpenDropdown(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDropdown(null);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openDropdown]);

  const choose = (action: () => void) => () => {
    action();
    setOpenDropdown(null);
  };

  const view = viewModes[viewMode];
  const sortName = sortOptions?.[sortBy]?.name || 'Name';
  const sortLabel = t('operationBar.sortBy', {
    name: sortName,
    order: sortOrder === 'asc' ? 'ascending' : 'descending',
  });
  const viewLabel = t('operationBar.viewMode', { name: view?.name || 'Medium Icons' });

  return (
    <>
      <TopBarSlot name="view">
        <div ref={barRef} className="flex items-center gap-1">
          <div className="relative">
            <button
              onClick={() => setOpenDropdown(openDropdown === 'view' ? null : 'view')}
              className={TRIGGER}
              title={viewLabel}
              aria-label={viewLabel}
              aria-haspopup="menu"
              aria-expanded={openDropdown === 'view'}
            >
              {view?.icon ?? <Rows3 size={16} />}
            </button>
            {openDropdown === 'view' && (
              <div role="menu" className={POPUP}>
                {Object.values(viewModes).map((mode) => (
                  <Option
                    key={mode.id}
                    icon={mode.icon}
                    label={mode.name}
                    active={viewMode === mode.id}
                    onClick={choose(() => setViewMode(mode.id))}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              onClick={() => setOpenDropdown(openDropdown === 'sort' ? null : 'sort')}
              className={TRIGGER}
              title={sortLabel}
              aria-label={sortLabel}
              aria-haspopup="menu"
              aria-expanded={openDropdown === 'sort'}
            >
              <ArrowUpDown size={15} />
            </button>
            {openDropdown === 'sort' && sortOptions && (
              <div role="menu" className={POPUP}>
                {Object.values(sortOptions).map((option) => (
                  <Option
                    key={option.id}
                    label={option.name}
                    active={sortBy === option.id}
                    mark={sortOrder === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
                    onClick={choose(() =>
                      sortBy === option.id ? toggleSortOrder() : setSortBy(option.id),
                    )}
                  />
                ))}
                {setGroupByDate && (
                  <>
                    <MenuSeparator />
                    <Option
                      icon={<Rows3 size={13} />}
                      label={t('operationBar.groupByDate')}
                      active={Boolean(groupByDate)}
                      onClick={choose(() => setGroupByDate(!groupByDate))}
                    />
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </TopBarSlot>

      <TopBarSlot name="menu">
        <MenuItem
          icon={<FolderPlus size={14} />}
          label={t('operationBar.newFolder')}
          onSelect={handleCreateFolder}
        />
        {onCreateFile && (
          <MenuItem
            icon={<FilePlus size={14} />}
            label={t('operationBar.newFile')}
            onSelect={onCreateFile}
          />
        )}
        <MenuSeparator />
        {onCompress && (
          <MenuItem
            icon={<Package size={14} />}
            label={t('operationBar.compress')}
            onSelect={onCompress}
          />
        )}
        {onExtract && (
          <MenuItem
            icon={<PackageOpen size={14} />}
            label={t('operationBar.extract')}
            onSelect={onExtract}
          />
        )}
        {onCopyPath && (
          <MenuItem
            icon={<Link size={14} />}
            label={t('operationBar.copyPath')}
            onSelect={onCopyPath}
          />
        )}
        {advanced && (
          <MenuItem
            icon={<Terminal size={14} />}
            label={t('operationBar.openInTerminal')}
            onSelect={() => {
              setBottomPanelCollapsed(false);
              setBottomPanelTab('terminal');
            }}
          />
        )}
        {onToggleSizeBadges && (
          <MenuItem
            icon={<BarChart3 size={14} />}
            label={t('operationBar.sizeMap')}
            checked={Boolean(showSizeBadges)}
            onSelect={onToggleSizeBadges}
          />
        )}
        {onProperties && (
          <MenuItem
            icon={<Info size={14} />}
            label={t('operationBar.properties')}
            onSelect={onProperties}
          />
        )}
        <MenuSeparator />
      </TopBarSlot>
    </>
  );
};

export default OperationBar;
