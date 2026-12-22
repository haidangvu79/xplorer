import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.unmock('react-i18next');
vi.unmock('@/i18n');

const SETTINGS_KEY = 'xplorer:settings';

const startWith = async (systemLanguage: string, saved?: string) => {
  localStorage.clear();
  if (saved) localStorage.setItem(SETTINGS_KEY, JSON.stringify({ language: saved }));
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([systemLanguage]);
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(systemLanguage);
  vi.resetModules();
  const { default: i18n } = await import('@/i18n');
  return {
    active: i18n.language,
    saved: JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}').language,
  };
};

describe('language detection', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ['en-US', 'en'],
    ['zh-CN', 'zh'],
    ['ja-JP', 'ja'],
    ['vi-VN', 'en'],
  ])('resolves the system language %s to %s', async (system, expected) => {
    const result = await startWith(system);
    expect(result.active).toBe(expected);
    expect(result.saved).toBe(expected);
  });

  it('repairs a regional code saved by an earlier version', async () => {
    expect((await startWith('ja-JP', 'en-US')).saved).toBe('en');
  });

  it('keeps the language the user chose', async () => {
    expect((await startWith('en-US', 'ja')).active).toBe('ja');
  });
});
