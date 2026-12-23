import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { FileEntry, FolderSizeInfo } from '@/lib/tauri-api';

// The global setup.ts mocks @/lib/utils. We need to unmock it so we can test
// the real implementation. We still need lucide-react mocked (done in setup.ts).
vi.unmock('@/lib/utils');

import {
  cn,
  getFileIcon,
  isVideoFile,
  isAudioFile,
  formatFileSize,
  formatFolderSize,
  formatDate,
  sortFiles,
  formatListDate,
  getDateField,
  getFileKind,
  normalizeViewMode,
  groupFilesByDate,
  themes,
  slugifyThemeName,
  loadCustomThemes,
  saveCustomThemes,
  applyFontSize,
  loadFontSize,
  applyTheme,
  applyCustomThemeVars,
  type CustomThemeColors,
  type SortField,
} from '@/lib/utils';

// ── localStorage + document mocks ─────────────────────────────────────────

const store: Record<string, string> = {};

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
  vi.stubGlobal('localStorage', {
    getItem: vi.fn((key: string) => store[key] ?? null),
    setItem: vi.fn((key: string, val: string) => {
      store[key] = val;
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key];
    }),
    clear: vi.fn(),
  });

  // Reset document.documentElement mock classes and styles
  const classList = new Set<string>();
  vi.stubGlobal('document', {
    documentElement: {
      classList: {
        add: vi.fn((cls: string) => classList.add(cls)),
        remove: vi.fn((cls: string) => classList.delete(cls)),
        forEach: vi.fn((fn: (cls: string) => void) => classList.forEach(fn)),
        contains: vi.fn((cls: string) => classList.has(cls)),
        [Symbol.iterator]: () => classList.values(),
      },
      style: {
        setProperty: vi.fn(),
        removeProperty: vi.fn(),
      },
    },
  });
});

// ── Helper ────────────────────────────────────────────────────────────────

const makeFile = (overrides: Partial<FileEntry> = {}): FileEntry => {
  return {
    name: 'test.txt',
    path: '/home/user/test.txt',
    size: 1024,
    is_dir: false,
    modified: 1700000000,
    file_type: 'text/plain',
    ...overrides,
  };
};

// ── cn ────────────────────────────────────────────────────────────────────

describe('cn', () => {
  it('merges class names', () => {
    expect(cn('foo', 'bar')).toBe('foo bar');
  });

  it('handles conditional classes', () => {
    const isHidden = false;
    expect(cn('base', isHidden && 'hidden', 'visible')).toBe('base visible');
  });

  it('deduplicates Tailwind classes via twMerge', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4');
  });

  it('handles empty input', () => {
    expect(cn()).toBe('');
  });

  it('handles undefined and null', () => {
    expect(cn('a', undefined, null, 'b')).toBe('a b');
  });
});

// ── isVideoFile ───────────────────────────────────────────────────────────

describe('isVideoFile', () => {
  it('returns true for video extensions', () => {
    expect(isVideoFile('movie.mp4')).toBe(true);
    expect(isVideoFile('clip.webm')).toBe(true);
    expect(isVideoFile('film.mkv')).toBe(true);
    expect(isVideoFile('vid.avi')).toBe(true);
    expect(isVideoFile('screen.mov')).toBe(true);
    expect(isVideoFile('video.m4v')).toBe(true);
    expect(isVideoFile('stream.ogv')).toBe(true);
  });

  it('returns false for non-video extensions', () => {
    expect(isVideoFile('song.mp3')).toBe(false);
    expect(isVideoFile('doc.pdf')).toBe(false);
    expect(isVideoFile('image.png')).toBe(false);
  });

  it('is case-insensitive', () => {
    expect(isVideoFile('MOVIE.MP4')).toBe(true);
    expect(isVideoFile('Video.MKV')).toBe(true);
  });

  it('returns false for file without extension', () => {
    expect(isVideoFile('noext')).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(isVideoFile('')).toBe(false);
  });
});

