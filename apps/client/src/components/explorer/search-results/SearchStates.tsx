import React, { useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from './SearchResultItem';
import type { SearchMode } from './SearchInputBar';

/** Longer than it takes the other searches to start */
const FOLDER_READ_DELAY_MS = 400;

/**
 * Reads the files of the folder when nothing else was found. Not at once: right
 * after a key press there are no results either, and no search has begun yet.
 */
export const AutoContentSearch = ({ trigger }: { trigger: () => void }) => {
  const triggerRef = useRef(trigger);
  triggerRef.current = trigger;
  useEffect(() => {
    const timer = setTimeout(() => triggerRef.current(), FOLDER_READ_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return null;
};

export const SearchStatusBar = ({
  children,
}: {
  children: React.ReactNode;
  isSearching?: boolean;
  noResults?: boolean;
  query?: string;
}) => (
  <div
    style={{
      padding: '4px 8px',
      fontSize: '0.75rem',
      color: 'var(--xp-text-muted)',
      borderBottom: '1px solid var(--xp-border)',
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
    }}
  >
    {children}
  </div>
);

export const EmptyState = ({ searchMode }: { searchMode: SearchMode }) => (
  <div
    style={{
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '32px 16px',
      gap: '12px',
      color: 'var(--xp-text-muted)',
    }}
  >
    {searchMode === 'local' ? (
      <>
        <svg
          width="40"
          height="40"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ opacity: 0.4 }}
        >
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <span style={{ fontSize: '0.8125rem', textAlign: 'center' }}>
          Type to search files and folders
        </span>
        <span style={{ fontSize: '0.75rem', opacity: 0.7, textAlign: 'center' }}>
          Ctrl+Shift+F to toggle this panel
        </span>
      </>
    ) : (
      <>
        <svg
          width="40"
          height="40"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ opacity: 0.4 }}
        >
          <path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" />
          <path d="M5 3v4" />
          <path d="M19 17v4" />
          <path d="M3 5h4" />
          <path d="M17 19h4" />
        </svg>
        <span style={{ fontSize: '0.8125rem', textAlign: 'center' }}>AI-powered search</span>
        <span
          style={{
            fontSize: '0.75rem',
            opacity: 0.7,
            textAlign: 'center',
            maxWidth: '200px',
          }}
        >
          Try natural language like &quot;large images from last week&quot; or &quot;recently
          modified code files&quot;
        </span>
      </>
    )}
  </div>
);

export const FiltersUnavailableState = () => {
  const { t } = useTranslation();
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 16px',
        gap: '8px',
        color: 'var(--xp-text-muted)',
        textAlign: 'center',
      }}
    >
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 0.45 }}
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="10" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
      <span style={{ fontSize: '0.8125rem', fontWeight: 500, color: 'var(--xp-text)' }}>
        {t('search.filters.unavailableTitle')}
      </span>
      <span style={{ fontSize: '0.75rem', opacity: 0.8, maxWidth: '220px' }}>
        {t('search.filters.unavailableHint')}
      </span>
    </div>
  );
};

export const NoResultsState = ({
  query,
  searchMode,
  onSwitchToAi,
  onSearchContents,
  isContentSearching,
  hint,
}: {
  query: string;
  searchMode: SearchMode;
  /** Leave out to hide the AI search button. */
  onSwitchToAi?: () => void;
  onSearchContents?: () => void;
  isContentSearching?: boolean;
  /** What could find more */
  hint?: string;
}) => {
  const { t } = useTranslation();
  const trimmed = query.trim();

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '32px 16px',
        gap: '8px',
        color: 'var(--xp-text-muted)',
      }}
    >
      <svg
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 0.4 }}
      >
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
        <line x1="8" y1="11" x2="14" y2="11" />
      </svg>
      <span style={{ fontSize: '0.8125rem', textAlign: 'center' }}>
        {trimmed ? <>No files matching &apos;{query}&apos;</> : t('search.filters.noMatchingFiles')}
      </span>
      {trimmed && hint && (
        <span style={{ fontSize: '0.75rem', maxWidth: '220px', textAlign: 'center' }}>{hint}</span>
      )}
      {searchMode === 'local' && onSearchContents && (
        <button
          type="button"
          onClick={onSearchContents}
          disabled={isContentSearching}
          style={{
            marginTop: '4px',
            fontSize: '0.75rem',
            color: 'var(--xp-accent-text)',
            background: 'none',
            border: '1px solid var(--xp-border)',
            borderRadius: '4px',
            padding: '4px 12px',
            cursor: isContentSearching ? 'wait' : 'pointer',
            transition: 'all 0.15s',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}
        >
          {isContentSearching ? (
            <>
              <Spinner />
              Searching contents...
            </>
          ) : (
            <>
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
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
              </svg>
              Search in file contents
            </>
          )}
        </button>
      )}
      {searchMode === 'local' && trimmed && onSwitchToAi && (
        <button
          type="button"
          onClick={onSwitchToAi}
          style={{
            marginTop: '4px',
            fontSize: '0.75rem',
            color: '#a855f7',
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            transition: 'opacity 0.15s',
          }}
        >
          Try AI search instead
        </button>
      )}
    </div>
  );
};
