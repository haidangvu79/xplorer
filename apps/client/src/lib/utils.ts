import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { FileEntry, FolderSizeInfo } from '@/lib/tauri-api';
import React from 'react';
import i18n from '@/i18n';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { getFolderColorHex } from '@/lib/folder-colors';
import {
  FolderClosed,
  FolderOpen,
  FileText,
  FileCode,
  Globe,
  FileJson,
  Image as ImageIcon,
  Film,
  Music,
  BookOpen,
  Package,
  Settings,
  File as FileIcon,
  Zap,
  FileSpreadsheet,
  Presentation,
  ArrowDownAZ,
  Calendar,
  HardDrive,
  Tag,
  LayoutGrid,
  Grid3X3,
  Grid2X2,
  LayoutPanelTop,
  List,
  Table,
  FolderTree,
  GalleryHorizontal,
  Columns,
  MessageSquare,
  Star,
  Wrench,
  Clapperboard,
  BarChart3,
  PenLine,
  Laptop,
  Clock,
  Disc,
  SlidersHorizontal,
  Headphones,
  Volume2,
  Mic,
  BookOpenText,
  Search,
  SearchCheck,
  Monitor,
  Pencil,
  Trash2,
  ArrowRight,
  ClipboardList,
  Play,
  Save,
  MessageCircle,
  Link,
  Lock,
  MailOpen,
  ArchiveX,
  CalendarDays,
  Tags,
  ClipboardCopy,
  // Additional icons for extension marketplace
  AlertTriangle,
  Archive,
  Box,
  Braces,
  Cloud,
  Code,
  Database,
  Fingerprint,
  GitBranch,
  Hash,
  Layout,
  Palette,
  Target,
  Terminal,
  Shield,
  Eye,
  Cpu,
  Plug,
  type LucideIcon,
} from 'lucide-react';

export const cn = (...inputs: ClassValue[]) => {
  return twMerge(clsx(inputs));
};

// Helper to create a file icon element
const icon = (Icon: LucideIcon, colorClass: string, inlineColor?: string | null): React.ReactNode =>
  React.createElement(Icon, {
    size: '1em',
    className: `inline-block xp-file-icon ${colorClass}`,
    style: inlineColor ? { color: inlineColor } : undefined,
  });

// File icon mapping utility
export const getFileIcon = (fileEntry: FileEntry): React.ReactNode => {
  if (fileEntry.is_dir) {
    const folderColor = fileEntry.path ? getFolderColorHex(fileEntry.path) : null;
    return icon(FolderClosed, 'xp-file-icon-blue', folderColor);
  }

  const ext = fileEntry.name.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'txt':
    case 'md':
    case 'log':
      return icon(FileText, 'xp-file-icon-muted');
    case 'js':
    case 'ts':
    case 'jsx':
    case 'tsx':
      return icon(FileCode, 'xp-file-icon-yellow');
    case 'py':
    case 'rb':
    case 'go':
    case 'rs':
    case 'java':
    case 'c':
    case 'cpp':
    case 'cs':
      return icon(FileCode, 'xp-file-icon-green');
    case 'html':
    case 'css':
    case 'scss':
    case 'sass':
      return icon(Globe, 'xp-file-icon-orange');
    case 'json':
    case 'xml':
    case 'yaml':
    case 'yml':
    case 'toml':
      return icon(FileJson, 'xp-file-icon-green');
    case 'jpg':
    case 'jpeg':
    case 'png':
    case 'gif':
    case 'svg':
    case 'webp':
    case 'ico':
      return icon(ImageIcon, 'xp-file-icon-purple');
    case 'mp4':
    case 'avi':
    case 'mkv':
    case 'mov':
    case 'webm':
      return icon(Film, 'xp-file-icon-red');
    case 'mp3':
    case 'wav':
    case 'flac':
    case 'ogg':
    case 'aac':
      return icon(Music, 'xp-file-icon-cyan');
    case 'pdf':
      return icon(BookOpen, 'xp-file-icon-red');
    case 'doc':
    case 'docx':
      return icon(FileText, 'xp-file-icon-blue');
    case 'xls':
    case 'xlsx':
    case 'csv':
      return icon(FileSpreadsheet, 'xp-file-icon-green');
    case 'ppt':
    case 'pptx':
      return icon(Presentation, 'xp-file-icon-orange');
    case 'zip':
    case 'rar':
    case '7z':
    case 'tar':
    case 'gz':
    case 'bz2':
      return icon(Package, 'xp-file-icon-orange');
    case 'exe':
    case 'msi':
    case 'dmg':
    case 'app':
      return icon(Settings, 'xp-file-icon-muted');
    case 'sh':
    case 'bash':
    case 'zsh':
    case 'bat':
    case 'cmd':
      return icon(Zap, 'xp-file-icon-yellow');
    case 'chat':
      return icon(MessageSquare, 'xp-file-icon-purple');
    default:
      return icon(FileIcon, 'xp-file-icon-muted');
  }
};

