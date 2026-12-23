import { useState, useEffect, useCallback, useRef } from 'react';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import type { SortField } from '@/lib/utils';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface FolderSettings {
  viewMode?: string;
  sortBy?: SortField;
  sortOrder?: 'asc' | 'desc';
  groupByDate?: boolean;
}

interface FolderViewSettingsResult {
  viewMode: string;
  sortBy: SortField;
  sortOrder: 'asc' | 'desc';
  groupByDate: boolean;
  setViewMode: (mode: string) => void;
  setSortBy: (field: SortField) => void;
  setSortOrder: (order: 'asc' | 'desc') => void;
  setGroupByDate: (enabled: boolean) => void;
  toggleSortOrder: () => void;
  /** Sort by this field, or turn the order around if it already is */
  sortByColumn: (field: SortField) => void;
}

// ── Defaults ──────────────────────────────────────────────────────────────────

const DEFAULT_VIEW_MODE = 'medium';
const DEFAULT_SORT_BY: SortField = 'name';
const DEFAULT_SORT_ORDER: 'asc' | 'desc' = 'asc';
const DEFAULT_GROUP_BY_DATE = false;

// ── Persistence helpers ───────────────────────────────────────────────────────

const STORAGE_KEY = STORAGE_KEYS.FOLDER_SETTINGS;
const MAX_ENTRIES = 500;

const loadAllSettings = (): Record<string, FolderSettings> => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, FolderSettings>;
      }
    }
  } catch (e) {
    console.warn('Failed to parse folder-settings from localStorage:', e);
  }
  return {};
};

