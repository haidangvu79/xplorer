import { describe, it, expect } from 'vitest';
import { foldText, findFoldedRanges } from '@/lib/text-fold';

const sliceRanges = (text: string, ranges: Array<[number, number]>): string[] =>
  ranges.map(([start, end]) => text.slice(start, end));

describe('foldText', () => {
  // Mirrors tests in apps/src-tauri/src/search/global/fold.rs
  it('folds case and Vietnamese diacritics (Rust fold.rs parity)', () => {
    expect(foldText('Hợp Đồng')).toBe('hop dong');
    expect(foldText('Bảng lương 2024.XLSX')).toBe('bang luong 2024.xlsx');
    expect(foldText('Ảnh gia đình')).toBe('anh gia dinh');
  });

  it('folds NFD and NFC to the same string (Rust fold.rs parity)', () => {
    // "hợp" in NFD: h, o, U+031B (horn), U+0323 (dot below), p
    const nfd = 'ho\u031B\u0323p';
    expect(foldText(nfd)).toBe('hop');
    expect(foldText(nfd)).toBe(foldText('hợp'));

    // "Café" with combining acute
    expect(foldText('Cafe\u0301')).toBe('cafe');
  });

  it('folds Âu Lạc Grand identically in NFC and NFD', () => {
    const nfc = 'Âu Lạc Grand';
    const nfd = 'A\u0302u La\u0323c Grand';
    expect(foldText(nfc)).toBe('au lac grand');
    expect(foldText(nfd)).toBe('au lac grand');
  });

  it('folds đ/Đ, ø/Ø, ç/Ç, ñ/Ñ via the explicit table', () => {
    expect(foldText('đĐøØçÇñÑ')).toBe('ddooccnn');
    expect(foldText('Đà Nẵng')).toBe('da nang');
  });

  it('leaves letters outside the Rust strip_accent table unchanged', () => {
    // NFD normalization would strip š and ć; Rust strip_accent leaves them alone.
    expect(foldText('Škoda Ć Ł')).toBe('škoda ć ł');
  });

  it('drops all combining marks in U+0300..U+036F', () => {
    expect(foldText('a\u0300b\u036Fc')).toBe('abc');
    expect(foldText('\u0300\u0301\u036F')).toBe('');
  });

  it('preserves surrogate pairs and matches multi-code-unit lowercasing', () => {
    expect(foldText('😀 Âu Lạc')).toBe('😀 au lac');
    expect(foldText('İ')).toBe('i\u0307');
  });
});