// ── isAudioFile ───────────────────────────────────────────────────────────

describe('isAudioFile', () => {
  it('returns true for audio extensions', () => {
    expect(isAudioFile('song.mp3')).toBe(true);
    expect(isAudioFile('sound.wav')).toBe(true);
    expect(isAudioFile('track.ogg')).toBe(true);
    expect(isAudioFile('music.flac')).toBe(true);
    expect(isAudioFile('audio.m4a')).toBe(true);
    expect(isAudioFile('clip.aac')).toBe(true);
    expect(isAudioFile('old.wma')).toBe(true);
    expect(isAudioFile('voice.opus')).toBe(true);
    expect(isAudioFile('lossless.aiff')).toBe(true);
  });

  it('returns false for non-audio extensions', () => {
    expect(isAudioFile('video.mp4')).toBe(false);
    expect(isAudioFile('doc.txt')).toBe(false);
  });

  it('is case-insensitive', () => {
    expect(isAudioFile('SONG.MP3')).toBe(true);
  });

  it('returns false for empty string', () => {
    expect(isAudioFile('')).toBe(false);
  });
});

// ── formatFileSize ────────────────────────────────────────────────────────

describe('formatFileSize', () => {
  it('returns "Calculating..." when isCalculating is true', () => {
    expect(formatFileSize(1000, true)).toBe('Calculating...');
  });

  it('returns "0 B" for 0 bytes', () => {
    expect(formatFileSize(0)).toBe('0 B');
  });

  it('returns "0 B" for negative values', () => {
    expect(formatFileSize(-100)).toBe('0 B');
  });

  it('returns "0 B" for NaN', () => {
    expect(formatFileSize(NaN)).toBe('0 B');
  });

  it('returns "0 B" for Infinity', () => {
    expect(formatFileSize(Infinity)).toBe('0 B');
  });

  it('formats bytes correctly', () => {
    expect(formatFileSize(500)).toBe('500 B');
  });

  it('formats kilobytes correctly', () => {
    expect(formatFileSize(1024)).toBe('1 KB');
    expect(formatFileSize(1536)).toBe('1.5 KB');
  });

  it('formats megabytes correctly', () => {
    expect(formatFileSize(1048576)).toBe('1 MB');
  });

  it('formats gigabytes correctly', () => {
    expect(formatFileSize(1073741824)).toBe('1 GB');
  });

  it('formats terabytes correctly', () => {
    expect(formatFileSize(1099511627776)).toBe('1 TB');
  });
});

// ── formatFolderSize ──────────────────────────────────────────────────────

describe('formatFolderSize', () => {
  it('returns "Calculating..." when isCalculating is true', () => {
    expect(formatFolderSize(null, true)).toBe('Calculating...');
  });

  it('returns em-dash for null info', () => {
    expect(formatFolderSize(null)).toBe('\u2014');
  });

  it('returns "Empty" for zero items', () => {
    const info: FolderSizeInfo = { total_size: 0, file_count: 0, dir_count: 0 };
    expect(formatFolderSize(info)).toBe('Empty');
  });

  it('formats size with item count', () => {
    const info: FolderSizeInfo = { total_size: 2048, file_count: 3, dir_count: 1 };
    expect(formatFolderSize(info)).toBe('2 KB (4 items)');
  });
});

// ── formatDate ────────────────────────────────────────────────────────────

describe('formatDate', () => {
  it('returns em-dash for 0 timestamp', () => {
    expect(formatDate(0)).toBe('\u2014');
  });

  it('returns em-dash for NaN', () => {
    expect(formatDate(NaN)).toBe('\u2014');
  });

  it('returns em-dash for Infinity', () => {
    expect(formatDate(Infinity)).toBe('\u2014');
  });

  it('returns a formatted date string for valid timestamp', () => {
    const result = formatDate(1700000000);
    expect(result).not.toBe('\u2014');
    expect(result.length).toBeGreaterThan(0);
  });
});

// ── sortFiles ─────────────────────────────────────────────────────────────

