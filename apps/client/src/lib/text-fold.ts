// SmartFile text folding for search result highlighting.
//
// Keeps folding rules identical to `apps/src-tauri/src/search/global/fold.rs`:
// drop combining diacritical marks (U+0300..U+036F), lowercase per code point,
// and map precomposed Latin/Vietnamese letters via the same explicit table.

const ACCENT_GROUPS: ReadonlyArray<readonly [string, string]> = [
  ['àáảãạăằắẳẵặâầấẩẫậäåā', 'a'],
  ['èéẻẽẹêềếểễệëē', 'e'],
  ['ìíỉĩịîïī', 'i'],
  ['òóỏõọôồốổỗộơờớởỡợöøō', 'o'],
  ['ùúủũụưừứửữựûüū', 'u'],
  ['ỳýỷỹỵÿ', 'y'],
  ['đ', 'd'],
  ['ç', 'c'],
  ['ñ', 'n'],
];

const ACCENT_MAP: ReadonlyMap<string, string> = new Map(
  ACCENT_GROUPS.flatMap(([chars, base]) => Array.from(chars, (ch): [string, string] => [ch, base])),
);

const isCombiningMark = (codePoint: number): boolean => codePoint >= 0x0300 && codePoint <= 0x036f;

const stripAccent = (ch: string): string => ACCENT_MAP.get(ch) ?? ch;

/**
 * Fold a string for case- and diacritic-insensitive matching.
 * Matches `fold` in `apps/src-tauri/src/search/global/fold.rs`.
 */
export const foldText = (s: string): string => {
  let out = '';
  for (const ch of s) {
    const code = ch.codePointAt(0);
    if (code === undefined || isCombiningMark(code)) {
      continue;
    }
    for (const lc of ch.toLowerCase()) {
      out += stripAccent(lc);
    }
  }
  return out;
};

interface FoldedTextWithMap {
  folded: string;
  /** Original UTF-16 start index for each UTF-16 code unit in `folded`. */
  unitStart: number[];
  /** Original UTF-16 exclusive end index (including trailing combining marks) for each unit. */
  unitEnd: number[];
}

const foldWithMap = (text: string): FoldedTextWithMap => {
  let folded = '';
  const unitStart: number[] = [];
  const unitEnd: number[] = [];
  let lastCharFoldStart = -1;

  let i = 0;
  while (i < text.length) {
    const code = text.codePointAt(i);
    if (code === undefined) {
      break;
    }
    const charLen = code > 0xffff ? 2 : 1;

    if (isCombiningMark(code)) {
      // Attach trailing combining marks to the preceding character's span.
      if (lastCharFoldStart >= 0) {
        for (let j = lastCharFoldStart; j < unitEnd.length; j += 1) {
          unitEnd[j] = i + charLen;
        }
      }
      i += charLen;
      continue;
    }

    const ch = text.slice(i, i + charLen);
    const foldStart = folded.length;
    for (const lc of ch.toLowerCase()) {
      const mapped = stripAccent(lc);
      folded += mapped;
      for (let k = 0; k < mapped.length; k += 1) {
        unitStart.push(i);
        unitEnd.push(i + charLen);
      }
    }
    lastCharFoldStart = foldStart;
    i += charLen;
  }

  return { folded, unitStart, unitEnd };
};

/**
 * Find all folded occurrences of every whitespace-separated query token in `text`.
 * Returns sorted, merged `[start, end)` ranges in UTF-16 indices of the original `text`,
 * including any combining marks immediately following the last character of a match.
 */
export const findFoldedRanges = (text: string, query: string): Array<[number, number]> => {
  if (!text || !query.trim()) {
    return [];
  }

  const tokenSet = new Set<string>();
  for (const rawToken of query.trim().split(/\s+/)) {
    const foldedToken = foldText(rawToken);
    if (foldedToken.length > 0) {
      tokenSet.add(foldedToken);
    }
  }
  if (tokenSet.size === 0) {
    return [];
  }

  const { folded, unitStart, unitEnd } = foldWithMap(text);
  if (folded.length === 0) {
    return [];
  }

  const rawRanges: Array<[number, number]> = [];
  for (const token of tokenSet) {
    let searchFrom = 0;
    while (searchFrom <= folded.length - token.length) {
      const matchIndex = folded.indexOf(token, searchFrom);
      if (matchIndex === -1) {
        break;
      }
      const matchEnd = matchIndex + token.length;
      rawRanges.push([unitStart[matchIndex], unitEnd[matchEnd - 1]]);
      searchFrom = matchIndex + 1;
    }
  }

  if (rawRanges.length === 0) {
    return [];
  }

  rawRanges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged: Array<[number, number]> = [[rawRanges[0][0], rawRanges[0][1]]];
  for (let i = 1; i < rawRanges.length; i += 1) {
    const [start, end] = rawRanges[i];
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      if (end > last[1]) {
        last[1] = end;
      }
    } else {
      merged.push([start, end]);
    }
  }

  return merged;
};