// ── Icon Name Registry ────────────────────────────────────────────────────────
// Maps string icon names to lucide-react components. Used by collections,
// filter presets, tool call icons, and anywhere an icon is stored as a string.

const ICON_REGISTRY: Record<string, LucideIcon> = {
  // File types
  Folder: FolderClosed,
  FolderOpen,
  File: FileIcon,
  FileText,
  FileCode,
  FileJson,
  FileSpreadsheet,
  Image: ImageIcon,
  Film,
  Music,
  Headphones,
  Volume2,
  Mic,
  BookOpen,
  Presentation,
  Package,
  Disc,
  Globe,
  Archive,
  Code,

  // Actions / tools
  Search,
  SearchCheck,
  Pencil,
  PenLine,
  Trash2,
  ArrowRight,
  ClipboardList,
  ClipboardCopy,
  Play,
  Save,
  MessageCircle,
  MessageSquare,
  Monitor,
  Laptop,
  Zap,
  Settings,
  Terminal,
  Eye,
  Cpu,
  Plug,

  // Categories / metadata
  Star,
  Tag,
  Tags,
  Lock,
  Link,
  Calendar,
  CalendarDays,
  Clock,
  BarChart3,
  Clapperboard,
  Wrench,
  SlidersHorizontal,
  MailOpen,
  ArchiveX,
  AlertTriangle,
  Shield,
  Fingerprint,
  Hash,
  Target,
  Database,
  Box,
  Braces,
  Cloud,
  Palette,
  GitBranch,

  // Layout
  LayoutGrid,
  Layout,
  Grid3X3,
  Grid2X2,
  LayoutPanelTop,
  List,
  Table,
  FolderTree,
  GalleryHorizontal,
  Columns,
  HardDrive,
  ArrowDownAZ,
  BookOpenText,
};

/**
 * Render a lucide-react icon by its string name.
 * Falls back to FileIcon when the name is not found in the registry.
 *
 * @param name  The icon name string (e.g. "Folder", "Music", "Star")
 * @param size  Icon size in pixels or CSS units (default: "1em")
 * @param className  Additional CSS classes
 */
/**
 * Convert a kebab-case icon name to PascalCase for registry lookup.
 * e.g. "file-text" → "FileText", "git-branch" → "GitBranch", "alert-triangle" → "AlertTriangle"
 */
const normalizeIconName = (name: string): string => {
  if (name.includes('-')) {
    return name
      .split('-')
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join('');
  }
  return name;
};

export const renderIcon = (
  name: string,
  size: number | string = '1em',
  className?: string,
): React.ReactNode => {
  // Try exact match first, then kebab-case → PascalCase conversion
  const Icon = ICON_REGISTRY[name] ?? ICON_REGISTRY[normalizeIconName(name)] ?? FileIcon;
  return React.createElement(Icon, { size, className: className ?? 'inline-block' });
};

/**
 * Check whether a string is a valid icon name in the registry.
 */
export const isValidIconName = (name: string): boolean => {
  return name in ICON_REGISTRY || normalizeIconName(name) in ICON_REGISTRY;
};

/**
 * All available icon names for use in icon-picker UIs.
 */
export const ICON_NAMES = Object.keys(ICON_REGISTRY);

// Video file extension check
const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mkv', 'avi', 'mov', 'm4v', 'ogv'];
export const isVideoFile = (fileName: string): boolean => {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  return VIDEO_EXTENSIONS.includes(ext);
};

// Audio file extension check
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'wma', 'opus', 'aiff'];
export const isAudioFile = (fileName: string): boolean => {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  return AUDIO_EXTENSIONS.includes(ext);
};

// File size formatting utility
export const formatFileSize = (bytes: number, isCalculating?: boolean): string => {
  if (isCalculating) return 'Calculating...';
  if (!bytes || bytes <= 0 || !isFinite(bytes)) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
};

