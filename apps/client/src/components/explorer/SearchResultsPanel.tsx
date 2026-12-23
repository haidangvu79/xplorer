import React, { useState, useRef, useCallback, useEffect, useMemo, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useVirtualizer, type Range } from '@tanstack/react-virtual';
import { useLiveSearch, type LiveSearchResult } from '@/hooks/use-live-search';
import {
  flattenGroupedResults,
  isImeComposing,
  pinIndexInRange,
  useSearchKeyboard,
  type SearchFlatItem,
} from '@/hooks/use-search-keyboard';
import { toLiveResult, useContentSearch } from '@/hooks/use-content-search';
import { toast } from '@/hooks/use-toast';
import { useAdvancedFeatures } from '@/hooks/use-advanced-features';
import {
  DEFAULT_METADATA_FILTERS,
  isAbsolutePath,
  type SearchMetadataFilters,
  type SearchScope,
} from '@/lib/search-filters';
import { TauriAPI, type FileEntry, type SearchResult } from '@/lib/tauri-api';
import { useAiSearch } from '@/hooks/use-search-results';
import { ResultRow, AIResultRow, GroupHeader, Spinner } from './search-results/SearchResultItem';
import { SearchModeToggle, SearchInput, type SearchMode } from './search-results/SearchInputBar';
import { SearchFilterBar } from './search-results/SearchFilterBar';
import {
  AutoContentSearch,
  EmptyState,
  FiltersUnavailableState,
  NoResultsState,
  SearchStatusBar,
} from './search-results/SearchStates';
import { ContentSearchResults } from './search-results/ContentSearchResults';
import {
  CONTENT_ROW_HEIGHT,
  ContentHeader,
  ContentResultRow,
} from './search-results/ContentResultRow';

// ── Types ────────────────────────────────────────────────────────────────────

export type { SearchMode };

interface SearchResultsPanelProps {
  basePath: string;
  navigateToPath: (path: string) => void;
  onFileSelect: (file: FileEntry) => void;
  onFileOpen?: (file: FileEntry) => void;
  width?: number;
  /** Shows the search mode and filters before anything is typed. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Shown under the search box while there is nothing to search for. */
  children?: React.ReactNode;
}

export interface SearchResultsPanelHandle {
  focus: () => void;
}

const NOOP = () => {};
const NOOP_SET_FILTERS = (_next: SearchMetadataFilters) => {};
const NOOP_SET_SCOPE = (_next: SearchScope) => {};

const getErrorMessage = (err: unknown): string => {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return '';
};

const rowKey = (row: SearchFlatItem | undefined, index: number): string => {
  if (!row) return String(index);
  if (row.type === 'group-header') return `folder:${row.parentDir}`;
  if (row.type !== 'result') return row.type;
  // A file can be found by its name and by its text
  return `${row.content ? 'text' : 'name'}:${row.item.file.path}`;
};

// ── Main component ───────────────────────────────────────────────────────────

