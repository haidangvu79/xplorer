import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  useLiveSearch,
  type SearchFilterType,
  type LiveSearchResult,
} from '@/hooks/use-live-search';
import type { FileEntry, SearchResult } from '@/lib/tauri-api';
import { useAiSearch } from '@/hooks/use-search-results';
import { ResultRow, AIResultRow, GroupHeader, Spinner } from './search-results/SearchResultItem';
import { SearchModeToggle, SearchInput, type SearchMode } from './search-results/SearchInputBar';
import {
  AutoContentSearch,
  EmptyState,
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

// ── Filter chips ─────────────────────────────────────────────────────────────

const FILTERS: { key: SearchFilterType; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'files', label: 'Files' },
  { key: 'folders', label: 'Folders' },
  { key: 'documents', label: 'Documents' },
  { key: 'images', label: 'Images' },
  { key: 'code', label: 'Code' },
];

// ── Main component ───────────────────────────────────────────────────────────

const SearchResultsPanel = React.forwardRef<SearchResultsPanelHandle, SearchResultsPanelProps>(
  function SearchResultsPanel({ basePath, navigateToPath, onFileSelect, onFileOpen, width }, ref) {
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
      hasMore,
      showMore,
      clearSearch: clearLocalSearch,
      contentResults,
      isContentSearching,
      contentSearchTriggered,
      triggerContentSearch,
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

    // Clear search for current mode
    const clearSearch = useCallback(() => {
      if (searchMode === 'local') {
        clearLocalSearch();
      } else {
        clearAiSearch();
      }
    }, [searchMode, clearLocalSearch, clearAiSearch]);

    // Keyboard navigation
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
          ) as HTMLElement;
          if (firstResultEl) {
            firstResultEl.focus();
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          clearSearch();
        }
      },
      [searchMode, flatItems, aiResults, handleNavigateToResult, onAiResultSelect, clearSearch],
    );

    const noQuery = !query.trim();
    const resultCount = searchMode === 'local' ? localResultCount : aiResults.length;
    const noResults = !noQuery && !isSearching && resultCount === 0;

    return (
      <div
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

        {/* Filter chips (local mode only) */}
        {searchMode === 'local' && (
          <div
            style={{
              display: 'flex',
              gap: '4px',
              padding: '6px 8px',
              borderBottom: '1px solid var(--xp-border)',
              flexWrap: 'wrap',
            }}
          >
            {FILTERS.map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setActiveFilter(key)}
                style={{
                  padding: '2px 8px',
                  fontSize: '10px',
                  borderRadius: '10px',
                  border: '1px solid',
                  borderColor: activeFilter === key ? 'var(--xp-blue)' : 'var(--xp-border)',
                  background:
                    activeFilter === key
                      ? 'rgba(var(--xp-blue-rgb, 99, 102, 241), 0.15)'
                      : 'transparent',
                  color: activeFilter === key ? 'var(--xp-blue)' : 'var(--xp-text-muted)',
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  fontWeight: activeFilter === key ? 600 : 400,
                  lineHeight: '18px',
                }}
                aria-pressed={activeFilter === key}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* AI search info */}
        {searchMode === 'ai' && !noQuery && (
          <SearchStatusBar isSearching={isAiSearching} noResults={noResults} query={query}>
            {isAiSearching ? (
              <>
                <Spinner />
                <span>{t('search.aiThinking')}</span>
              </>
            ) : noResults ? (
              <span>No results for &apos;{query}&apos;</span>
            ) : aiResults.length > 0 ? (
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
                {aiParsedInfo && (
                  <span style={{ fontSize: '11px', opacity: 0.7 }}>{aiParsedInfo}</span>
                )}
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
            ) : null}
          </SearchStatusBar>
        )}

        {/* Result count / status (local mode) */}
        {searchMode === 'local' && !noQuery && (
          <SearchStatusBar
            isSearching={isLocalSearching || isContentSearching}
            noResults={noResults && !contentSearchTriggered}
            query={query}
          >
            {isLocalSearching ? (
              <>
                <Spinner />
                <span>Searching...</span>
              </>
            ) : isContentSearching ? (
              <>
                <Spinner />
                <span>Searching file contents...</span>
              </>
            ) : contentSearchTriggered && contentResults.length > 0 ? (
              <span>
                Found {contentResults.length} content match{contentResults.length !== 1 ? 'es' : ''}
              </span>
            ) : noResults && !contentSearchTriggered ? (
              <span>No files matching &apos;{query}&apos;</span>
            ) : localResultCount > 0 ? (
              <span>
                Found {localResultCount} file{localResultCount !== 1 ? 's' : ''} in {folderCount}{' '}
                folder
                {folderCount !== 1 ? 's' : ''}
                {localTotalResultCount > localResultCount && <> ({localTotalResultCount} total)</>}
              </span>
            ) : (
              <span>No results for &apos;{query}&apos;</span>
            )}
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
          {noQuery ? (
            <EmptyState searchMode={searchMode} />
          ) : isSearching && resultCount === 0 ? (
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
              <span style={{ fontSize: '12px' }}>
                {searchMode === 'ai' ? t('search.aiThinking') : 'Searching...'}
              </span>
            </div>
          ) : noResults && searchMode === 'local' && !contentSearchTriggered ? (
            <AutoContentSearch trigger={triggerContentSearch} />
          ) : noResults && (searchMode === 'ai' || contentSearchTriggered) ? (
            <NoResultsState
              query={query}
              searchMode={searchMode}
              onSwitchToAi={() => {
                setSearchMode('ai');
                setAiQuery(localQuery);
              }}
            />
          ) : searchMode === 'ai' ? (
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
          ) : (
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
          )}

          {/* Content search results (grep fallback) */}
          {searchMode === 'local' &&
            contentSearchTriggered &&
            !isContentSearching &&
            contentResults.length > 0 && (
              <ContentSearchResults
                results={contentResults}
                query={localQuery}
                onFileSelect={(filePath) => {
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
                }}
              />
            )}

          {/* Content search: searching spinner */}
          {searchMode === 'local' && isContentSearching && (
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
          )}

          {/* Content search: no results after search */}
          {searchMode === 'local' &&
            contentSearchTriggered &&
            !isContentSearching &&
            contentResults.length === 0 &&
            localResultCount === 0 && (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '24px 16px',
                  gap: '4px',
                  color: 'var(--xp-text-muted)',
                }}
              >
                <span style={{ fontSize: '12px' }}>
                  No content matches for &apos;{localQuery}&apos;
                </span>
                <span style={{ fontSize: '11px', opacity: 0.7 }}>
                  Try a shorter or different search term
                </span>
              </div>
            )}
        </div>
      </div>
    );
  },
);

export default React.memo(SearchResultsPanel);