// Format folder size with additional info
export const formatFolderSize = (
  folderSizeInfo: FolderSizeInfo | null,
  isCalculating?: boolean,
): string => {
  if (isCalculating) return 'Calculating...';
  if (!folderSizeInfo) return '—';

  const sizeStr = formatFileSize(folderSizeInfo.total_size);
  const itemCount = folderSizeInfo.file_count + folderSizeInfo.dir_count;

  if (itemCount === 0) return 'Empty';
  return `${sizeStr} (${itemCount} items)`;
};

// Date formatting utility
export const formatDate = (timestamp: number): string => {
  if (!timestamp || !isFinite(timestamp)) return '—';
  const date = new Date(timestamp * 1000);
  if (isNaN(date.getTime())) return '—';
  return date.toLocaleString();
};

const listDateFormats = new Map<string, Intl.DateTimeFormat>();

/** Short enough for a column: "Dec 18, 2026, 6:32 PM". */
export const formatListDate = (timestamp: number): string => {
  if (!timestamp || !isFinite(timestamp)) return '—';
  const locale = i18n.language || 'en';
  let format = listDateFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
    listDateFormats.set(locale, format);
  }
  return format.format(timestamp * 1000);
};

/** "PDF Document", or "PDF file" where the system has no words for it. */
export const getFileKind = (file: FileEntry): string => {
  if (file.kind) return file.kind;
  if (file.is_dir) return i18n.t('common.folder');
  const ext = /[^.]\.([^.]+)$/.exec(file.name)?.[1];
  return ext
    ? i18n.t('explorer.details.kindOfExtension', { ext: ext.toUpperCase() })
    : i18n.t('common.file');
};

// Natural-sort collator: "file2" before "file10", case-insensitive
const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export type SortField =
  | 'name'
  | 'dateModified'
  | 'dateAdded'
  | 'size'
  | 'dateCreated'
  | 'type'
  | 'extension';

// File sorting utility
export const sortFiles = (
  files: FileEntry[],
  sortBy: SortField,
  sortOrder: 'asc' | 'desc',
): FileEntry[] => {
  return [...files].sort((a, b) => {
    // Always put directories first regardless of sort criteria
    if (a.is_dir && !b.is_dir) return -1;
    if (!a.is_dir && b.is_dir) return 1;

    let comparison: number;

    switch (sortBy) {
      case 'name':
        comparison = naturalCollator.compare(a.name, b.name);
        break;

      case 'dateModified':
        comparison = a.modified - b.modified;
        break;

      case 'dateAdded':
        comparison = getFileDate(a, 'added') - getFileDate(b, 'added');
        break;

      case 'size': {
        const aExt = a as FileEntry & { folder_size?: { total_size: number } };
        const bExt = b as FileEntry & { folder_size?: { total_size: number } };
        const aSize = a.is_dir && aExt.folder_size ? aExt.folder_size.total_size : a.size;
        const bSize = b.is_dir && bExt.folder_size ? bExt.folder_size.total_size : b.size;
        comparison = aSize - bSize;
        break;
      }

      case 'dateCreated': {
        const aCreated = (a as FileEntry & { created?: number }).created ?? a.modified;
        const bCreated = (b as FileEntry & { created?: number }).created ?? b.modified;
        comparison = aCreated - bCreated || a.modified - b.modified;
        break;
      }

      case 'type': {
        const aType = a.kind || a.file_type || '';
        const bType = b.kind || b.file_type || '';
        comparison = naturalCollator.compare(aType, bType);
        if (comparison === 0) {
          comparison = naturalCollator.compare(a.name, b.name);
        }
        break;
      }

      case 'extension': {
        const aExt = a.name.includes('.') ? a.name.split('.').pop()?.toLowerCase() || '' : '';
        const bExt = b.name.includes('.') ? b.name.split('.').pop()?.toLowerCase() || '' : '';
        comparison = naturalCollator.compare(aExt, bExt);
        if (comparison === 0) {
          comparison = naturalCollator.compare(a.name, b.name);
        }
        break;
      }

      default:
        comparison = naturalCollator.compare(a.name, b.name);
    }

    return sortOrder === 'desc' ? -comparison : comparison;
  });
};

// ── The date a list shows and groups by ─────────────────────────────────────

export type DateField = 'added' | 'modified';

/**
 * Which date matters in this list. A download keeps the date its author gave it,
 * so the day it arrived says more, unless the user sorts by the other one.
 */
export const getDateField = (files: FileEntry[], sortBy?: SortField): DateField =>
  sortBy !== 'dateModified' && files.some((f) => f.added) ? 'added' : 'modified';

