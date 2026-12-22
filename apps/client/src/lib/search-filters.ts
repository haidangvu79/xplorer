import { BYTES } from '@/lib/constants';
import type { GlobalQuery } from '@/lib/tauri-api';

// ── Types ────────────────────────────────────────────────────────────────────

export type SearchFilterType = 'all' | 'files' | 'folders' | 'documents' | 'images' | 'code';

export type SizePreset = 'any' | 'lt1mb' | '1mb-100mb' | '100mb-1gb' | 'gt1gb';

export type DatePreset = 'any' | 'today' | 'last7' | 'last30' | 'thisYear';

export type SearchScope = 'folder' | 'everywhere';

export interface SearchMetadataFilters {
  /** Free-text extensions, e.g. "pdf, .docx" */
  extensions: string;
  sizePreset: SizePreset;
  datePreset: DatePreset;
}

export const DEFAULT_METADATA_FILTERS: SearchMetadataFilters = {
  extensions: '',
  sizePreset: 'any',
  datePreset: 'any',
};

// ── Extension sets for type chips ────────────────────────────────────────────

export const DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'odt',
  'ods',
  'odp',
  'rtf',
  'txt',
  'csv',
  'md',
]);

export const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'bmp',
  'svg',
  'webp',
  'ico',
  'tiff',
  'tif',
  'avif',
  'heic',
  'heif',
]);

export const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'rs',
  'py',
  'go',
  'java',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'rb',
  'php',
  'swift',
  'kt',
  'scala',
  'vue',
  'svelte',
  'css',
  'scss',
  'less',
  'html',
  'json',
  'yaml',
  'yml',
  'toml',
  'xml',
  'sh',
  'bash',
  'sql',
  'lua',
  'r',
  'dart',
  'zig',
  'nim',
]);

export const FILTER_EXTENSIONS: Partial<Record<SearchFilterType, Set<string>>> = {
  documents: DOCUMENT_EXTENSIONS,
  images: IMAGE_EXTENSIONS,
  code: CODE_EXTENSIONS,
};

// ── Preset option lists (with i18n keys under search.filters.*) ──────────────

export const SIZE_PRESETS: ReadonlyArray<{ value: SizePreset; labelKey: string }> = [
  { value: 'any', labelKey: 'search.filters.sizeAny' },
  { value: 'lt1mb', labelKey: 'search.filters.sizeLt1mb' },
  { value: '1mb-100mb', labelKey: 'search.filters.size1mbTo100mb' },
  { value: '100mb-1gb', labelKey: 'search.filters.size100mbTo1gb' },
  { value: 'gt1gb', labelKey: 'search.filters.sizeGt1gb' },
];

export const DATE_PRESETS: ReadonlyArray<{ value: DatePreset; labelKey: string }> = [
  { value: 'any', labelKey: 'search.filters.dateAny' },
  { value: 'today', labelKey: 'search.filters.dateToday' },
  { value: 'last7', labelKey: 'search.filters.dateLast7' },
  { value: 'last30', labelKey: 'search.filters.dateLast30' },
  { value: 'thisYear', labelKey: 'search.filters.dateThisYear' },
];

// ── Pure helpers ─────────────────────────────────────────────────────────────

export const isAbsolutePath = (p: string): boolean =>
  p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);

/**
 * Parse a free-text extension list: split on commas and whitespace, lowercase,
 * strip leading dots, and drop empty entries and duplicates.
 */
export const parseExtensions = (input: string): string[] => {
  if (!input.trim()) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of input.split(/[\s,]+/)) {
    const cleaned = raw.toLowerCase().replace(/^\.+/, '');
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
};

/** Resolve a size preset into inclusive byte bounds (`null` = unbounded). */
export const resolveSizePreset = (
  preset: SizePreset,
): { sizeMin: number | null; sizeMax: number | null } => {
  switch (preset) {
    case 'lt1mb':
      return { sizeMin: null, sizeMax: BYTES.MB };
    case '1mb-100mb':
      return { sizeMin: BYTES.MB, sizeMax: 100 * BYTES.MB };
    case '100mb-1gb':
      return { sizeMin: 100 * BYTES.MB, sizeMax: BYTES.GB };
    case 'gt1gb':
      return { sizeMin: BYTES.GB, sizeMax: null };
    case 'any':
    default:
      return { sizeMin: null, sizeMax: null };
  }
};

const SECONDS_PER_DAY = 86_400;

