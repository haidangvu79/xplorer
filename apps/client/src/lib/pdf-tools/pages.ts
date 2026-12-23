/** Split, extract and rotate the pages of one PDF. */

import { TauriAPI } from '@/lib/tauri-api';
import { appendPages, createPdf, loadPdfLib, openPdf, savePdf } from './document';
import { PageRangeError } from './errors';
import {
  extractedPdfPath,
  findAvailablePathAsync,
  rotatedPdfPath,
  splitDirectoryPath,
  splitPagePath,
} from './output-name';

export type RotateDirection = 'left' | 'right';

// ── Page ranges ─────────────────────────────────────────────────────────────

const RANGE_PART = /^(\d+)(?:\s*-\s*(\d+))?$/;

/**
 * `1-3, 5` -> `[1, 2, 3, 5]`: one-based page numbers in document order, without
 * duplicates. Throws a `PageRangeError` when any part is wrong.
 */
export const parsePageRange = (input: string, pageCount: number): number[] => {
  const parts = input
    .replace(/[–—]/g, '-')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new PageRangeError('empty', pageCount);

  const pages = new Set<number>();
  for (const part of parts) {
    const match = RANGE_PART.exec(part);
    if (!match) throw new PageRangeError('invalid', pageCount, part);
    const first = Number(match[1]);
    const last = match[2] === undefined ? first : Number(match[2]);
    if (Math.min(first, last) < 1 || Math.max(first, last) > pageCount) {
      throw new PageRangeError('outOfBounds', pageCount, part);
    }
    if (last < first) throw new PageRangeError('reversed', pageCount, part);
    for (let page = first; page <= last; page += 1) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
};

/** The reverse of `parsePageRange`: `[1, 2, 3, 5]` -> `1-3,5`. Expects sorted pages. */
export const formatPageRange = (pages: number[]): string => {
  const ranges: Array<{ first: number; last: number }> = [];
  for (const page of pages) {
    const current = ranges[ranges.length - 1];
    if (current && page === current.last + 1) current.last = page;
    else ranges.push({ first: page, last: page });
  }
  return ranges
    .map(({ first, last }) => (first === last ? `${first}` : `${first}-${last}`))
    .join(',');
};

export const getPdfPageCount = async (path: string): Promise<number> =>
  (await openPdf(path)).getPageCount();

// ── Tools ───────────────────────────────────────────────────────────────────

/** Remove what a failed split wrote, and nothing else that is in the directory. */
const removePartialSplit = async (directory: string, written: string[]): Promise<void> => {
  try {
    for (const path of written) await TauriAPI.removeFile(path);
    const remaining = await TauriAPI.readDirectory(directory);
    if (remaining.length === 0) await TauriAPI.removeDir(directory);
  } catch (error) {
    console.error('Failed to remove the partial split output:', error);
  }
};

/** One PDF per page in a new `<stem>` directory. Returns the directory. */
export const splitPdf = async (path: string): Promise<string> => {
  const source = await openPdf(path);
  const directory = await findAvailablePathAsync(
    splitDirectoryPath(path),
    TauriAPI.fileExists,
    'directory',
  );
  await TauriAPI.createDirRecursive(directory);

  const written: string[] = [];
  try {
    for (const index of source.getPageIndices()) {
      const single = await createPdf();
      await appendPages(single, source, [index], path);
      const pagePath = splitPagePath(directory, path, index + 1);
      await TauriAPI.writeBinaryFile(pagePath, await single.save({ addDefaultPage: false }));
      written.push(pagePath);
    }
  } catch (error) {
    await removePartialSplit(directory, written);
    throw error;
  }
  return directory;
};

/** Copy some pages to `<stem> p<range>.pdf`. Returns the path written. */
export const extractPdfPages = async (path: string, rangeInput: string): Promise<string> => {
  const source = await openPdf(path);
  const pages = parsePageRange(rangeInput, source.getPageCount());
  const extracted = await createPdf();
  await appendPages(
    extracted,
    source,
    pages.map((page) => page - 1),
    path,
  );
  return savePdf(extracted, extractedPdfPath(path, formatPageRange(pages)));
};

/** Turn every page a quarter, on top of its own rotation. Returns the path written. */
export const rotatePdfPages = async (path: string, direction: RotateDirection): Promise<string> => {
  const doc = await openPdf(path);
  const { degrees } = await loadPdfLib();
  const turn = direction === 'left' ? -90 : 90;
  for (const page of doc.getPages()) {
    const angle = (page.getRotation().angle + turn) % 360;
    page.setRotation(degrees(angle < 0 ? angle + 360 : angle));
  }
  return savePdf(doc, rotatedPdfPath(path));
};
