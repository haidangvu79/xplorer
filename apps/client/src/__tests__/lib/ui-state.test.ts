import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { loadSavedTheme, migrateUiState, saveTheme } from '@/lib/ui-state';

const save = (state: unknown) => localStorage.setItem(STORAGE_KEYS.UI_STATE, JSON.stringify(state));
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEYS.UI_STATE) ?? '{}');

describe('ui-state', () => {
  beforeEach(() => {
    localStorage.clear();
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
});