/**
 * Resolve a date preset into inclusive Unix-second bounds at query time.
 * Pass `nowMs` in tests for deterministic results.
 */
export const resolveDatePreset = (
  preset: DatePreset,
  nowMs: number = Date.now(),
): { modifiedAfter: number | null; modifiedBefore: number | null } => {
  const nowSec = Math.floor(nowMs / 1000);
  switch (preset) {
    case 'today': {
      const d = new Date(nowMs);
      const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      return { modifiedAfter: Math.floor(startOfDay / 1000), modifiedBefore: null };
    }
    case 'last7':
      return { modifiedAfter: nowSec - 7 * SECONDS_PER_DAY, modifiedBefore: null };
    case 'last30':
      return { modifiedAfter: nowSec - 30 * SECONDS_PER_DAY, modifiedBefore: null };
    case 'thisYear': {
      const d = new Date(nowMs);
      const startOfYear = new Date(d.getFullYear(), 0, 1).getTime();
      return { modifiedAfter: Math.floor(startOfYear / 1000), modifiedBefore: null };
    }
    case 'any':
    default:
      return { modifiedAfter: null, modifiedBefore: null };
  }
};

/** True when at least one metadata filter (extension, size, or date) is active. */
export const hasMetadataFilters = (filters: SearchMetadataFilters): boolean =>
  parseExtensions(filters.extensions).length > 0 ||
  filters.sizePreset !== 'any' ||
  filters.datePreset !== 'any';

/** Count of active metadata filters (0–3) for the collapsed filter button badge. */
export const countActiveMetadataFilters = (filters: SearchMetadataFilters): number =>
  (parseExtensions(filters.extensions).length > 0 ? 1 : 0) +
  (filters.sizePreset !== 'any' ? 1 : 0) +
  (filters.datePreset !== 'any' ? 1 : 0);

/** True when either a type chip (other than "all") or any metadata filter is active. */
export const hasAnySearchFilter = (
  activeFilter: SearchFilterType,
  filters: SearchMetadataFilters,
): boolean => activeFilter !== 'all' || hasMetadataFilters(filters);

/**
 * Resolve the effective `scope` string sent to the backend.
 * Returns `basePath` only when it is a real folder and the user chose `'folder'`.
 */
export const resolveEffectiveScope = (basePath: string, scope: SearchScope): string | null =>
  isAbsolutePath(basePath) && scope === 'folder' ? basePath : null;

export interface BuildGlobalQueryParams {
  text: string;
  basePath: string;
  scope: SearchScope;
  activeFilter: SearchFilterType;
  filters: SearchMetadataFilters;
  limit: number;
  nowMs?: number;
}

/**
 * Build a `GlobalQuery` from the current search state, combining the type chip
 * with metadata filters.
 *
 * Returns `null` when the combination is guaranteed to match nothing (so the
 * caller can return empty results without calling the backend):
 * - "folders" chip combined with an extension or size filter
 * - a chip extension list with an empty intersection against typed extensions
 */
export const buildGlobalQuery = ({
  text,
  basePath,
  scope,
  activeFilter,
  filters,
  limit,
  nowMs,
}: BuildGlobalQueryParams): GlobalQuery | null => {
  const userExtensions = parseExtensions(filters.extensions);
  const { sizeMin, sizeMax } = resolveSizePreset(filters.sizePreset);
  const { modifiedAfter, modifiedBefore } = resolveDatePreset(filters.datePreset, nowMs);
  const hasSize = sizeMin !== null || sizeMax !== null;

  if (activeFilter === 'folders' && (userExtensions.length > 0 || hasSize)) {
    return null;
  }

  const chipExtensions = FILTER_EXTENSIONS[activeFilter];
  let extensions: string[];
  if (chipExtensions) {
    if (userExtensions.length > 0) {
      extensions = userExtensions.filter((ext) => chipExtensions.has(ext));
      if (extensions.length === 0) {
        return null;
      }
    } else {
      extensions = [...chipExtensions];
    }
  } else {
    extensions = userExtensions;
  }

  let kind: 'file' | 'dir' | null = null;
  if (activeFilter === 'folders') {
    kind = 'dir';
  } else if (activeFilter === 'files' || chipExtensions) {
    kind = 'file';
  }

  return {
    text,
    extensions,
    kind,
    sizeMin,
    sizeMax,
    modifiedAfter,
    modifiedBefore,
    scope: resolveEffectiveScope(basePath, scope),
    limit,
  };
};