describe('sortFiles', () => {
  const dirA = makeFile({ name: 'alpha', is_dir: true, size: 0, modified: 1000 });
  const fileB = makeFile({
    name: 'beta.txt',
    is_dir: false,
    size: 200,
    modified: 2000,
    file_type: 'text/plain',
  });
  const fileC = makeFile({
    name: 'charlie.js',
    is_dir: false,
    size: 100,
    modified: 3000,
    file_type: 'application/javascript',
  });

  it('always puts directories first', () => {
    const sorted = sortFiles([fileB, dirA, fileC], 'name', 'asc');
    expect(sorted[0].name).toBe('alpha');
    expect(sorted[0].is_dir).toBe(true);
  });

  it('sorts by name ascending', () => {
    const sorted = sortFiles([fileC, fileB], 'name', 'asc');
    expect(sorted.map((f) => f.name)).toEqual(['beta.txt', 'charlie.js']);
  });

  it('sorts by name descending', () => {
    const sorted = sortFiles([fileB, fileC], 'name', 'desc');
    expect(sorted.map((f) => f.name)).toEqual(['charlie.js', 'beta.txt']);
  });

  it('sorts by dateModified ascending', () => {
    const sorted = sortFiles([fileC, fileB], 'dateModified', 'asc');
    expect(sorted[0].name).toBe('beta.txt');
  });

  it('sorts by size ascending', () => {
    const sorted = sortFiles([fileB, fileC], 'size', 'asc');
    expect(sorted[0].name).toBe('charlie.js');
  });

  it('sorts by type ascending', () => {
    const sorted = sortFiles([fileB, fileC], 'type', 'asc');
    expect(sorted[0].file_type).toBe('application/javascript');
  });

  it('sorts by extension ascending', () => {
    const sorted = sortFiles([fileB, fileC], 'extension', 'asc');
    expect(sorted[0].name).toBe('charlie.js');
  });

  it('does not mutate the original array', () => {
    const original = [fileC, fileB];
    const sorted = sortFiles(original, 'name', 'asc');
    expect(original[0].name).toBe('charlie.js');
    expect(sorted[0].name).toBe('beta.txt');
  });

  it('uses natural sort (numeric awareness)', () => {
    const f2 = makeFile({ name: 'file2.txt' });
    const f10 = makeFile({ name: 'file10.txt' });
    const sorted = sortFiles([f10, f2], 'name', 'asc');
    expect(sorted[0].name).toBe('file2.txt');
    expect(sorted[1].name).toBe('file10.txt');
  });

  it('falls back to name sort for unknown sortBy', () => {
    const sorted = sortFiles([fileC, fileB], 'unknown' as SortField, 'asc');
    expect(sorted[0].name).toBe('beta.txt');
  });

  it('handles empty array', () => {
    expect(sortFiles([], 'name', 'asc')).toEqual([]);
  });

  it('handles single-element array', () => {
    const sorted = sortFiles([fileB], 'name', 'asc');
    expect(sorted).toHaveLength(1);
  });
});

// ── Dates in lists ────────────────────────────────────────────────────────

const at = (date: string) => new Date(date).getTime() / 1000;

