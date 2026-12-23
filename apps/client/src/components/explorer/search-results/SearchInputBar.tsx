import React from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Spinner } from './SearchResultItem';

export type SearchMode = 'local' | 'ai';

export const SearchModeToggle = ({
  searchMode,
  setSearchMode,
}: {
  searchMode: SearchMode;
  setSearchMode: (m: SearchMode) => void;
}) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      padding: '6px 8px',
      borderBottom: '1px solid var(--xp-border)',
      gap: '4px',
    }}
  >
    <button
      onClick={() => setSearchMode('local')}
      style={{
        flex: 1,
        padding: '3px 0',
        fontSize: '0.75rem',
        fontWeight: searchMode === 'local' ? 600 : 400,
        borderRadius: '4px',
        border: 'none',
        cursor: 'pointer',
        transition: 'all 0.15s',
        background: searchMode === 'local' ? 'rgba(var(--xp-blue-rgb), 0.15)' : 'transparent',
        color: searchMode === 'local' ? 'var(--xp-accent-text)' : 'var(--xp-text-muted)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '4px',
      }}
      aria-pressed={searchMode === 'local'}
      title="Search files by name in the current directory tree"
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
      </svg>
      Local
    </button>
    <button
      onClick={() => setSearchMode('ai')}
      style={{
        flex: 1,
        padding: '3px 0',
        fontSize: '0.75rem',
        fontWeight: searchMode === 'ai' ? 600 : 400,
        borderRadius: '4px',
        border: 'none',
        cursor: 'pointer',
        transition: 'all 0.15s',
        background: searchMode === 'ai' ? 'rgba(var(--xp-blue-rgb), 0.15)' : 'transparent',
        color: searchMode === 'ai' ? 'var(--xp-text)' : 'var(--xp-text-muted)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '4px',
      }}
      aria-pressed={searchMode === 'ai'}
      title="AI-powered search: natural language queries, content search, semantic matching"
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
        <path d="M5 3v4" />
        <path d="M19 17v4" />
        <path d="M3 5h4" />
        <path d="M17 19h4" />
      </svg>
      AI Search
    </button>
  </div>
);

export const SearchInput = ({
  searchMode,
  query,
  setQuery,
  isSearching,
  onKeyDown,
  onClear,
  inputRef,
  listboxId,
  isExpanded = false,
  activeDescendantId,
  optionsOpen = false,
  onToggleOptions,
}: {
  searchMode: SearchMode;
  query: string;
  setQuery: (q: string) => void;
  isSearching: boolean;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onClear: () => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  listboxId?: string;
  isExpanded?: boolean;
  activeDescendantId?: string;
  /** Whether the search mode and filters show before anything is typed. */
  optionsOpen?: boolean;
  onToggleOptions?: () => void;
}) => {
  const { t } = useTranslation();
  const isLocal = searchMode === 'local';

  return (
    <div style={{ padding: '8px', flexShrink: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          background: 'var(--xp-field)',
          borderRadius: '8px',
          padding: '0 8px',
          gap: '6px',
          border: `1px solid ${searchMode === 'ai' ? 'rgba(var(--xp-blue-rgb), 0.3)' : 'var(--xp-border)'}`,
        }}
      >
        {isLocal ? (
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--xp-text-muted)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ flexShrink: 0 }}
          >
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        ) : (
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="var(--xp-text)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ flexShrink: 0 }}
          >
            <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
          </svg>
        )}
        <input
          ref={inputRef as React.RefObject<HTMLInputElement>}
          type="text"
          role={isLocal ? 'combobox' : undefined}
          aria-autocomplete={isLocal ? 'list' : undefined}
          aria-expanded={isLocal ? isExpanded : undefined}
          aria-controls={isLocal ? listboxId : undefined}
          aria-activedescendant={isLocal ? activeDescendantId : undefined}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={isLocal ? 'Search files and folders...' : 'Natural language search...'}
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            outline: 'none',
            padding: '6px 0',
            fontSize: '0.875rem',
            color: 'var(--xp-text)',
            lineHeight: '20px',
          }}
          aria-label={isLocal ? 'Search files and folders' : 'AI search'}
        />
        {isSearching && <Spinner />}
        {query && (
          <button
            onClick={onClear}
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              padding: '2px',
              display: 'flex',
              alignItems: 'center',
              color: 'var(--xp-text-muted)',
              borderRadius: '3px',
              transition: 'color 0.15s',
            }}
            className="hover:text-xp-text"
            aria-label="Clear search"
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
        {onToggleOptions && (
          <button
            type="button"
            onClick={onToggleOptions}
            className={`flex rounded p-1 transition-colors hover:text-xp-text ${
              optionsOpen ? 'bg-xp-selected text-xp-text' : 'text-xp-text-muted'
            }`}
            title={t('search.options')}
            aria-label={t('search.options')}
            aria-pressed={optionsOpen}
          >
            <SlidersHorizontal size={13} />
          </button>
        )}
      </div>
    </div>
  );
};
