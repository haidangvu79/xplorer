import React, {
  useState,
  useRef,
  useMemo,
  useImperativeHandle,
  forwardRef,
  useSyncExternalStore,
} from 'react';
import { FileEntry } from '@/lib/tauri-api';
import SearchResultsPanel, {
  type SearchResultsPanelHandle,
} from '@/components/explorer/SearchResultsPanel';
import { extensionHost } from '@/lib/extension-host';
import { type FileCollection } from '@/lib/collections';
import { useSidebarResize } from '@/hooks/use-sidebar-resize';
import { useSidebarOptionalSections } from '@/hooks/use-sidebar-optional-sections';
import { useAdvancedFeatures } from '@/hooks/use-advanced-features';
import SidebarTabBar from '@/components/explorer/sidebar/SidebarTabBar';
import SidebarQuickAccess from '@/components/explorer/sidebar/SidebarQuickAccess';
import SidebarRecent from '@/components/explorer/sidebar/SidebarRecent';
import SidebarCollections from '@/components/explorer/sidebar/SidebarCollections';
import SidebarDrives from '@/components/explorer/sidebar/SidebarDrives';
import SidebarFileTree from '@/components/explorer/sidebar/SidebarFileTree';

const EXPLORER_TAB = '__explorer__';

export interface LeftSidebarHandle {
  focusSearch: () => void;
}

interface LeftSidebarProps {
  currentPath: string;
  navigateToPath: (path: string) => void;
  handleFileClick: (file: FileEntry) => void;
  /** Select a file in the folder that is open or about to open */
  selectWhenListed: (path: string) => void;
  handleFileRightClick?: (file: FileEntry, event: React.MouseEvent) => void;
  handleFileOpen?: (file: FileEntry) => void;
  getFileIcon: (file: FileEntry) => React.ReactNode;
  width?: number;
  searchPanelOpen?: boolean;
  onToggleSearchPanel?: () => void;
  onCreateCollection?: () => void;
  onEditCollection?: (collection: FileCollection) => void;
  // Active collection filter (collection applied as filter on current directory)
  activeCollectionFilter?: FileCollection | null;
  onToggleCollectionFilter?: (collection: FileCollection) => void;
  'data-tour'?: string;
}

const LeftSidebar = forwardRef<LeftSidebarHandle, LeftSidebarProps>(function LeftSidebar(
  {
    currentPath,
    navigateToPath,
    handleFileClick,
    selectWhenListed,
    handleFileRightClick,
    handleFileOpen,
    getFileIcon,
    width,
    searchPanelOpen = false,
    onToggleSearchPanel,
    onCreateCollection,
    onEditCollection,
    activeCollectionFilter,
    onToggleCollectionFilter,
    'data-tour': dataTour,
  },
  ref,
) {
  const searchPanelRef = useRef<SearchResultsPanelHandle>(null);

  // ─── Extension sidebar tabs ────────────────────────────────────────────
  const [activeExtensionTab, setActiveExtensionTab] = useState<string | null>(null);

  useImperativeHandle(ref, () => ({
    focusSearch: () => {
      setActiveExtensionTab(null);
      // After the render that brings the search box back from an extension tab
      setTimeout(() => searchPanelRef.current?.focus(), 0);
    },
  }));

  const extRefreshKey = useSyncExternalStore(
    extensionHost.subscribe,
    extensionHost.getSnapshotVersion,
  );

  // Extension tabs are an advanced feature
  const advanced = useAdvancedFeatures();
  const extensionSidebarTabs = useMemo(() => {
    if (!advanced) return [];
    try {
      return extensionHost.getSidebarTabs();
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [advanced, extRefreshKey]);

  // ─── Section collapsed state + resize ─────────────────────────────────
  const { sectionCollapsed, sectionHeights, toggleSection, onResizeStart } = useSidebarResize();
  const optionalSections = useSidebarOptionalSections();

  const renderExtensionTab = (tabId: string): React.ReactNode => {
    const renderer = extensionHost.getSidebarTabRenderer(tabId);
    if (renderer) return renderer({ currentPath, isActive: true });
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-xs text-xp-text-muted">
        Extension tab not available
      </div>
    );
  };

  return (
    <nav
      data-tour={dataTour}
      role="navigation"
      aria-label="File explorer sidebar"
      className="flex flex-shrink-0 flex-col border-r border-xp-border bg-xp-surface"
      style={{ width: width ?? 256, minHeight: 0, overflow: 'hidden' }}
    >
      {/* Only needed when an extension adds a tab */}
      {extensionSidebarTabs.length > 0 && (
        <SidebarTabBar
          activeTabId={activeExtensionTab ?? EXPLORER_TAB}
          onTabClick={(id) => setActiveExtensionTab(id === EXPLORER_TAB ? null : id)}
          extensionTabs={extensionSidebarTabs}
        />
      )}

      {activeExtensionTab && advanced ? (
        renderExtensionTab(activeExtensionTab)
      ) : (
        <SearchResultsPanel
          ref={searchPanelRef}
          basePath={currentPath}
          navigateToPath={navigateToPath}
          onFileSelect={(file) => selectWhenListed(file.path)}
          onFileOpen={handleFileOpen}
          open={searchPanelOpen}
          onOpenChange={(open) => {
            if (open !== searchPanelOpen) onToggleSearchPanel?.();
          }}
        >
          <SidebarQuickAccess
            currentPath={currentPath}
            navigateToPath={navigateToPath}
            handleFileRightClick={handleFileRightClick}
            collapsed={sectionCollapsed.quickAccess}
            onToggleCollapsed={() => toggleSection('quickAccess')}
            sectionHeight={sectionHeights.quickAccess}
            onResizeStart={onResizeStart}
          />

          {optionalSections.recent && (
            <SidebarRecent
              navigateToPath={navigateToPath}
              collapsed={sectionCollapsed.recent}
              onToggleCollapsed={() => toggleSection('recent')}
              sectionHeight={sectionHeights.recent}
              onResizeStart={onResizeStart}
            />
          )}

          {optionalSections.collections && (
            <SidebarCollections
              currentPath={currentPath}
              navigateToPath={navigateToPath}
              activeCollectionFilter={activeCollectionFilter}
              onToggleCollectionFilter={onToggleCollectionFilter}
              onCreateCollection={onCreateCollection}
              onEditCollection={onEditCollection}
              collapsed={sectionCollapsed.collections}
              onToggleCollapsed={() => toggleSection('collections')}
              sectionHeight={sectionHeights.collections}
              onResizeStart={onResizeStart}
            />
          )}

          <SidebarDrives
            navigateToPath={navigateToPath}
            collapsed={sectionCollapsed.drives}
            onToggleCollapsed={() => toggleSection('drives')}
            sectionHeight={sectionHeights.drives}
            onResizeStart={onResizeStart}
          />

          {optionalSections.fileTree && (
            <SidebarFileTree
              currentPath={currentPath}
              navigateToPath={navigateToPath}
              handleFileClick={handleFileClick}
              handleFileRightClick={handleFileRightClick}
              getFileIcon={getFileIcon}
              collapsed={sectionCollapsed.fileTree}
              onToggleCollapsed={() => toggleSection('fileTree')}
            />
          )}
        </SearchResultsPanel>
      )}
    </nav>
  );
});

export default LeftSidebar;