describe('groupFilesByDate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T10:00:00'));
  });
  afterEach(() => vi.useRealTimers());

  const dates = [
    ['2019-05-01T10:00:00', '2019'],
    ['2025-12-31T10:00:00', '2025'],
    ['2026-02-10T10:00:00', 'February'],
    ['2026-11-22T10:00:00', 'November'],
    ['2026-11-24T10:00:00', 'Previous 30 Days'],
    ['2026-12-16T10:00:00', 'Previous 7 Days'],
    ['2026-12-22T00:00:00', 'Yesterday'],
    ['2026-12-23T00:00:00', 'Today'],
  ];

  it('makes the groups of the Finder, the newest first', () => {
    const files = dates.map(([date]) => makeFile({ name: date, modified: at(date) }));
    const groups = groupFilesByDate(files);
    expect(groups.map((g) => g.group)).toEqual(dates.map(([, group]) => group).reverse());
    expect(groups.every((g) => g.files.length === 1)).toBe(true);
  });

  it('keeps the order of the files, and puts those without a date last', () => {
    const files = [
      makeFile({ name: 'none', modified: 0 }),
      makeFile({ name: 'b', modified: at('2026-12-23T08:00:00') }),
      makeFile({ name: 'a', modified: at('2026-12-23T09:00:00') }),
    ];
    expect(groupFilesByDate(files).map((g) => g.files.map((f) => f.name))).toEqual([
      ['b', 'a'],
      ['none'],
    ]);
    expect(groupFilesByDate([])).toEqual([]);
  });

  it('goes by the day a file came when asked to', () => {
    const file = makeFile({
      modified: at('2019-05-01T10:00:00'),
      added: at('2026-12-22T10:00:00'),
    });
    expect(groupFilesByDate([file], 'added')[0].group).toBe('Yesterday');
    expect(groupFilesByDate([file])[0].group).toBe('2019');
  });
});

describe('dates and kinds in lists', () => {
  it('shows the day a file came, unless it is unknown or not what is sorted by', () => {
    const known = [makeFile({ added: 5 }), makeFile({})];
    expect(getDateField(known, 'size')).toBe('added');
    expect(getDateField(known, 'dateModified')).toBe('modified');
    expect(getDateField([makeFile({})], 'size')).toBe('modified');
  });

  it('sorts by the day a file came', () => {
    const files = [
      makeFile({ name: 'old', modified: 9, added: 1 }),
      makeFile({ name: 'unknown', modified: 2 }),
      makeFile({ name: 'new', modified: 1, added: 3 }),
    ];
    const names = sortFiles(files, 'dateAdded', 'desc').map((f) => f.name);
    expect(names).toEqual(['new', 'unknown', 'old']);
  });

  it('names the kind like the system, or by the extension', () => {
    expect(getFileKind(makeFile({ name: 'a.pdf', kind: 'PDF Document' }))).toBe('PDF Document');
    expect(getFileKind(makeFile({ name: 'a.xyz' }))).toBe('XYZ file');
    expect(getFileKind(makeFile({ name: '.gitignore' }))).toBe('File');
    expect(getFileKind(makeFile({ name: 'a.b', is_dir: true }))).toBe('Folder');
  });

  it('writes dates short', () => {
    expect(formatListDate(at('2026-12-18T18:32:10'))).toMatch(/^Dec 18, 2026, 6:32\sPM$/);
    expect(formatListDate(0)).toBe('—');
  });

  it('opens the former details view as a list', () => {
    expect(normalizeViewMode('details')).toBe('list');
    expect(normalizeViewMode('medium')).toBe('medium');
  });
});

// ── themes ────────────────────────────────────────────────────────────────

describe('themes', () => {
  it('has glass and light themes', () => {
    expect(themes).toHaveProperty('glass');
    expect(themes).toHaveProperty('light');
  });

  it('glass theme has expected structure', () => {
    expect(themes.glass.name).toBe('Xplorer Glass');
    expect(themes.glass.primary).toBeTruthy();
    expect(themes.glass.bg).toBeDefined();
    expect(themes.glass.surface).toBeDefined();
    expect(themes.glass.text).toBeDefined();
  });
});

// ── slugifyThemeName ──────────────────────────────────────────────────────

describe('slugifyThemeName', () => {
  it('converts to lowercase kebab-case', () => {
    expect(slugifyThemeName('My Custom Theme')).toBe('my-custom-theme');
  });

  it('strips leading/trailing hyphens', () => {
    expect(slugifyThemeName('--test--')).toBe('test');
  });

  it('replaces special characters', () => {
    expect(slugifyThemeName('Theme @#$ Name!')).toBe('theme-name');
  });

  it('handles empty string', () => {
    expect(slugifyThemeName('')).toBe('');
  });

  it('handles whitespace-only string', () => {
    expect(slugifyThemeName('   ')).toBe('');
  });

  it('collapses multiple non-alphanumeric chars', () => {
    expect(slugifyThemeName('a   b   c')).toBe('a-b-c');
  });
});

