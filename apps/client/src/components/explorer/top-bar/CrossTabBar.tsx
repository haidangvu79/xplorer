import React from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface CrossTabBarProps {
  crossTabTotalCount: number;
  crossTabTabCount: number;
  onOpenBatchActions?: () => void;
  onClearCrossTabSelection?: () => void;
}

/** Shown while files are selected in more than one tab. */
const CrossTabBar = ({
  crossTabTotalCount,
  crossTabTabCount,
  onOpenBatchActions,
  onClearCrossTabSelection,
}: CrossTabBarProps) => {
  const { t } = useTranslation();
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '4px 12px',
        background: 'color-mix(in srgb, var(--xp-blue) 12%, var(--xp-surface))',
        borderTop: '1px solid color-mix(in srgb, var(--xp-blue) 25%, var(--xp-border))',
        fontSize: '0.8125rem',
        color: 'var(--xp-text)',
      }}
    >
      {/* Selection badge */}
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          padding: '2px 8px',
          borderRadius: 10,
          background: 'var(--xp-fill)',
          color: '#fff',
          fontSize: '0.75rem',
          fontWeight: 600,
        }}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <polyline points="9 11 12 14 22 4" />
          <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
        </svg>
        {crossTabTotalCount !== 1 || crossTabTabCount !== 1
          ? t('topBar.crossTabSelectionPlural', {
              fileCount: crossTabTotalCount,
              tabCount: crossTabTabCount,
            })
          : t('topBar.crossTabSelection', {
              fileCount: crossTabTotalCount,
              tabCount: crossTabTabCount,
            })}
      </span>

      <span style={{ color: 'var(--xp-text-muted)', fontSize: '0.75rem' }}>
        {t('topBar.crossTabHint')}
      </span>

      {/* Spacer */}
      <div style={{ flex: 1 }} />

      {/* Batch Actions button */}
      {onOpenBatchActions && (
        <button
          onClick={onOpenBatchActions}
          style={{
            padding: '3px 10px',
            fontSize: '0.75rem',
            fontWeight: 500,
            borderRadius: 5,
            border: '1px solid var(--xp-blue)',
            background: 'var(--xp-fill)',
            color: '#fff',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            transition: 'opacity 0.15s ease',
          }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLElement).style.opacity = '0.85';
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLElement).style.opacity = '1';
          }}
          title={t('topBar.batchActionsDesc')}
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
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="9" y1="21" x2="9" y2="9" />
          </svg>
          {t('topBar.batchActions')}
        </button>
      )}

      {/* Clear Selection button */}
      {onClearCrossTabSelection && (
        <button
          onClick={onClearCrossTabSelection}
          style={{
            padding: '3px 10px',
            fontSize: '0.75rem',
            fontWeight: 500,
            borderRadius: 5,
            border: '1px solid var(--xp-border)',
            background: 'var(--xp-surface-light)',
            color: 'var(--xp-text-muted)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            transition: 'background 0.15s ease',
          }}
          onMouseEnter={(e) => {
            (e.currentTarget as HTMLElement).style.background = 'var(--xp-surface)';
            (e.currentTarget as HTMLElement).style.color = 'var(--xp-text)';
          }}
          onMouseLeave={(e) => {
            (e.currentTarget as HTMLElement).style.background = 'var(--xp-surface-light)';
            (e.currentTarget as HTMLElement).style.color = 'var(--xp-text-muted)';
          }}
          title={t('topBar.clearSelectionDesc')}
        >
          <X size={12} />
          {t('topBar.clearSelection')}
        </button>
      )}
    </div>
  );
};

export default CrossTabBar;
