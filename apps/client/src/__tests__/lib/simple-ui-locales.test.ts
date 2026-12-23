import { describe, it, expect } from 'vitest';
import en from '@/locales/en.json';
import id from '@/locales/id.json';
import ja from '@/locales/ja.json';
import zh from '@/locales/zh.json';

const HIDDEN_FEATURES = /\bAI\b|terminal|ターミナル|终端/i;

describe('text shown while advanced features are off', () => {
  it.each([
    ['en', en],
    ['id', id],
    ['ja', ja],
    ['zh', zh],
  ])('does not mention AI or the terminal in %s', (_language, locale) => {
    const texts = [
      locale.topBar.bottomPanel,
      locale.settings.about.description,
      locale.settings.tokenizer.subtitle,
      locale.tour.commandPalette.descriptionBasic,
      locale.tour.allSet.descriptionBasic,
    ];
    for (const text of texts) {
      expect(text).toBeTruthy();
      expect(text).not.toMatch(HIDDEN_FEATURES);
    }
  });
});