// ── loadCustomThemes / saveCustomThemes ───────────────────────────────────

describe('loadCustomThemes', () => {
  it('returns empty object when no themes stored', () => {
    expect(loadCustomThemes()).toEqual({});
  });

  it('returns parsed themes from localStorage', () => {
    const data = { 'my-theme': { name: 'My Theme' } };
    store['xplorer:custom-themes'] = JSON.stringify(data);
    expect(loadCustomThemes()).toEqual(data);
  });

  it('returns empty object for corrupted JSON', () => {
    store['xplorer:custom-themes'] = 'not json!';
    expect(loadCustomThemes()).toEqual({});
  });
});

describe('saveCustomThemes', () => {
  it('persists themes to localStorage', () => {
    const data = {
      'my-theme': { name: 'My Theme' },
    } as unknown as Record<string, CustomThemeColors>;
    saveCustomThemes(data);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      'xplorer:custom-themes',
      JSON.stringify(data),
    );
  });
});

// ── applyFontSize / loadFontSize ──────────────────────────────────────────

describe('applyFontSize', () => {
  it('removes old font classes and adds the new one', () => {
    applyFontSize('large');

    const root = document.documentElement;
    expect(root.classList.remove).toHaveBeenCalledWith(
      'text-scale-small',
      'text-scale-medium',
      'text-scale-large',
      'text-scale-xl',
    );
    expect(root.classList.add).toHaveBeenCalledWith('text-scale-large');
  });

  it('saves the font size to localStorage', () => {
    applyFontSize('small');
    expect(localStorage.setItem).toHaveBeenCalledWith('xplorer:font-size', 'small');
  });
});

describe('loadFontSize', () => {
  it('loads saved font size from localStorage', () => {
    store['xplorer:font-size'] = 'xl';
    loadFontSize();
    expect(document.documentElement.classList.add).toHaveBeenCalledWith('text-scale-xl');
  });

  it('defaults to medium when no saved size exists', () => {
    loadFontSize();
    expect(document.documentElement.classList.add).toHaveBeenCalledWith('text-scale-medium');
  });
});

// ── applyTheme ────────────────────────────────────────────────────────────

describe('applyTheme', () => {
  it('adds the theme class to document root', () => {
    applyTheme('glass');
    expect(document.documentElement.classList.add).toHaveBeenCalledWith('theme-glass');
  });

  it('replaces the previous theme class', () => {
    applyTheme('glass');
    applyTheme('dracula');
    expect(document.documentElement.classList.contains('theme-dracula')).toBe(true);
    expect(document.documentElement.classList.contains('theme-glass')).toBe(false);
  });

  it('leaves colours to the class and clears inline ones from older versions', () => {
    applyTheme('glass');
    expect(document.documentElement.style.setProperty).not.toHaveBeenCalled();
    expect(document.documentElement.style.removeProperty).toHaveBeenCalledWith('--xp-bg');
  });

  it.each([
    [true, 'theme-dark'],
    [false, 'theme-light'],
  ])('system theme follows macOS (dark: %s)', (matches, expected) => {
    vi.stubGlobal('matchMedia', () => ({ matches }));
    applyTheme('system');
    expect(document.documentElement.classList.add).toHaveBeenCalledWith(expected);
  });
});

// ── applyCustomThemeVars ──────────────────────────────────────────────────

