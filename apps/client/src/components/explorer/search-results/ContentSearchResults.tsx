import React, { useMemo } from 'react';
import type { GrepSearchMatch } from '@/lib/tauri-api';

export const ContentSearchResults = ({
  results,
  query,
  onFileSelect,
}: {
  results: GrepSearchMatch[];
  query: string;
  onFileSelect: (filePath: string) => void;
}) => {
  // Group results by file
  const grouped = useMemo(() => {
    const groups = new Map<string, GrepSearchMatch[]>();
    for (const match of results) {
      const existing = groups.get(match.file);
      if (existing) {
        existing.push(match);
      } else {
        groups.set(match.file, [match]);
      }
    }
    return Array.from(groups.entries());
  }, [results]);

  const queryLower = query.toLowerCase();

  const highlightContent = (text: string): React.ReactNode => {
    if (!queryLower) return text;
    const escaped = queryLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escaped})`, 'gi');
    const parts = text.split(regex);
    return parts.map((part, i) =>
      part.toLowerCase() === queryLower ? (
        <mark
          // eslint-disable-next-line react/no-array-index-key
          key={i}
          style={{
            backgroundColor: 'rgba(250, 204, 21, 0.3)',
            color: 'inherit',
            borderRadius: '2px',
            padding: '0 1px',
          }}
        >
          {part}
        </mark>
      ) : (
        // eslint-disable-next-line react/no-array-index-key
        <React.Fragment key={i}>{part}</React.Fragment>
      ),
    );
  };

  return (
    <div style={{ borderTop: '1px solid var(--xp-border)' }}>
      <div
        style={{
          padding: '6px 8px',
          fontSize: '10px',
          fontWeight: 600,
          color: 'var(--xp-text-muted)',
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
          borderBottom: '1px solid var(--xp-border)',
          background: 'rgba(var(--xp-blue-rgb), 0.05)',
        }}
      >
        Content matches ({results.length})
      </div>
      {grouped.map(([filePath, matches]) => (
        <div key={filePath}>
          {/* File header */}
          <button
            onClick={() => onFileSelect(filePath)}
            style={{
              width: '100%',
              padding: '4px 8px',
              fontSize: '11px',
              fontWeight: 500,
              color: 'var(--xp-accent-text)',
              background: 'rgba(var(--xp-blue-rgb), 0.08)',
              border: 'none',
              borderBottom: '1px solid var(--xp-border)',
              cursor: 'pointer',
              textAlign: 'left',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              transition: 'background 0.15s',
            }}
            className="hover:bg-xp-surface-light"
            title={filePath}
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
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {matches[0].filename}
            </span>
          </button>
          {/* Matching lines */}
          {matches.map((match) => (
            <button
              key={`${match.file}:${match.line}`}
              onClick={() => onFileSelect(match.file)}
              style={{
                width: '100%',
                padding: '2px 8px 2px 24px',
                fontSize: '11px',
                color: 'var(--xp-text)',
                background: 'none',
                border: 'none',
                borderBottom: '1px solid rgba(var(--xp-border-rgb, 100, 100, 100), 0.3)',
                cursor: 'pointer',
                textAlign: 'left',
                display: 'flex',
                alignItems: 'baseline',
                gap: '8px',
                transition: 'background 0.15s',
                lineHeight: '20px',
              }}
              className="hover:bg-xp-surface-light"
              title={`${match.file}:${match.line}`}
            >
              <span
                style={{
                  color: 'var(--xp-text-muted)',
                  fontSize: '10px',
                  minWidth: '32px',
                  textAlign: 'right',
                  flexShrink: 0,
                  fontFamily: 'monospace',
                }}
              >
                {match.line}
              </span>
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontFamily: 'monospace',
                  fontSize: '11px',
                }}
              >
                {highlightContent(match.content.trim())}
              </span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
};
