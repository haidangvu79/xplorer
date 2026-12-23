import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DATE_PRESETS,
  SIZE_PRESETS,
  type DatePreset,
  type SearchFilterType,
  type SearchMetadataFilters,
  type SearchScope,
  type SizePreset,
} from '@/lib/search-filters';

// ── Type filter chips ────────────────────────────────────────────────────────

const TYPE_FILTERS: ReadonlyArray<{ key: SearchFilterType; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'files', label: 'Files' },
  { key: 'folders', label: 'Folders' },
  { key: 'documents', label: 'Documents' },
  { key: 'images', label: 'Images' },
  { key: 'code', label: 'Code' },
];

// ── Shared inline styles (matching existing chips & --xp-* tokens) ───────────

const chipStyle = (active: boolean): React.CSSProperties => ({
  padding: '2px 8px',
  fontSize: '0.75rem',
  borderRadius: '10px',
  border: '1px solid',
  borderColor: active ? 'var(--xp-blue)' : 'var(--xp-border)',
  background: active ? 'rgba(var(--xp-blue-rgb, 99, 102, 241), 0.15)' : 'transparent',
  color: active ? 'var(--xp-accent-text)' : 'var(--xp-text-muted)',
  cursor: 'pointer',
  transition: 'all 0.15s',
  fontWeight: active ? 600 : 400,
  lineHeight: '18px',
});

const fieldRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '6px',
};

const labelStyle: React.CSSProperties = {
  fontSize: '0.75rem',
  color: 'var(--xp-text-muted)',
  minWidth: '58px',
  flexShrink: 0,
};

const controlStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  fontSize: '0.75rem',
  padding: '3px 6px',
  borderRadius: '4px',
  border: '1px solid var(--xp-border)',
  background: 'var(--xp-surface-light)',
  color: 'var(--xp-text)',
  lineHeight: '16px',
};

// ── Component ────────────────────────────────────────────────────────────────

export interface SearchFilterBarProps {
  activeFilter: SearchFilterType;
  setActiveFilter: (filter: SearchFilterType) => void;
  filters: SearchMetadataFilters;
  onFiltersChange: (filters: SearchMetadataFilters) => void;
  activeMetadataFilterCount: number;
  scope: SearchScope;
  setScope: (scope: SearchScope) => void;
  showScope: boolean;
  onClear: () => void;
  hasActiveFilters: boolean;
}

export const SearchFilterBar = ({
  activeFilter,
  setActiveFilter,
  filters,
  onFiltersChange,
  activeMetadataFilterCount,
  scope,
  setScope,
  showScope,
  onClear,
  hasActiveFilters,
}: SearchFilterBarProps) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  const panelId = useId();
  const extId = useId();
  const sizeId = useId();
  const dateId = useId();

  const toggleActive = expanded || activeMetadataFilterCount > 0;

  return (
    <div style={{ borderBottom: '1px solid var(--xp-border)' }}>
      {/* Type chips + compact Filters toggle */}
      <div
        style={{
          display: 'flex',
          gap: '4px',
          padding: '6px 8px',
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        {TYPE_FILTERS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveFilter(key)}
            style={chipStyle(activeFilter === key)}
            aria-pressed={activeFilter === key}
          >
            {label}
          </button>
        ))}

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          style={{
            ...chipStyle(toggleActive),
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
          }}
          aria-expanded={expanded}
          aria-controls={panelId}
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
          </svg>
          <span>{t('search.filters.toggle')}</span>
          {activeMetadataFilterCount > 0 && (
            <span
              data-testid="active-filter-count"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                minWidth: '14px',
                height: '14px',
                padding: '0 3px',
                borderRadius: '7px',
                fontSize: '0.75rem',
                fontWeight: 700,
                background: 'var(--xp-fill)',
                color: 'var(--xp-bg)',
                lineHeight: 1,
              }}
            >
              {activeMetadataFilterCount}
            </span>
          )}
        </button>
      </div>

      {/* Scope switch (shown only when basePath is an absolute folder path) */}
      {showScope && (
        <div
          role="group"
          aria-label={t('search.filters.scopeLabel')}
          style={{
            display: 'flex',
            gap: '4px',
            padding: '0 8px 6px',
            alignItems: 'center',
          }}
        >
          <button
            type="button"
            onClick={() => setScope('folder')}
            style={chipStyle(scope === 'folder')}
            aria-pressed={scope === 'folder'}
          >
            {t('search.filters.scopeFolder')}
          </button>
          <button
            type="button"
            onClick={() => setScope('everywhere')}
            style={chipStyle(scope === 'everywhere')}
            aria-pressed={scope === 'everywhere'}
          >
            {t('search.filters.scopeEverywhere')}
          </button>
        </div>
      )}

      {/* Collapsible metadata filter controls (Escape is never swallowed) */}
      {expanded && (
        <div
          id={panelId}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '6px',
            padding: '6px 8px 8px',
            borderTop: '1px solid var(--xp-border)',
            background: 'rgba(var(--xp-blue-rgb, 99, 102, 241), 0.03)',
          }}
        >
          <div style={fieldRowStyle}>
            <label htmlFor={extId} style={labelStyle}>
              {t('search.filters.extensions')}
            </label>
            <input
              id={extId}
              type="text"
              value={filters.extensions}
              onChange={(e) => onFiltersChange({ ...filters, extensions: e.target.value })}
              placeholder={t('search.filters.extensionsPlaceholder')}
              style={controlStyle}
            />
          </div>

          <div style={fieldRowStyle}>
            <label htmlFor={sizeId} style={labelStyle}>
              {t('search.filters.size')}
            </label>
            <select
              id={sizeId}
              value={filters.sizePreset}
              onChange={(e) =>
                onFiltersChange({ ...filters, sizePreset: e.target.value as SizePreset })
              }
              style={controlStyle}
            >
              {SIZE_PRESETS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.labelKey)}
                </option>
              ))}
            </select>
          </div>

          <div style={fieldRowStyle}>
            <label htmlFor={dateId} style={labelStyle}>
              {t('search.filters.date')}
            </label>
            <select
              id={dateId}
              value={filters.datePreset}
              onChange={(e) =>
                onFiltersChange({ ...filters, datePreset: e.target.value as DatePreset })
              }
              style={controlStyle}
            >
              {DATE_PRESETS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.labelKey)}
                </option>
              ))}
            </select>
          </div>

          {hasActiveFilters && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={onClear}
                style={{
                  ...chipStyle(false),
                  padding: '1px 8px',
                  lineHeight: '16px',
                }}
              >
                {t('search.filters.clear')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