describe('findFoldedRanges', () => {
  it('matches "au lac" on "Âu Lạc Grand" in NFC', () => {
    const text = 'Âu Lạc Grand';
    const ranges = findFoldedRanges(text, 'au lac');
    expect(ranges).toEqual([
      [0, 2],
      [3, 6],
    ]);
    expect(sliceRanges(text, ranges)).toEqual(['Âu', 'Lạc']);
  });

  it('matches "au lac" on "Âu Lạc Grand" in NFD', () => {
    const text = 'A\u0302u La\u0323c Grand';
    const ranges = findFoldedRanges(text, 'au lac');
    expect(ranges).toEqual([
      [0, 3],
      [4, 8],
    ]);
    expect(sliceRanges(text, ranges)).toEqual(['A\u0302u', 'La\u0323c']);
  });

  it('includes trailing combining marks on the last character of a match', () => {
    const hopNfd = 'ho\u031B\u0323p';
    expect(findFoldedRanges(hopNfd, 'ho')).toEqual([[0, 4]]);
    expect(sliceRanges(hopNfd, findFoldedRanges(hopNfd, 'ho'))).toEqual(['ho\u031B\u0323']);

    const auLacNfd = 'A\u0302u La\u0323c Grand';
    expect(findFoldedRanges(auLacNfd, 'la')).toEqual([[4, 7]]);
    expect(sliceRanges(auLacNfd, findFoldedRanges(auLacNfd, 'la'))).toEqual(['La\u0323']);

    const cafeNfd = 'Cafe\u0301.txt';
    expect(findFoldedRanges(cafeNfd, 'cafe')).toEqual([[0, 5]]);
    expect(sliceRanges(cafeNfd, findFoldedRanges(cafeNfd, 'cafe'))).toEqual(['Cafe\u0301']);
  });

  it('matches đ and Đ', () => {
    const hopDong = 'Hợp Đồng';
    expect(findFoldedRanges(hopDong, 'hop dong')).toEqual([
      [0, 3],
      [4, 8],
    ]);
    expect(sliceRanges(hopDong, findFoldedRanges(hopDong, 'hop dong'))).toEqual(['Hợp', 'Đồng']);

    const giaDinh = 'Ảnh gia đình';
    expect(findFoldedRanges(giaDinh, 'dinh')).toEqual([[8, 12]]);
    expect(sliceRanges(giaDinh, findFoldedRanges(giaDinh, 'dinh'))).toEqual(['đình']);

    const daNang = 'Đà Nẵng';
    expect(findFoldedRanges(daNang, 'da')).toEqual([[0, 2]]);
    expect(sliceRanges(daNang, findFoldedRanges(daNang, 'da'))).toEqual(['Đà']);
  });

  it('returns sorted ranges for tokens in reverse order', () => {
    const text = 'Âu Lạc Grand';
    expect(findFoldedRanges(text, 'lac au')).toEqual([
      [0, 2],
      [3, 6],
    ]);
    expect(findFoldedRanges(text, 'grand au')).toEqual([
      [0, 2],
      [7, 12],
    ]);
  });

  it('merges overlapping and touching ranges and finds all occurrences', () => {
    expect(findFoldedRanges('foobar', 'foo oob')).toEqual([[0, 4]]);
    expect(findFoldedRanges('foobar', 'foo bar')).toEqual([[0, 6]]);
    expect(findFoldedRanges('aaa', 'aa')).toEqual([[0, 3]]);
    expect(findFoldedRanges('au lac au', 'au')).toEqual([
      [0, 2],
      [7, 9],
    ]);
    expect(findFoldedRanges('a\u0301b\u0301', 'a b')).toEqual([[0, 4]]);
  });

  it('handles regex special characters literally', () => {
    const text = 'file a(b) [1].txt';
    const ranges = findFoldedRanges(text, 'a(b)');
    expect(ranges).toEqual([[5, 9]]);
    expect(sliceRanges(text, ranges)).toEqual(['a(b)']);

    const special = 'doc [1].*+?$^\\| end';
    const specialRanges = findFoldedRanges(special, '[1].*+?$^\\|');
    expect(specialRanges).toEqual([[4, 15]]);
    expect(sliceRanges(special, specialRanges)).toEqual(['[1].*+?$^\\|']);
  });

  it('computes original UTF-16 ranges accurately with emoji before the match', () => {
    const nfc = '😀 Âu Lạc';
    const nfcRanges = findFoldedRanges(nfc, 'au lac');
    expect(nfcRanges).toEqual([
      [3, 5],
      [6, 9],
    ]);
    expect(sliceRanges(nfc, nfcRanges)).toEqual(['Âu', 'Lạc']);

    const nfd = '🎉🔥A\u0302u';
    const nfdRanges = findFoldedRanges(nfd, 'au');
    expect(nfdRanges).toEqual([[4, 7]]);
    expect(sliceRanges(nfd, nfdRanges)).toEqual(['A\u0302u']);
  });

  it('maps indices correctly across characters whose lowercase has multiple code units', () => {
    const text = 'İabc';
    expect(findFoldedRanges(text, 'abc')).toEqual([[1, 4]]);
    expect(sliceRanges(text, findFoldedRanges(text, 'abc'))).toEqual(['abc']);

    expect(findFoldedRanges(text, 'i')).toEqual([[0, 1]]);
    expect(sliceRanges(text, findFoldedRanges(text, 'i'))).toEqual(['İ']);

    expect(findFoldedRanges(text, 'İa')).toEqual([[0, 2]]);
    expect(sliceRanges(text, findFoldedRanges(text, 'İa'))).toEqual(['İa']);

    const withCombining = 'İ\u0301abc';
    expect(findFoldedRanges(withCombining, 'i')).toEqual([[0, 2]]);
    expect(sliceRanges(withCombining, findFoldedRanges(withCombining, 'i'))).toEqual(['İ\u0301']);
  });

  it('ignores empty, whitespace, and combining-mark-only tokens and handles no match', () => {
    expect(findFoldedRanges('Âu Lạc Grand', '')).toEqual([]);
    expect(findFoldedRanges('Âu Lạc Grand', '   \t\n  ')).toEqual([]);
    expect(findFoldedRanges('Âu Lạc Grand', '\u0301 \u0302')).toEqual([]);
    expect(findFoldedRanges('Âu Lạc Grand', '\u0301 au')).toEqual([[0, 2]]);
    expect(findFoldedRanges('', 'au')).toEqual([]);
    expect(findFoldedRanges('Âu Lạc Grand', 'xyz')).toEqual([]);
  });
});