describe('applyCustomThemeVars', () => {
  it('sets all expected CSS custom properties', () => {
    const theme: CustomThemeColors = {
      name: 'Test Theme',
      background: '#000',
      backgroundSecondary: '#111',
      text: '#fff',
      textSecondary: '#ccc',
      accent: '#00f',
      accentHover: '#33f',
      border: '#333',
      surface: '#222',
      surfaceHover: '#444',
      sidebarBg: '#1a1a1a',
      success: '#0f0',
      warning: '#ff0',
      error: '#f00',
    };

    applyCustomThemeVars(theme);

    const setProperty = document.documentElement.style.setProperty;
    expect(setProperty).toHaveBeenCalledWith('--xp-bg', '#000');
    expect(setProperty).toHaveBeenCalledWith('--xp-bg-secondary', '#111');
    expect(setProperty).toHaveBeenCalledWith('--xp-text', '#fff');
    expect(setProperty).toHaveBeenCalledWith('--xp-text-secondary', '#ccc');
    expect(setProperty).toHaveBeenCalledWith('--xp-blue', '#00f');
    expect(setProperty).toHaveBeenCalledWith('--xp-accent', '#00f');
    expect(setProperty).toHaveBeenCalledWith('--xp-accent-hover', '#33f');
    expect(setProperty).toHaveBeenCalledWith('--xp-border', '#333');
    expect(setProperty).toHaveBeenCalledWith('--xp-surface', '#222');
    expect(setProperty).toHaveBeenCalledWith('--xp-surface-light', '#444');
    expect(setProperty).toHaveBeenCalledWith('--xp-sidebar-bg', '#1a1a1a');
    expect(setProperty).toHaveBeenCalledWith('--xp-green', '#0f0');
    expect(setProperty).toHaveBeenCalledWith('--xp-yellow', '#ff0');
    expect(setProperty).toHaveBeenCalledWith('--xp-red', '#f00');
  });
});

// ── getFileIcon ───────────────────────────────────────────────────────────

describe('getFileIcon', () => {
  const getIconProps = (entry: FileEntry): { className?: string; style?: React.CSSProperties } => {
    const el = getFileIcon(entry);
    expect(React.isValidElement(el)).toBe(true);
    return (el as React.ReactElement<{ className?: string; style?: React.CSSProperties }>).props;
  };

  it('adds xp-file-icon marker and type colour class for files and folders', () => {
    const dirProps = getIconProps(makeFile({ name: 'docs', path: '/docs', is_dir: true }));
    expect(dirProps.className).toContain('xp-file-icon');
    expect(dirProps.className).toContain('xp-file-icon-blue');
    expect(dirProps.style).toBeUndefined();

    const tsProps = getIconProps(makeFile({ name: 'app.ts' }));
    expect(tsProps.className).toContain('xp-file-icon');
    expect(tsProps.className).toContain('xp-file-icon-yellow');

    const imgProps = getIconProps(makeFile({ name: 'photo.png' }));
    expect(imgProps.className).toContain('xp-file-icon-purple');

    const pdfProps = getIconProps(makeFile({ name: 'doc.pdf' }));
    expect(pdfProps.className).toContain('xp-file-icon-red');

    const jsonProps = getIconProps(makeFile({ name: 'data.json' }));
    expect(jsonProps.className).toContain('xp-file-icon-green');

    const zipProps = getIconProps(makeFile({ name: 'archive.zip' }));
    expect(zipProps.className).toContain('xp-file-icon-orange');

    const mp3Props = getIconProps(makeFile({ name: 'song.mp3' }));
    expect(mp3Props.className).toContain('xp-file-icon-cyan');

    const txtProps = getIconProps(makeFile({ name: 'notes.txt' }));
    expect(txtProps.className).toContain('xp-file-icon-muted');
  });

  it('always applies user-picked folder colour via inline style', () => {
    store['xplorer:folder-colors'] = JSON.stringify([
      { path: '/home/user/work', colorId: 'red', label: 'Urgent' },
    ]);
    const coloredDir = getIconProps(
      makeFile({ name: 'work', path: '/home/user/work', is_dir: true }),
    );
    expect(coloredDir.className).toContain('xp-file-icon');
    expect(coloredDir.style).toEqual({ color: '#ef4444' });

    const plainDir = getIconProps(
      makeFile({ name: 'other', path: '/home/user/other', is_dir: true }),
    );
    expect(plainDir.style).toBeUndefined();
  });
});
