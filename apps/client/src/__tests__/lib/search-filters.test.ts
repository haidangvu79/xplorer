import { describe, it, expect } from 'vitest';
import { BYTES } from '@/lib/constants';
import {
  DEFAULT_METADATA_FILTERS,
  buildGlobalQuery,
  countActiveMetadataFilters,
  hasAnySearchFilter,
  hasMetadataFilters,
  isAbsolutePath,
  parseExtensions,
  resolveDatePreset,
  resolveEffectiveScope,
  resolveSizePreset,
} from '@/lib/search-filters';

describe('search-filters helpers', () => {
  describe('parseExtensions', () => {
    it('splits on commas and spaces, lowercases, removes leading dots and duplicates', () => {
      expect(parseExtensions('pdf, .docx')).toEqual(['pdf', 'docx']);
      expect(parseExtensions(' .PDF  .docx, pdf , ..TXT  txt ')).toEqual(['pdf', 'docx', 'txt']);
    });

    it('returns an empty array for blank or dot-only input', () => {
      expect(parseExtensions('')).toEqual([]);
      expect(parseExtensions('   ,  .  ... ')).toEqual([]);
    });
  });

  describe('resolveSizePreset', () => {
    it('maps every size preset to byte bounds', () => {
      expect(resolveSizePreset('any')).toEqual({ sizeMin: null, sizeMax: null });
      expect(resolveSizePreset('lt1mb')).toEqual({ sizeMin: null, sizeMax: BYTES.MB });
      expect(resolveSizePreset('1mb-100mb')).toEqual({
        sizeMin: BYTES.MB,
        sizeMax: 100 * BYTES.MB,
      });
      expect(resolveSizePreset('100mb-1gb')).toEqual({
        sizeMin: 100 * BYTES.MB,
        sizeMax: BYTES.GB,
      });
      expect(resolveSizePreset('gt1gb')).toEqual({ sizeMin: BYTES.GB, sizeMax: null });
    });
  });

  describe('resolveDatePreset', () => {
    const fixedNow = new Date(2026, 5, 15, 14, 30, 0).getTime(); // 2026-06-15 14:30:00 local
    const fixedNowSec = Math.floor(fixedNow / 1000);

    it('returns unbounded for "any"', () => {
      expect(resolveDatePreset('any', fixedNow)).toEqual({
        modifiedAfter: null,
        modifiedBefore: null,
      });
    });

    it('computes start of today for "today"', () => {
      const startOfToday = Math.floor(new Date(2026, 5, 15, 0, 0, 0).getTime() / 1000);
      expect(resolveDatePreset('today', fixedNow)).toEqual({
        modifiedAfter: startOfToday,
        modifiedBefore: null,
      });
    });

    it('computes 7 and 30 day windows in Unix seconds', () => {
      expect(resolveDatePreset('last7', fixedNow)).toEqual({
        modifiedAfter: fixedNowSec - 7 * 86_400,
        modifiedBefore: null,
      });
      expect(resolveDatePreset('last30', fixedNow)).toEqual({
        modifiedAfter: fixedNowSec - 30 * 86_400,
        modifiedBefore: null,
      });
    });

    it('computes start of current year for "thisYear"', () => {
      const startOfYear = Math.floor(new Date(2026, 0, 1, 0, 0, 0).getTime() / 1000);
      expect(resolveDatePreset('thisYear', fixedNow)).toEqual({
        modifiedAfter: startOfYear,
        modifiedBefore: null,
      });
    });
  });

  describe('path and scope helpers', () => {
    it('detects absolute Unix and Windows paths vs virtual routes', () => {
      expect(isAbsolutePath('/Users/alice/Documents')).toBe(true);
      expect(isAbsolutePath('C:\\Projects')).toBe(true);
      expect(isAbsolutePath('D:/Work')).toBe(true);
      expect(isAbsolutePath('xplorer://home')).toBe(false);
      expect(isAbsolutePath('')).toBe(false);
    });

    it('resolves scope to basePath only for folder scope on an absolute path', () => {
      expect(resolveEffectiveScope('/Users/alice', 'folder')).toBe('/Users/alice');
      expect(resolveEffectiveScope('/Users/alice', 'everywhere')).toBeNull();
      expect(resolveEffectiveScope('xplorer://home', 'folder')).toBeNull();
      expect(resolveEffectiveScope('xplorer://home', 'everywhere')).toBeNull();
    });
  });

  describe('active filter predicates', () => {
    it('counts and detects metadata and type filters accurately', () => {
      expect(hasMetadataFilters(DEFAULT_METADATA_FILTERS)).toBe(false);
      expect(countActiveMetadataFilters(DEFAULT_METADATA_FILTERS)).toBe(0);
      expect(hasAnySearchFilter('all', DEFAULT_METADATA_FILTERS)).toBe(false);
      expect(hasAnySearchFilter('documents', DEFAULT_METADATA_FILTERS)).toBe(true);

      const twoFilters = {
        extensions: 'pdf',
        sizePreset: 'lt1mb' as const,
        datePreset: 'any' as const,
      };
      expect(hasMetadataFilters(twoFilters)).toBe(true);
      expect(countActiveMetadataFilters(twoFilters)).toBe(2);

      // Punctuation-only extension text does not count as active
      expect(
        countActiveMetadataFilters({ extensions: ' , . ', sizePreset: 'any', datePreset: 'last7' }),
      ).toBe(1);
    });
  });

  describe('buildGlobalQuery', () => {
    const fixedNow = new Date(2026, 5, 15, 12, 0, 0).getTime();

    it('intersects chip extensions with user-typed extensions', () => {
      const q = buildGlobalQuery({
        text: 'report',
        basePath: '/Users/u/Docs',
        scope: 'folder',
        activeFilter: 'documents',
        filters: { extensions: '.PDF, png, .docx', sizePreset: '1mb-100mb', datePreset: 'last7' },
        limit: 250,
        nowMs: fixedNow,
      });

      expect(q).toEqual({
        text: 'report',
        extensions: ['pdf', 'docx'],
        kind: 'file',
        sizeMin: BYTES.MB,
        sizeMax: 100 * BYTES.MB,
        modifiedAfter: Math.floor(fixedNow / 1000) - 7 * 86_400,
        modifiedBefore: null,
        scope: '/Users/u/Docs',
        limit: 250,
      });
    });

    it('returns null when chip and user extensions have an empty intersection', () => {
      const q = buildGlobalQuery({
        text: 'photo',
        basePath: '/Users/u/Docs',
        scope: 'folder',
        activeFilter: 'images',
        filters: { extensions: 'pdf, docx', sizePreset: 'any', datePreset: 'any' },
        limit: 250,
        nowMs: fixedNow,
      });

      expect(q).toBeNull();
    });

    it('returns null for the folders chip combined with size or extension filters', () => {
      expect(
        buildGlobalQuery({
          text: '',
          basePath: '/Users/u',
          scope: 'folder',
          activeFilter: 'folders',
          filters: { extensions: 'pdf', sizePreset: 'any', datePreset: 'any' },
          limit: 250,
        }),
      ).toBeNull();

      expect(
        buildGlobalQuery({
          text: '',
          basePath: '/Users/u',
          scope: 'folder',
          activeFilter: 'folders',
          filters: { extensions: '', sizePreset: 'lt1mb', datePreset: 'any' },
          limit: 250,
        }),
      ).toBeNull();
    });

    it('allows the folders chip with a date filter', () => {
      const q = buildGlobalQuery({
        text: '',
        basePath: '/Users/u',
        scope: 'everywhere',
        activeFilter: 'folders',
        filters: { extensions: '', sizePreset: 'any', datePreset: 'last30' },
        limit: 250,
        nowMs: fixedNow,
      });

      expect(q).toEqual({
        text: '',
        extensions: [],
        kind: 'dir',
        sizeMin: null,
        sizeMax: null,
        modifiedAfter: Math.floor(fixedNow / 1000) - 30 * 86_400,
        modifiedBefore: null,
        scope: null,
        limit: 250,
      });
    });
  });
});