export const getFileDate = (file: FileEntry, field: DateField): number =>
  (field === 'added' ? file.added : undefined) ?? file.modified;

// ── Date-based file grouping (like the Finder) ──────────────────────────────

const DAY_MS = 86_400_000;

/** Name of the group, and its place among the others: the newest is first. */
export const getDateGroup = (timestamp: number): { rank: number; group: string } => {
  if (!timestamp) return { rank: Infinity, group: i18n.t('explorer.dateGroup.none') };
  const now = new Date();
  const date = new Date(timestamp * 1000);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  if (date.getTime() >= today) return { rank: 0, group: i18n.t('explorer.dateGroup.today') };
  if (date.getTime() >= today - DAY_MS) {
    return { rank: 1, group: i18n.t('explorer.dateGroup.yesterday') };
  }
  if (date.getTime() >= today - 7 * DAY_MS) {
    return { rank: 2, group: i18n.t('explorer.dateGroup.previous7Days') };
  }
  if (date.getTime() >= today - 30 * DAY_MS) {
    return { rank: 3, group: i18n.t('explorer.dateGroup.previous30Days') };
  }
  const years = now.getFullYear() - date.getFullYear();
  if (years === 0) {
    return {
      rank: 4 + now.getMonth() - date.getMonth(),
      group: date.toLocaleDateString(i18n.language, { month: 'long' }),
    };
  }
  return { rank: 100 + years, group: String(date.getFullYear()) };
};

export interface FileGroup {
  group: string;
  files: FileEntry[];
}

/** Files keep their order within a group. */
export const groupFilesByDate = (
  files: FileEntry[],
  field: DateField = 'modified',
): FileGroup[] => {
  const groups = new Map<number, FileGroup>();
  for (const file of files) {
    const { rank, group } = getDateGroup(getFileDate(file, field));
    const known = groups.get(rank);
    if (known) known.files.push(file);
    else groups.set(rank, { group, files: [file] });
  }
  return [...groups].sort(([a], [b]) => a - b).map(([, group]) => group);
};

// Built-in themes. The colours here only feed the swatches in theme pickers;
// what the app shows comes from index.css.
export interface ThemeDef {
  name: string;
  primary: string;
  bg: string;
  surface: string;
  text: string;
}

export const DEFAULT_THEME = 'system';

export const themes: Record<string, ThemeDef> = {
  system: {
    name: 'System',
    primary: '#8f8f8f',
    bg: '#ffffff',
    surface: '#f7f7f7',
    text: '#1a1a1a',
  },
  light: {
    name: 'Light',
    primary: '#e5e5e5',
    bg: '#ffffff',
    surface: '#f7f7f7',
    text: '#1a1a1a',
  },
  dark: {
    name: 'Dark',
    primary: '#1f1f1f',
    bg: '#1f1f1f',
    surface: '#191919',
    text: '#ededed',
  },
  glass: {
    name: 'Xplorer Glass',
    primary: '#6366f1',
    bg: 'transparent',
    surface: 'rgba(255,255,255,0.06)',
    text: 'rgba(255,255,255,0.92)',
  },
};

// Helper to create a config icon
const cfgIcon = (Icon: LucideIcon): React.ReactNode =>
  React.createElement(Icon, { size: '1em', className: 'inline-block' });

// Sort options configuration
export const sortOptions: Record<
  SortField,
  { id: SortField; name: string; icon: React.ReactNode }
> = {
  name: { id: 'name', name: 'Name', icon: cfgIcon(ArrowDownAZ) },
  dateModified: { id: 'dateModified', name: 'Date Modified', icon: cfgIcon(Calendar) },
  dateAdded: { id: 'dateAdded', name: 'Date Added', icon: cfgIcon(Calendar) },
  dateCreated: { id: 'dateCreated', name: 'Date Created', icon: cfgIcon(Calendar) },
  size: { id: 'size', name: 'Size', icon: cfgIcon(HardDrive) },
  type: { id: 'type', name: 'Type', icon: cfgIcon(Tag) },
  extension: { id: 'extension', name: 'Extension', icon: cfgIcon(FileText) },
};

/** The list has all the columns the separate "details" view once had. */
export const normalizeViewMode = (mode: string): string => (mode === 'details' ? 'list' : mode);

