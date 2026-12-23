import { STORAGE_KEYS } from '@/lib/storage-keys';
import { applyTheme, loadFontSize, watchSystemTheme, DEFAULT_THEME } from '@/lib/utils';

/** Raise when stored UI state needs a one-time change; see `migrateUiState`. */
const UI_STATE_VERSION = 3;

type UiState = Record<string, unknown>;

const readUiState = (): UiState => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEYS.UI_STATE) ?? '{}');
    return typeof parsed === 'object' && parsed !== null ? (parsed as UiState) : {};
  } catch {
    return {};
  }
};

const patchUiState = (patch: UiState): void => {
  try {
    localStorage.setItem(STORAGE_KEYS.UI_STATE, JSON.stringify({ ...readUiState(), ...patch }));
  } catch (e) {
    console.warn('Failed to save UI state:', e);
  }
};

export const loadSavedTheme = (): string => {
  const { theme } = readUiState();
  return typeof theme === 'string' && theme !== '' ? theme : DEFAULT_THEME;
};

export const saveTheme = (theme: string): void => {
  patchUiState({ theme });
  applyTheme(theme);
};

export const COLOR_ICONS_CLASS = 'color-icons';

export const applyColoredFileIcons = (enabled: boolean): void => {
  document.documentElement.classList.toggle(COLOR_ICONS_CLASS, enabled);
};

export const loadColoredFileIcons = (): boolean => {
  const { coloredFileIcons } = readUiState();
  return coloredFileIcons !== false;
};

export const saveColoredFileIcons = (enabled: boolean): void => {
  patchUiState({ coloredFileIcons: enabled });
  applyColoredFileIcons(enabled);
};

/** Fired on `window` when the advanced features switch changes. */
export const ADVANCED_FEATURES_EVENT = 'xplorer:advanced-features-changed';

/**
 * AI, agents, terminal, developer details and extension panels stay hidden
 * until the user turns this on. Off unless saved as on, for existing users too.
 */
export const loadAdvancedFeatures = (): boolean => readUiState().advancedFeatures === true;

export const saveAdvancedFeatures = (enabled: boolean): void => {
  patchUiState({ advancedFeatures: enabled });
  window.dispatchEvent(new Event(ADVANCED_FEATURES_EVENT));
};

export interface SidebarOptionalSections {
  recent: boolean;
  collections: boolean;
  fileTree: boolean;
}

/** Fired on `window` when the optional sidebar section switches change. */
export const SIDEBAR_OPTIONAL_SECTIONS_EVENT = 'xplorer:sidebar-optional-sections-changed';

/**
 * Optional sidebar sections (Recent, Collections, Folder tree) stay hidden
 * until the user turns them on in Settings.
 */
export const loadSidebarOptionalSections = (): SidebarOptionalSections => {
  const raw = readUiState().sidebarOptionalSections;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { recent: false, collections: false, fileTree: false };
  }
  const obj = raw as Record<string, unknown>;
  return {
    recent: obj.recent === true,
    collections: obj.collections === true,
    fileTree: obj.fileTree === true,
  };
};

export const saveSidebarOptionalSections = (value: SidebarOptionalSections): void => {
  patchUiState({
    sidebarOptionalSections: {
      recent: value.recent === true,
      collections: value.collections === true,
      fileTree: value.fileTree === true,
    },
  });
  window.dispatchEvent(new Event(SIDEBAR_OPTIONAL_SECTIONS_EVENT));
};

/** Right panels shown with advanced features off; every other panel is advanced. */
const BASIC_RIGHT_PANELS: ReadonlySet<string> = new Set(['preview', 'tokenizer']);

/** Bottom panel tabs shown with advanced features off; terminal, agents and extension tabs are advanced. */
const BASIC_BOTTOM_TABS: ReadonlySet<string> = new Set([
  'activity-log',
  'notifications',
  'clipboard',
  'changes',
  'properties',
]);

export const isAdvancedRightPanel = (id: string): boolean => !BASIC_RIGHT_PANELS.has(id);

export const isAdvancedBottomTab = (id: string): boolean => !BASIC_BOTTOM_TABS.has(id);

/** Applies the saved coloured file icon preference before the first render. */
export const startColoredFileIcons = (): void => {
  applyColoredFileIcons(loadColoredFileIcons());
};

interface AccessibilityPrefs {
  reducedMotion?: boolean;
  enhancedFocus?: boolean;
  highContrast?: boolean;
}

export const applyAccessibility = (prefs: AccessibilityPrefs): void => {
  const { classList } = document.documentElement;
  classList.toggle('reduce-motion', prefs.reducedMotion === true);
  classList.toggle('enhanced-focus', prefs.enhancedFocus === true);
  classList.toggle('high-contrast', prefs.highContrast === true);
};

/** Applies the saved font size and accessibility options before the first render. */
export const startDisplaySettings = (): void => {
  loadFontSize();
  try {
    applyAccessibility(JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) ?? '{}') ?? {});
  } catch {
    applyAccessibility({});
  }
};

/** Applies the saved theme and keeps following macOS while it is `system`. */
export const startTheme = (): void => {
  applyTheme(loadSavedTheme());
  watchSystemTheme(() => applyTheme(loadSavedTheme()));
};

/**
 * Moves state saved by the old layout to the new defaults, once. Glass and an
 * open right panel used to be saved automatically, so they were not choices.
 */
export const migrateUiState = (): void => {
  const state = readUiState();
  const version = typeof state.version === 'number' ? state.version : 0;
  if (version >= UI_STATE_VERSION) return;
  // 3: file icons were redrawn and are coloured unless switched off again
  patchUiState({ version: UI_STATE_VERSION, coloredFileIcons: undefined });
  if (version >= 2) return;
  patchUiState({
    rightSidebarCollapsed: true,
    ...(state.theme === 'glass' ? { theme: DEFAULT_THEME } : {}),
  });
  try {
    localStorage.removeItem(STORAGE_KEYS.SIDEBAR_SECTIONS);
    localStorage.removeItem(STORAGE_KEYS.SIDEBAR_HEIGHTS);
  } catch {
    /* storage unavailable: defaults apply anyway */
  }
};
