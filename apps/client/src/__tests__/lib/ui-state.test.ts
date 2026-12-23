import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import {
  ADVANCED_FEATURES_EVENT,
  COLOR_ICONS_CLASS,
  SIDEBAR_OPTIONAL_SECTIONS_EVENT,
  isAdvancedBottomTab,
  isAdvancedRightPanel,
  loadAdvancedFeatures,
  loadColoredFileIcons,
  loadSavedTheme,
  loadSidebarOptionalSections,
  migrateUiState,
  saveAdvancedFeatures,
  saveColoredFileIcons,
  saveSidebarOptionalSections,
  saveTheme,
  startColoredFileIcons,
  startDisplaySettings,
} from '@/lib/ui-state';
import { loadFontSize } from '@/lib/utils';

const save = (state: unknown) => localStorage.setItem(STORAGE_KEYS.UI_STATE, JSON.stringify(state));
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.UI_STATE) ?? '{}');

describe('ui-state', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove(COLOR_ICONS_CLASS);
    vi.clearAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('applies the saved font size and accessibility options at startup', () => {
    const { classList } = document.documentElement;
    localStorage.setItem(
      STORAGE_KEYS.SETTINGS,
      JSON.stringify({ reducedMotion: true, highContrast: true, enhancedFocus: false }),
    );
    startDisplaySettings();
    expect(loadFontSize).toHaveBeenCalled();
    expect(classList.contains('reduce-motion')).toBe(true);
    expect(classList.contains('high-contrast')).toBe(true);
    expect(classList.contains('enhanced-focus')).toBe(false);

    localStorage.setItem(STORAGE_KEYS.SETTINGS, 'not json');
    startDisplaySettings();
    expect(classList.contains('reduce-motion')).toBe(false);
    expect(classList.contains('high-contrast')).toBe(false);
  });

  it('keeps advanced features off unless saved as on, and announces changes', () => {
    expect(loadAdvancedFeatures()).toBe(false);
    save({ viewMode: 'list', advancedFeatures: 'yes' });
    expect(loadAdvancedFeatures()).toBe(false);

    const listener = vi.fn();
    window.addEventListener(ADVANCED_FEATURES_EVENT, listener);
    saveAdvancedFeatures(true);
    window.removeEventListener(ADVANCED_FEATURES_EVENT, listener);

    expect(loadAdvancedFeatures()).toBe(true);
    expect(saved()).toEqual({ viewMode: 'list', advancedFeatures: true });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps optional sidebar sections off unless saved as true, and announces changes', () => {
    expect(loadSidebarOptionalSections()).toEqual({
      recent: false,
      collections: false,
      fileTree: false,
    });

    localStorage.setItem(STORAGE_KEYS.UI_STATE, '{broken');
    expect(loadSidebarOptionalSections()).toEqual({
      recent: false,
      collections: false,
      fileTree: false,
    });

    save({
      viewMode: 'list',
      sidebarOptionalSections: { recent: 'yes', collections: 1, fileTree: true },
    });
    expect(loadSidebarOptionalSections()).toEqual({
      recent: false,
      collections: false,
      fileTree: true,
    });

    const listener = vi.fn();
    window.addEventListener(SIDEBAR_OPTIONAL_SECTIONS_EVENT, listener);
    saveSidebarOptionalSections({ recent: true, collections: false, fileTree: true });
    window.removeEventListener(SIDEBAR_OPTIONAL_SECTIONS_EVENT, listener);

    expect(loadSidebarOptionalSections()).toEqual({
      recent: true,
      collections: false,
      fileTree: true,
    });
    expect(saved()).toEqual({
      viewMode: 'list',
      sidebarOptionalSections: { recent: true, collections: false, fileTree: true },
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('counts only preview and content search as basic right panels', () => {
    expect(isAdvancedRightPanel('preview')).toBe(false);
    expect(isAdvancedRightPanel('tokenizer')).toBe(false);
    for (const id of ['chat', 'agent-manager', 'performance', 'extensions', 'marketplace', 'ext']) {
      expect(isAdvancedRightPanel(id)).toBe(true);
    }
  });

  it('counts terminal, agents and extension tabs as advanced bottom tabs', () => {
    for (const id of ['activity-log', 'notifications', 'clipboard', 'changes', 'properties']) {
      expect(isAdvancedBottomTab(id)).toBe(false);
    }
    for (const id of ['terminal', 'agents', 'git']) {
      expect(isAdvancedBottomTab(id)).toBe(true);
    }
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

  it('colours file icons when unset or unreadable', () => {
    expect(loadColoredFileIcons()).toBe(true);
    localStorage.setItem(STORAGE_KEYS.UI_STATE, '{broken');
    expect(loadColoredFileIcons()).toBe(true);
  });

  it('turns the redrawn icons on once, and changes nothing else for recent versions', () => {
    save({ version: 2, coloredFileIcons: false, theme: 'glass', rightSidebarCollapsed: false });
    migrateUiState();
    expect(loadColoredFileIcons()).toBe(true);
    expect(saved()).toEqual({ version: 3, theme: 'glass', rightSidebarCollapsed: false });

    saveColoredFileIcons(false);
    migrateUiState();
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
