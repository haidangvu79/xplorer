import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import {
  COLOR_ICONS_CLASS,
  loadColoredFileIcons,
  loadSavedTheme,
  migrateUiState,
  saveColoredFileIcons,
  saveTheme,
  startColoredFileIcons,
} from '@/lib/ui-state';

const save = (state: unknown) => localStorage.setItem(STORAGE_KEYS.UI_STATE, JSON.stringify(state));
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.UI_STATE) ?? '{}');

describe('ui-state', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove(COLOR_ICONS_CLASS);
    vi.clearAllMocks();
  });

  it('follows the system when no theme, or unreadable state, is saved', () => {
    expect(loadSavedTheme()).toBe('system');
    localStorage.setItem(STORAGE_KEYS.UI_STATE, '{broken');
    expect(loadSavedTheme()).toBe('system');
  });

  it('keeps the rest of the state when it saves a theme', () => {
    save({ viewMode: 'list', theme: 'glass' });
    saveTheme('dark');
    expect(saved()).toEqual({ viewMode: 'list', theme: 'dark' });
  });

  it('moves the old automatic glass theme to the system theme, once', () => {
    save({ theme: 'glass', viewMode: 'list', rightSidebarCollapsed: false });
    migrateUiState();
    expect(saved()).toMatchObject({
      theme: 'system',
      viewMode: 'list',
      rightSidebarCollapsed: true,
    });

    // Glass picked after that is a choice
    saveTheme('glass');
    migrateUiState();
    expect(loadSavedTheme()).toBe('glass');
  });

  it('leaves a chosen theme alone', () => {
    save({ theme: 'nord' });
    migrateUiState();
    expect(loadSavedTheme()).toBe('nord');
  });

  it('defaults coloured file icons to off when unset or unreadable', () => {
    expect(loadColoredFileIcons()).toBe(false);
    localStorage.setItem(STORAGE_KEYS.UI_STATE, '{broken');
    expect(loadColoredFileIcons()).toBe(false);
  });

  it('saves coloured file icons without clobbering other state and toggles html class', () => {
    save({ viewMode: 'list', theme: 'dark' });
    saveColoredFileIcons(true);
    expect(saved()).toEqual({ viewMode: 'list', theme: 'dark', coloredFileIcons: true });
    expect(document.documentElement.classList.contains(COLOR_ICONS_CLASS)).toBe(true);

    saveColoredFileIcons(false);
    expect(saved()).toEqual({ viewMode: 'list', theme: 'dark', coloredFileIcons: false });
    expect(document.documentElement.classList.contains(COLOR_ICONS_CLASS)).toBe(false);
  });

  it('applies saved coloured file icon preference on startup', () => {
    save({ coloredFileIcons: true });
    startColoredFileIcons();
    expect(document.documentElement.classList.contains(COLOR_ICONS_CLASS)).toBe(true);

    save({ coloredFileIcons: false });
    startColoredFileIcons();
    expect(document.documentElement.classList.contains(COLOR_ICONS_CLASS)).toBe(false);
  });
});