const SearchResultsPanel = React.forwardRef<SearchResultsPanelHandle, SearchResultsPanelProps>(
  (
    {
      basePath,
      navigateToPath,
      onFileSelect,
      onFileOpen,
      width,
      open = true,
      onOpenChange,
      children,
    },
    ref,
  ) => {
    const { t } = useTranslation();
    // AI search is an advanced feature: without it, search stays local
    const advanced = useAdvancedFeatures();
    const [chosenSearchMode, setSearchMode] = useState<SearchMode>('local');
    const searchMode: SearchMode = advanced ? chosenSearchMode : 'local';

    // ── Local search ────────────────────────────────────────────────────────
    const {
      query: localQuery,
      setQuery: setLocalQuery,
      groupedResults,
      isSearching: isLocalSearching,
      resultCount: localResultCount,
      totalResultCount: localTotalResultCount,
      folderCount,
      activeFilter,
      setActiveFilter,
      filters = DEFAULT_METADATA_FILTERS,
      setFilters = NOOP_SET_FILTERS,
      scope = 'folder',
      setScope = NOOP_SET_SCOPE,
      canToggleScope = isAbsolutePath(basePath),
      hasActiveFilters = activeFilter !== 'all',
      hasMetadataFilters: hasMetaFilters = false,
      activeMetadataFilterCount = 0,
      filtersUnavailable = false,
      hasMore,
      showMore,
      clearSearch: clearLocalSearch,
      contentResults = [],
      isContentSearching = false,
      contentSearchTriggered = false,
      triggerContentSearch = NOOP,
    } = useLiveSearch(basePath);

    // ── Search inside documents ─────────────────────────────────────────────
    const documents = useContentSearch({
      query: localQuery,
      basePath,
      activeFilter,
      filters,
      scope,
      active: searchMode === 'local',
    });

    // ── AI search ───────────────────────────────────────────────────────────
    const {
      aiQuery,
      setAiQuery,
      aiResults,
      isAiSearching,
      aiParsedInfo,
      matchedItems,
      provider: aiProvider,
      searchTermsUsed,
      handleAiResultSelect,
      clearAiSearch,
    } = useAiSearch(basePath);

    const inputRef = useRef<HTMLInputElement>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const scrollToIndexRef = useRef<((index: number) => void) | null>(null);

    const rawId = useId();
    const panelId = useMemo(() => rawId.replace(/[^a-zA-Z0-9_-]/g, ''), [rawId]);
    const listboxId = `search-results-listbox-${panelId}`;
    const getOptionId = useCallback(
      (index: number) => `search-result-option-${panelId}-${index}`,
      [panelId],
    );

    // Expose focus method via ref
    React.useImperativeHandle(ref, () => ({
      focus: () => {
        inputRef.current?.focus();
      },
    }));

    // Unified query getter/setter based on mode
    const query = searchMode === 'local' ? localQuery : aiQuery;
    const setQuery = searchMode === 'local' ? setLocalQuery : setAiQuery;
    const isSearching = searchMode === 'local' ? isLocalSearching : isAiSearching;

    // Build a flat list of renderable items for virtualization (local mode):
    // files found by name, then those found by their text
    const nameItems = useMemo(() => flattenGroupedResults(groupedResults), [groupedResults]);
    const flatItems = useMemo((): SearchFlatItem[] => {
      const items: SearchFlatItem[] = [...nameItems];
      if (hasMore) items.push({ type: 'show-more' });
      if (documents.results.length > 0) {
        items.push({ type: 'content-header' });
        for (const content of documents.results) {
          items.push({ type: 'result', item: toLiveResult(content), content });
        }
      }
      return items;
    }, [nameItems, hasMore, documents.results]);

    // Focus the input when the panel opens
    useEffect(() => {
      if (!open) return;
      const timer = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }, [open]);

    const showOfflineToast = useCallback(() => {
      toast({
        title: t('search.results.offlineToastTitle'),
        description: t('search.results.offlineToastDescription'),
      });
    }, [t]);

    // Handle navigating to a file's parent and selecting it (local mode)
    const handleNavigateToResult = useCallback(
      (parentDir: string, file: FileEntry) => {
        navigateToPath(parentDir);
        onFileSelect(file);
      },
      [navigateToPath, onFileSelect],
    );

    const handleDoubleClickResult = useCallback(
      (file: FileEntry) => {
        if (onFileOpen) onFileOpen(file);
      },
      [onFileOpen],
    );

    const handleNavigateItem = useCallback(
      (item: LiveSearchResult) => {
        if (item.offline) {
          showOfflineToast();
          return;
        }
        handleNavigateToResult(item.parentDir, item.file);
      },
      [handleNavigateToResult, showOfflineToast],
    );

    const handleOpenItem = useCallback(
      (item: LiveSearchResult) => {
        if (item.offline) {
          showOfflineToast();
          return;
        }
        handleDoubleClickResult(item.file);
      },
      [handleDoubleClickResult, showOfflineToast],
    );

    // Handle Shift+Cmd/Ctrl+Enter to reveal item in OS file manager
    const handleRevealItem = useCallback(
      (item: LiveSearchResult) => {
        if (item.offline) {
          showOfflineToast();
          return;
        }
        TauriAPI.showInFolder(item.file.path).catch((err: unknown) => {
          const error = getErrorMessage(err);
          toast({
            variant: 'destructive',
            title: t('search.results.revealFailedTitle'),
            description: error
              ? t('search.results.revealFailedDescription', { error })
              : t('search.results.revealFailedFallback'),
          });
        });
      },
      [showOfflineToast, t],
    );

    const scrollToIndex = useCallback((index: number) => {
      scrollToIndexRef.current?.(index);
    }, []);

    const keyboardResetKey = `${searchMode}\0${basePath}\0${localQuery}\0${activeFilter}\0${filters.extensions}\0${filters.sizePreset}\0${filters.datePreset}\0${scope}`;

    const {
      activeIndex,
      setActiveIndex,
      clearActiveIndex,
      handleKeyDown: handleLocalKeyDown,
    } = useSearchKeyboard({
      flatItems,
      resetKey: keyboardResetKey,
      scrollToIndex,
      onNavigate: handleNavigateItem,
      onOpen: handleOpenItem,
      onReveal: handleRevealItem,
    });

    const rangeExtractor = useCallback(
      (range: Range) => pinIndexInRange(range, activeIndex),
      [activeIndex],
    );

    // Virtualizer (local mode only)
    const virtualizer = useVirtualizer({
      count: searchMode === 'local' ? flatItems.length : 0,
      getScrollElement: () => scrollContainerRef.current,
      // A new function whenever the rows change: their heights are looked up again
      getItemKey: useCallback((index: number) => rowKey(flatItems[index], index), [flatItems]),
      estimateSize: (index: number) => {
        const row = flatItems[index];
        if (row?.type === 'show-more') return 32;
        if (row?.type === 'group-header') return 28;
        if (row?.type === 'content-header') return 30;
        return row?.type === 'result' && row.content ? CONTENT_ROW_HEIGHT : 26;
      },
      overscan: 10,
      rangeExtractor,
    });

    useEffect(() => {
      scrollToIndexRef.current = (index: number) => {
        virtualizer.scrollToIndex?.(index, { align: 'auto' });
      };
    }, [virtualizer]);

    // Handle AI result selection
    const onAiResultSelect = useCallback(
      (result: SearchResult) => {
        handleAiResultSelect(result, navigateToPath, onFileSelect);
      },
      [handleAiResultSelect, navigateToPath, onFileSelect],
    );

    // Handle selecting a file from content (grep) results
    const handleContentFileSelect = useCallback(
      (filePath: string) => {
        const sep = filePath.includes('/') ? '/' : '\\';
        const parts = filePath.split(sep);
        const name = parts.pop() || '';
        const parentDir = parts.join(sep);
        const ext = name.split('.').pop()?.toLowerCase() || '';
        const entry: FileEntry = {
          name,
          path: filePath,
          is_dir: false,
          size: 0,
          modified: 0,
          file_type: ext,
          is_readonly: false,
        };
        navigateToPath(parentDir);
        onFileSelect(entry);
      },
      [navigateToPath, onFileSelect],
    );

    // Clear search for current mode
    const clearSearch = useCallback(() => {
      clearActiveIndex();
      if (searchMode === 'local') {
        clearLocalSearch();
      } else {
        clearAiSearch();
      }
    }, [searchMode, clearLocalSearch, clearAiSearch, clearActiveIndex]);

    const noQuery =
      searchMode === 'local' ? !localQuery.trim() && !hasActiveFilters : !aiQuery.trim();
    const isIdle = noQuery && !open;

    // Panel-wide Escape handler (also catches Escape bubbling from filter inputs)
    const handlePanelKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (isImeComposing(e)) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          clearSearch();
          // A second Escape leaves search
          if (noQuery) {
            onOpenChange?.(false);
            inputRef.current?.blur();
          }
        }
      },
      [clearSearch, noQuery, onOpenChange],
    );

    // Keyboard navigation inside the main search input
    const handleInputKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (searchMode === 'local') {
          handleLocalKeyDown(e);
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (aiResults.length > 0) {
            onAiResultSelect(aiResults[0]);
          }
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          const firstResultEl = scrollContainerRef.current?.querySelector(
            '[role="option"]',
          ) as HTMLElement | null;
          if (firstResultEl) {
            firstResultEl.focus();
          }
        }
      },
      [searchMode, handleLocalKeyDown, aiResults, onAiResultSelect],
    );

    const resultCount = searchMode === 'local' ? localResultCount : aiResults.length;
    const foundInDocuments = searchMode === 'local' ? documents.results.length : 0;
    const noResults =
      !noQuery &&
      !isSearching &&
      resultCount === 0 &&
      foundInDocuments === 0 &&
      !(searchMode === 'local' && documents.isSearching);

    const showLocalList =
      searchMode === 'local' && !noQuery && !filtersUnavailable && flatItems.length > 0;
    const virtualItems = showLocalList ? virtualizer.getVirtualItems() : [];
    const firstDocument = flatItems.findIndex((row) => row.type === 'content-header');
    const activeDescendantId =
      showLocalList && activeIndex !== null && virtualItems.some((row) => row.index === activeIndex)
        ? getOptionId(activeIndex)
        : undefined;

    // AutoContentSearch runs only with text, no metadata filters, an absolute
    // folder basePath, and "this folder" scope. It reads every file of the folder,
    // so documents that are indexed are asked first.
    const canAutoContentSearch =
      searchMode === 'local' &&
      Boolean(localQuery.trim()) &&
      !hasMetaFilters &&
      canToggleScope &&
      scope === 'folder' &&
      !filtersUnavailable &&
      !documents.isSearching &&
      foundInDocuments === 0;

    const renderAiStatus = (): React.ReactNode => {
      if (isAiSearching) {
        return (
          <>
            <Spinner />
            <span>{t('search.aiThinking')}</span>
          </>
        );
      }
      if (noResults) {
        return <span>No results for &apos;{query}&apos;</span>;
      }
      if (aiResults.length === 0) {
        return null;
      }
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <span>
            {aiResults.length} result{aiResults.length !== 1 ? 's' : ''}
            {aiProvider && aiProvider !== 'fallback' && aiProvider !== 'cancelled' && (
              <span
                style={{
                  marginLeft: '6px',
                  fontSize: '10px',
                  opacity: 0.6,
                  padding: '1px 5px',
                  borderRadius: '3px',
                  background: 'rgba(var(--xp-blue-rgb, 99, 102, 241), 0.1)',
                }}
              >
                {t('search.aiProvider', { provider: aiProvider })}
              </span>
            )}
            {aiProvider === 'fallback' && (
              <span style={{ marginLeft: '6px', fontSize: '10px', opacity: 0.5 }}>
                {t('search.aiNoProvider')}
              </span>
            )}
          </span>
          {aiParsedInfo && <span style={{ fontSize: '11px', opacity: 0.7 }}>{aiParsedInfo}</span>}
          {searchTermsUsed.length > 0 && (
            <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap' }}>
              {searchTermsUsed.map((term) => (
                <span
                  key={term}
                  style={{
                    fontSize: '10px',
                    padding: '1px 5px',
                    borderRadius: '3px',
                    background: 'rgba(var(--xp-blue-rgb, 99, 102, 241), 0.1)',
                    color: 'var(--xp-text-muted)',
                  }}
                >
                  {term}
                </span>
              ))}
            </div>
          )}
        </div>
      );
    };

    const renderLocalStatus = (): React.ReactNode => {
      if (isLocalSearching) {
        return (
          <>
            <Spinner />
            <span>Searching...</span>
          </>
        );
      }
      if (filtersUnavailable) {
        return <span>{t('search.filters.unavailableTitle')}</span>;
      }
      if (isContentSearching || (noResults && canAutoContentSearch && !contentSearchTriggered)) {
        return (
          <>
            <Spinner />
            <span>Searching file contents...</span>
          </>
        );
      }
      if (contentSearchTriggered && contentResults.length > 0) {
        return (
          <span>
            Found {contentResults.length} content match{contentResults.length !== 1 ? 'es' : ''}
          </span>
        );
      }
      const inDocuments = foundInDocuments > 0 && (
        <button
          type="button"
          className="ml-auto text-xp-text underline"
          onClick={() => virtualizer.scrollToIndex(firstDocument, { align: 'start' })}
        >
          {t('search.content.found', { count: foundInDocuments })}
        </button>
      );
      if (localResultCount > 0) {
        return (
          <>
            <span>
              Found {localResultCount} file{localResultCount !== 1 ? 's' : ''} in {folderCount}{' '}
              folder
              {folderCount !== 1 ? 's' : ''}
              {localTotalResultCount > localResultCount && <> ({localTotalResultCount} total)</>}
            </span>
            {inDocuments}
          </>
        );
      }
      if (inDocuments) return inDocuments;
      if (documents.isSearching) {
        return (
          <>
            <Spinner />
            <span>{t('search.content.searching')}</span>
          </>
        );
      }
      if (!localQuery.trim()) {
        return <span>{t('search.filters.noMatchingFiles')}</span>;
      }
      if (contentSearchTriggered) {
        return <span>No results for &apos;{localQuery}&apos;</span>;
      }
      return <span>No files matching &apos;{localQuery}&apos;</span>;
    };

    const renderLoading = (label: string): React.ReactNode => (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '32px 16px',
          gap: '8px',
          color: 'var(--xp-text-muted)',
        }}
      >
        <Spinner />
        <span style={{ fontSize: '12px' }}>{label}</span>
      </div>
    );

    const renderResultsBody = (): React.ReactNode => {
      if (noQuery) {
        return <EmptyState searchMode={searchMode} />;
      }

      if (searchMode === 'ai') {
        if (isAiSearching && aiResults.length === 0) {
          return renderLoading(t('search.aiThinking'));
        }
        if (aiResults.length === 0) {
          return (
            <NoResultsState
              query={aiQuery}
              searchMode="ai"
              onSwitchToAi={() => {
                setSearchMode('ai');
                setAiQuery(localQuery);
              }}
            />
          );
        }
        return (
          <div>
            {matchedItems.length > 0 && (
              <div
                style={{
                  padding: '4px 8px',
                  fontSize: '10px',
                  fontWeight: 600,
                  color: 'var(--xp-text-muted)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                }}
              >
                {t('search.aiMatchedItems')}
              </div>
            )}
            {aiResults.map((result) => (
              <div
                key={result.path}
                style={
                  matchedItems.includes(result.filename)
                    ? {
                        borderLeft: '2px solid var(--xp-blue)',
                        background: 'rgba(var(--xp-blue-rgb, 99, 102, 241), 0.05)',
                      }
                    : undefined
                }
              >
                <AIResultRow result={result} query={aiQuery} onSelect={onAiResultSelect} />
              </div>
            ))}
          </div>
        );
      }

      // Local mode
      if (isLocalSearching && localResultCount === 0) {
        return renderLoading('Searching...');
      }

      if (filtersUnavailable) {
        return <FiltersUnavailableState />;
      }

      if (flatItems.length > 0) {
        return (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualItems.map((virtualRow) => {
              const index = virtualRow.index;
              const rowStyle: React.CSSProperties = {
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
              };

              const flatItem = flatItems[index];
              if (!flatItem) return null;

              if (flatItem.type === 'show-more') {
                return (
                  <div
                    key="show-more"
                    style={{
                      ...rowStyle,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <button
                      type="button"
                      onClick={showMore}
                      style={{
                        background: 'none',
                        border: '1px solid var(--xp-border)',
                        borderRadius: '4px',
                        padding: '4px 12px',
                        fontSize: '11px',
                        color: 'var(--xp-accent-text)',
                        cursor: 'pointer',
                        transition: 'background 0.15s',
                      }}
                      className="hover:bg-xp-surface-light"
                    >
                      Show more... ({localTotalResultCount - localResultCount} remaining)
                    </button>
                  </div>
                );
              }

              if (flatItem.type === 'group-header') {
                return (
                  <div key={`header-${flatItem.parentDir}`} style={rowStyle}>
                    <GroupHeader parentDir={flatItem.parentDir} basePath={basePath} />
                  </div>
                );
              }

              if (flatItem.type === 'content-header') {
                return (
                  <div key="content-header" style={rowStyle}>
                    <ContentHeader count={foundInDocuments} more={documents.more} />
                  </div>
                );
              }

              if (flatItem.content) {
                return (
                  <div key={rowKey(flatItem, index)} style={rowStyle}>
                    <ContentResultRow
                      item={flatItem.item}
                      result={flatItem.content}
                      query={localQuery}
                      id={getOptionId(index)}
                      isActive={activeIndex === index}
                      onActivate={() => setActiveIndex(index)}
                      onNavigate={handleNavigateItem}
                      onOpen={handleOpenItem}
                    />
                  </div>
                );
              }

              return (
                <div key={rowKey(flatItem, index)} style={rowStyle}>
                  <ResultRow
                    item={flatItem.item}
                    query={localQuery}
                    id={getOptionId(index)}
                    isActive={activeIndex === index}
                    onActivate={() => setActiveIndex(index)}
                    onNavigate={handleNavigateToResult}
                    onDoubleClick={handleDoubleClickResult}
                  />
                </div>
              );
            })}
          </div>
        );
      }

      // Nothing found by name: look into the files, or say so once
      if (documents.isSearching) {
        return renderLoading(t('search.content.searching'));
      }

      if (isContentSearching) {
        return renderLoading('Searching file contents...');
      }

      if (contentSearchTriggered && contentResults.length > 0) {
        return (
          <ContentSearchResults
            results={contentResults}
            query={localQuery}
            onFileSelect={handleContentFileSelect}
          />
        );
      }

      if (canAutoContentSearch && !contentSearchTriggered) {
        return <AutoContentSearch key={localQuery} trigger={triggerContentSearch} />;
      }

      return (
        <NoResultsState
          query={localQuery}
          searchMode="local"
          hint={documents.available ? undefined : t('search.content.offHint')}
          onSwitchToAi={
            advanced
              ? () => {
                  setSearchMode('ai');
                  setAiQuery(localQuery);
                }
              : undefined
          }
        />
      );
    };

    return (
      <div
        onKeyDown={handlePanelKeyDown}
        style={{
          display: 'flex',
          flexDirection: 'column',
          height: '100%',
          width: width ?? '100%',
          overflow: 'hidden',
        }}
      >
        {/* Search input */}
        <SearchInput
          searchMode={searchMode}
          query={query}
          setQuery={setQuery}
          isSearching={isSearching}
          onKeyDown={handleInputKeyDown}
          onClear={clearSearch}
          inputRef={inputRef}
          listboxId={listboxId}
          isExpanded={showLocalList}
          activeDescendantId={activeDescendantId}
          optionsOpen={!isIdle}
          onToggleOptions={onOpenChange && noQuery ? () => onOpenChange(!open) : undefined}
        />

        {isIdle ? (
          children
        ) : (
          <>
            {/* Search mode toggle */}
            {advanced && <SearchModeToggle searchMode={searchMode} setSearchMode={setSearchMode} />}

            {/* Type chips, scope switch & collapsible metadata filters (local mode only) */}
            {searchMode === 'local' && (
              <SearchFilterBar
                activeFilter={activeFilter}
                setActiveFilter={setActiveFilter}
                filters={filters}
                onFiltersChange={setFilters}
                activeMetadataFilterCount={activeMetadataFilterCount}
                scope={scope}
                setScope={setScope}
                showScope={canToggleScope}
                onClear={clearLocalSearch}
                hasActiveFilters={hasActiveFilters}
              />
            )}

            {/* AI search info */}
            {searchMode === 'ai' && !noQuery && (
              <SearchStatusBar isSearching={isAiSearching} noResults={noResults} query={query}>
                {renderAiStatus()}
              </SearchStatusBar>
            )}

            {/* Result count / status (local mode) */}
            {searchMode === 'local' && !noQuery && (
              <SearchStatusBar
                isSearching={isLocalSearching || isContentSearching || documents.isSearching}
                noResults={noResults && !contentSearchTriggered && !filtersUnavailable}
                query={query}
              >
                {renderLocalStatus()}
              </SearchStatusBar>
            )}

            {/* Results list */}
            <div
              ref={scrollContainerRef}
              id={listboxId}
              style={{
                flex: 1,
                overflow: 'auto',
                minHeight: 0,
              }}
              role="listbox"
              aria-label="Search results"
            >
              {renderResultsBody()}
            </div>
          </>
        )}
      </div>
    );
  },
);
SearchResultsPanel.displayName = 'SearchResultsPanel';

export default React.memo(SearchResultsPanel);