const saveSettingsForPath = (path: string, settings: FolderSettings): void => {
  const all = loadAllSettings();
  all[path] = { ...all[path], ...settings };
  // LRU eviction — drop oldest keys when over limit
  const keys = Object.keys(all);
  if (keys.length > MAX_ENTRIES) {
    delete all[keys[0]];
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
};

// ── Inheritance helpers ───────────────────────────────────────────────────────

/**
 * One spelling per folder, to compare paths: no trailing slash, and for Windows
 * forward slashes in lower case. The POSIX root becomes an empty string.
 * Null for anything but an absolute path, so also for `xplorer://`, `gdrive://`...
 */
const toFolderKey = (path: string): string | null => {
  if (!/^([a-z]:|[\\/])/i.test(path)) return null;
  const isWindows = /^([a-z]:|\\\\|\/\/)/i.test(path);
  const key = isWindows ? path.replace(/\\/g, '/').toLowerCase() : path;
  return key.replace(/\/+$/, '');
};

/** Keys of the folders above this one, closest first, up to `/`, the drive or the share */
const getAncestorKeys = (path: string): string[] => {
  const key = toFolderKey(path);
  if (key === null) return [];

  const rootLength = /^([a-z]:|\/\/[^/]+(\/[^/]+)?)/.exec(key)?.[0].length ?? 0;
  const ancestors: string[] = [];
  let current = key;
  while (current.length > rootLength) {
    current = current.slice(0, Math.max(current.lastIndexOf('/'), rootLength));
    ancestors.push(current);
  }
  return ancestors;
};

/** View mode saved on the closest folder above this one that has any */
export const findInheritedViewMode = (
  path: string,
  allSettings: Record<string, FolderSettings>,
): string | undefined => {
  const ancestors = getAncestorKeys(path);
  if (ancestors.length === 0) return undefined;

  const savedModes = new Map<string, string>();
  for (const [savedPath, settings] of Object.entries(allSettings)) {
    const key = toFolderKey(savedPath);
    if (key !== null && settings?.viewMode) savedModes.set(key, settings.viewMode);
  }

  const closest = ancestors.find((ancestor) => savedModes.has(ancestor));
  return closest === undefined ? undefined : savedModes.get(closest);
};

// ── Auto-detection helpers ────────────────────────────────────────────────────

/** Folders that default to date-grouped, reverse-chronological sort */
const isDateGroupedFolder = (path: string): boolean => {
  const lowerPath = path.toLowerCase().replace(/\\/g, '/');
  return /\/(downloads|desktop|documents)\/?$/i.test(lowerPath);
};

/** Downloads keep the date their author gave them: what matters is when they came */
const dateSortOf = (path: string): SortField =>
  /[/\\]downloads[/\\]?$/i.test(path) ? 'dateAdded' : 'dateModified';

// ── Hook ──────────────────────────────────────────────────────────────────────

/**
 * Per-folder view and sort settings. Each call site (pane) gets its own state
 * that persists per folder path in localStorage.
 *
 * When navigating to a folder with no saved settings, falls back to
 * auto-detected defaults (date-grouped for Downloads/Desktop/Documents,
 * otherwise medium icons sorted by name ascending).
 *
 * The view mode (and only it) is inherited: a folder without its own takes the
 * one saved on the closest folder above it.
 *
 * The `globalViewMode` parameter provides a baseline from the smart-view
 * auto-detection system — it's used only when neither the folder nor any
 * folder above it has a saved view mode.
 */
export const useFolderViewSettings = (
  currentPath: string,
  globalViewMode: string,
): FolderViewSettingsResult => {
  // Compute initial values for this path
  const computeDefaults = useCallback(
    (
      path: string,
    ): { viewMode: string; sortBy: SortField; sortOrder: 'asc' | 'desc'; groupByDate: boolean } => {
      const allSettings = loadAllSettings();
      const saved: FolderSettings | undefined = allSettings[path];
      const isDateFolder = isDateGroupedFolder(path);

      return {
        viewMode:
          saved?.viewMode ??
          findInheritedViewMode(path, allSettings) ??
          globalViewMode ??
          DEFAULT_VIEW_MODE,
        sortBy: saved?.sortBy ?? (isDateFolder ? dateSortOf(path) : DEFAULT_SORT_BY),
        sortOrder: saved?.sortOrder ?? (isDateFolder ? 'desc' : DEFAULT_SORT_ORDER),
        groupByDate: saved?.groupByDate ?? (isDateFolder ? true : DEFAULT_GROUP_BY_DATE),
      };
    },
    [globalViewMode],
  );

  const [viewMode, setViewModeState] = useState(() => computeDefaults(currentPath).viewMode);
  const [sortBy, setSortByState] = useState(() => computeDefaults(currentPath).sortBy);
  const [sortOrder, setSortOrderState] = useState(() => computeDefaults(currentPath).sortOrder);
  const [groupByDate, setGroupByDateState] = useState(
    () => computeDefaults(currentPath).groupByDate,
  );

  // Track the path so we can reload settings on navigation
  const prevPathRef = useRef(currentPath);

  // When the path changes, load settings for the new folder
  useEffect(() => {
    if (prevPathRef.current === currentPath) return;
    prevPathRef.current = currentPath;

    const defaults = computeDefaults(currentPath);
    setViewModeState(defaults.viewMode);
    setSortByState(defaults.sortBy);
    setSortOrderState(defaults.sortOrder);
    setGroupByDateState(defaults.groupByDate);
  }, [currentPath, computeDefaults]);

  // Sync viewMode when globalViewMode (from useSmartView) changes for this path
  // Only apply if the user hasn't saved a view mode for this folder or one above it
  const prevGlobalViewRef = useRef(globalViewMode);
  useEffect(() => {
    if (prevGlobalViewRef.current === globalViewMode) return;
    prevGlobalViewRef.current = globalViewMode;

    const allSettings = loadAllSettings();
    const saved: FolderSettings | undefined = allSettings[currentPath];
    if (!saved?.viewMode && !findInheritedViewMode(currentPath, allSettings)) {
      setViewModeState(globalViewMode);
    }
  }, [globalViewMode, currentPath]);

  // ── Setters that persist to localStorage ────────────────────────────────────

  const setViewMode = useCallback(
    (mode: string) => {
      setViewModeState(mode);
      saveSettingsForPath(currentPath, { viewMode: mode });
    },
    [currentPath],
  );

  const setSortBy = useCallback(
    (field: SortField) => {
      setSortByState(field);
      saveSettingsForPath(currentPath, { sortBy: field });
    },
    [currentPath],
  );

  const setSortOrder = useCallback(
    (order: 'asc' | 'desc') => {
      setSortOrderState(order);
      saveSettingsForPath(currentPath, { sortOrder: order });
    },
    [currentPath],
  );

  const setGroupByDate = useCallback(
    (enabled: boolean) => {
      setGroupByDateState(enabled);
      saveSettingsForPath(currentPath, { groupByDate: enabled });
    },
    [currentPath],
  );

  const toggleSortOrder = useCallback(() => {
    setSortOrderState((prev) => {
      const next = prev === 'asc' ? 'desc' : 'asc';
      saveSettingsForPath(currentPath, { sortOrder: next });
      return next;
    });
  }, [currentPath]);

  const sortByColumn = useCallback(
    (field: SortField) => {
      if (field === sortBy) {
        toggleSortOrder();
        return;
      }
      setSortBy(field);
      // The largest and the newest are what one looks for
      setSortOrder(field === 'name' || field === 'type' ? 'asc' : 'desc');
    },
    [sortBy, setSortBy, setSortOrder, toggleSortOrder],
  );

  return {
    viewMode,
    sortBy,
    sortOrder,
    groupByDate,
    setViewMode,
    setSortBy,
    setSortOrder,
    setGroupByDate,
    toggleSortOrder,
    sortByColumn,
  };
};