// View modes configuration
export const viewModes = {
  large: { id: 'large', name: 'Large Icons', icon: cfgIcon(LayoutGrid) },
  medium: { id: 'medium', name: 'Medium Icons', icon: cfgIcon(Grid3X3) },
  small: { id: 'small', name: 'Small Icons', icon: cfgIcon(Grid2X2) },
  tiles: { id: 'tiles', name: 'Tiles', icon: cfgIcon(LayoutPanelTop) },
  content: { id: 'content', name: 'Content View', icon: cfgIcon(FileText) },
  list: { id: 'list', name: 'List View', icon: cfgIcon(List) },
  tree: { id: 'tree', name: 'Tree View', icon: cfgIcon(FolderTree) },
  gallery: { id: 'gallery', name: 'Gallery', icon: cfgIcon(GalleryHorizontal) },
  column: { id: 'column', name: 'Column View', icon: cfgIcon(Columns) },
};

// Font size utility functions
export const applyFontSize = (size: 'small' | 'medium' | 'large' | 'xl') => {
  const root = document.documentElement;
  root.classList.remove(
    'text-scale-small',
    'text-scale-medium',
    'text-scale-large',
    'text-scale-xl',
  );
  root.classList.add(`text-scale-${size}`);
  localStorage.setItem(STORAGE_KEYS.FONT_SIZE, size);
};

export const loadFontSize = () => {
  const saved = localStorage.getItem(STORAGE_KEYS.FONT_SIZE) as
    | 'small'
    | 'medium'
    | 'large'
    | 'xl'
    | null;
  applyFontSize(saved || 'medium');
};

// ── Custom Theme support ─────────────────────────────────────────────────────

export interface CustomThemeColors {
  name: string;
  background: string;
  backgroundSecondary: string;
  text: string;
  textSecondary: string;
  accent: string;
  accentHover: string;
  border: string;
  surface: string;
  surfaceHover: string;
  sidebarBg: string;
  success: string;
  warning: string;
  error: string;
}

const CUSTOM_THEMES_KEY = STORAGE_KEYS.CUSTOM_THEMES;

export const loadCustomThemes = (): Record<string, CustomThemeColors> => {
  try {
    const raw = localStorage.getItem(CUSTOM_THEMES_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, CustomThemeColors>;
  } catch {
    return {};
  }
};

export const saveCustomThemes = (themes: Record<string, CustomThemeColors>): void => {
  try {
    localStorage.setItem(CUSTOM_THEMES_KEY, JSON.stringify(themes));
  } catch {
    // storage full or unavailable
  }
};

export const slugifyThemeName = (name: string): string => {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
};

export const applyCustomThemeVars = (theme: CustomThemeColors): void => {
  const root = document.documentElement;
  root.style.setProperty('--xp-bg', theme.background);
  root.style.setProperty('--xp-bg-secondary', theme.backgroundSecondary);
  root.style.setProperty('--xp-text', theme.text);
  root.style.setProperty('--xp-text-secondary', theme.textSecondary);
  root.style.setProperty('--xp-blue', theme.accent);
  root.style.setProperty('--xp-accent', theme.accent);
  root.style.setProperty('--xp-accent-hover', theme.accentHover);
  root.style.setProperty('--xp-border', theme.border);
  root.style.setProperty('--xp-surface', theme.surface);
  root.style.setProperty('--xp-surface-light', theme.surfaceHover);
  root.style.setProperty('--xp-sidebar-bg', theme.sidebarBg);
  root.style.setProperty('--xp-green', theme.success);
  root.style.setProperty('--xp-yellow', theme.warning);
  root.style.setProperty('--xp-red', theme.error);
};

const DARK_QUERY = '(prefers-color-scheme: dark)';

const systemPrefersDark = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches;

/** The theme class to use for a theme key: `system` becomes `light` or `dark`. */
export const resolveTheme = (themeKey: string): string => {
  if (themeKey !== DEFAULT_THEME) return themeKey;
  return systemPrefersDark() ? 'dark' : 'light';
};

/** Calls `onChange` when macOS switches between light and dark. */
export const watchSystemTheme = (onChange: () => void): (() => void) => {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

const INLINE_THEME_VARS = ['--xp-bg', '--xp-bg-gradient', '--xp-surface', '--xp-text', '--xp-blue'];

// Works for built-in and extension themes: colours come from the .theme-{key} class.
export const applyTheme = (themeKey: string) => {
  const root = document.documentElement;
  [...root.classList]
    .filter((cls) => cls.startsWith('theme-'))
    .forEach((cls) => root.classList.remove(cls));
  root.classList.add(`theme-${resolveTheme(themeKey)}`);
  // Older versions set these inline, where they would win over the class.
  INLINE_THEME_VARS.forEach((name) => root.style.removeProperty(name));
};
