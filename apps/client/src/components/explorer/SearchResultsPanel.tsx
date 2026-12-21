import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useLiveSearch, type LiveSearchResult } from '@/hooks/use-live-search';
import {
  DEFAULT_METADATA_FILTERS,
  isAbsolutePath,
  type SearchMetadataFilters,
  type SearchScope,
} from '@/lib/search-filters';
import type { FileEntry, SearchResult } from '@/lib/tauri-api';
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

// ── Types ────────────────────────────────────────────────────────────────────

export type { SearchMode };

interface SearchResultsPanelProps {
  basePath: string;
  navigateToPath: (path: string) => void;
  onFileSelect: (file: FileEntry) => void;
  onFileOpen?: (file: FileEntry) => void;
  width?: number;
}

export interface SearchResultsPanelHandle {
  focus: () => void;
}

const NOOP = () => {};
const NOOP_SET_FILTERS = (_next: SearchMetadataFilters) => {};
const NOOP_SET_SCOPE = (_next: SearchScope) => {};

// ── Main component ───────────────────────────────────────────────────────────

const SearchResultsPanel = React.forwardRef<SearchResultsPanelHandle, SearchResultsPanelProps>(
  ({ basePath, navigateToPath, onFileSelect, onFileOpen, width }, ref) => {
    const { t } = useTranslation();
    const [searchMode, setSearchMode] = useState<SearchMode>('local');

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
    type FlatItem =
      | { type: 'group-header'; parentDir: string }
      | { type: 'result'; item: LiveSearchResult };

    const flatItems: FlatItem[] = useMemo(() => {
      const items: FlatItem[] = [];
      for (const group of groupedResults) {
        items.push({ type: 'group-header', parentDir: group.parentDir });
        for (const item of group.items) {
          items.push({ type: 'result', item });
        }
      }
      return items;
    }, [groupedResults]);

    // Virtualizer (local mode only)
    const virtualizer = useVirtualizer({
      count: searchMode === 'local' ? flatItems.length + (hasMore ? 1 : 0) : 0,
      getScrollElement: () => scrollContainerRef.current,
      estimateSize: (index: number) => {
        if (index >= flatItems.length) return 32;
        const item = flatItems[index];
        return item.type === 'group-header' ? 28 : 26;
      },
      overscan: 10,
    });

    // Focus input on mount
    useEffect(() => {
      const timer = setTimeout(() => inputRef.current?.focus(), 50);
      return () => clearTimeout(timer);
    }, []);

    // Handle navigating to a file's parent and selecting it (local mode)
    const handleNavigateToResult = useCallback(
      (parentDir: string, file: FileEntry) => {
        navigateToPath(parentDir);
        onFileSelect(file);
      },
      [navigateToPath, onFileSelect],
    );

    // Handle double-click to open file
    const handleDoubleClickResult = useCallback(
      (file: FileEntry) => {
        if (onFileOpen) {
          onFileOpen(file);
        }
      },
      [onFileOpen],
    );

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
      if (searchMode === 'local') {
        clearLocalSearch();
      } else {
        clearAiSearch();
      }
    }, [searchMode, clearLocalSearch, clearAiSearch]);

    // Panel-wide Escape handler (also catches Escape bubbling from filter inputs)
    const handlePanelKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          clearSearch();
        }
      },
      [clearSearch],
    );

    // Keyboard navigation inside the main search input
    const handleInputKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (searchMode === 'local') {
            for (const flatItem of flatItems) {
              if (flatItem.type === 'result') {
                handleNavigateToResult(flatItem.item.parentDir, flatItem.item.file);
                break;
              }
            }
          } else if (aiResults.length > 0) {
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
      [searchMode, flatItems, aiResults, handleNavigateToResult, onAiResultSelect],
    );

    const noQuery =
      searchMode === 'local' ? !localQuery.trim() && !hasActiveFilters : !aiQuery.trim();
    const resultCount = searchMode === 'local' ? localResultCount : aiResults.length;
    const noResults = !noQuery && !isSearching && resultCount === 0;

    // AutoContentSearch runs only with text, no metadata filters, an absolute
    // folder basePath, and "this folder" scope.
    const canAutoContentSearch =
      searchMode === 'local' &&
      Boolean(localQuery.trim()) &&
      !hasMetaFilters &&
      canToggleScope &&
      scope === 'folder' &&
      !filtersUnavailable;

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
      if (localResultCount > 0) {
        return (
          <span>
            Found {localResultCount} file{localResultCount !== 1 ? 's' : ''} in {folderCount} folder
            {folderCount !== 1 ? 's' : ''}
            {localTotalResultCount > localResultCount && <> ({localTotalResultCount} total)</>}
          </span>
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

    const renderResultsBody = (): React.ReactNode => {
      if (noQuery) {
        return <EmptyState searchMode={searchMode} />;
      }

      if (searchMode === 'ai') {
        if (isAiSearching && aiResults.length === 0) {
          return (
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
              <span style={{ fontSize: '12px' }}>{t('search.aiThinking')}</span>
            </div>
          );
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
        return (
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
            <span style={{ fontSize: '12px' }}>Searching...</span>
          </div>
        );
      }

      if (filtersUnavailable) {
        return <FiltersUnavailableState />;
      }

      if (localResultCount > 0) {
        return (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualizer.getVirtualItems().map((virtualRow) => {
              const index = virtualRow.index;

              if (index >= flatItems.length) {
                return (
                  <div
                    key="show-more"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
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
                        color: 'var(--xp-blue)',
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

              const flatItem = flatItems[index];

              if (flatItem.type === 'group-header') {
                return (
                  <div
                    key={`header-${flatItem.parentDir}`}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    <GroupHeader parentDir={flatItem.parentDir} basePath={basePath} />
                  </div>
                );
              }

              return (
                <div
                  key={flatItem.item.file.path}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${virtualRow.size}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <ResultRow
                    item={flatItem.item}
                    query={localQuery}
                    onNavigate={handleNavigateToResult}
                    onDoubleClick={handleDoubleClickResult}
                  />
                </div>
              );
            })}
          </div>
        );
      }

      // No filename matches: content search or single no-results state
      if (isContentSearching) {
        return (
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
            <span style={{ fontSize: '12px' }}>Searching file contents...</span>
          </div>
        );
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
        return <AutoContentSearch trigger={triggerContentSearch} />;
      }

      return (
        <NoResultsState
          query={localQuery}
          searchMode="local"
          onSwitchToAi={() => {
            setSearchMode('ai');
            setAiQuery(localQuery);
          }}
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
        {/* Search mode toggle */}
        <SearchModeToggle searchMode={searchMode} setSearchMode={setSearchMode} />

        {/* Search input */}
        <SearchInput
          searchMode={searchMode}
          query={query}
          setQuery={setQuery}
          isSearching={isSearching}
          onKeyDown={handleInputKeyDown}
          onClear={clearSearch}
          inputRef={inputRef}
        />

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
            isSearching={isLocalSearching || isContentSearching}
            noResults={noResults && !contentSearchTriggered && !filtersUnavailable}
            query={query}
          >
            {renderLocalStatus()}
          </SearchStatusBar>
        )}

        {/* Results list */}
        <div
          ref={scrollContainerRef}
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
      </div>
    );
  },
);
SearchResultsPanel.displayName = 'SearchResultsPanel';

export default React.memo(SearchResultsPanel);
