/** Errors the PDF tools report to the user, and their translated text. */

import { formatError } from '@/lib/file-operation-helpers';
import { splitPath } from './output-name';

export type PdfFileErrorCode = 'encrypted' | 'corrupt' | 'unreadable' | 'badImage';

const FILE_ERROR_TEXT: Record<PdfFileErrorCode, string> = {
  encrypted: 'is encrypted or password-protected',
  corrupt: 'is damaged or is not a PDF',
  unreadable: 'could not be read',
  badImage: 'could not be decoded as an image',
};

/** File name with its extension, without the directory. */
export const fileNameOf = (path: string): string => {
  const { stem, extension } = splitPath(path);
  return `${stem}${extension}`;
};

/** One source file cannot be used. The message always names that file. */
export class PdfFileError extends Error {
  readonly code: PdfFileErrorCode;
  readonly path: string;
  readonly detail: string;

  constructor(code: PdfFileErrorCode, path: string, detail = '') {
    super(`"${fileNameOf(path)}" ${FILE_ERROR_TEXT[code]}${detail ? `: ${detail}` : ''}`);
    this.name = 'PdfFileError';
    this.code = code;
    this.path = path;
    this.detail = detail;
  }
}

export type PageRangeErrorCode = 'empty' | 'invalid' | 'outOfBounds' | 'reversed';

const RANGE_ERROR_TEXT: Record<PageRangeErrorCode, string> = {
  empty: 'Enter at least one page',
  invalid: 'Not a page or a page range',
  outOfBounds: 'Page out of bounds',
  reversed: 'Page range is reversed',
};

/** The page range typed by the user cannot be used. */
export class PageRangeError extends Error {
  readonly code: PageRangeErrorCode;
  /** The part of the input that is wrong, for example `3-1`. */
  readonly part: string;
  readonly pageCount: number;

  constructor(code: PageRangeErrorCode, pageCount: number, part = '') {
    super(`${RANGE_ERROR_TEXT[code]}${part ? `: ${part}` : ''} (1-${pageCount})`);
    this.name = 'PageRangeError';
    this.code = code;
    this.part = part;
    this.pageCount = pageCount;
  }
}

export type Translate =(key: string, options?: Record<string, unknown>) => string;

/** Translated text for anything a PDF tool can throw. */
export const describePdfError = (error: unknown, t: Translate): string => {
  if (error instanceof PdfFileError) {
    return t(`contextMenu.pdf.errors.${error.code}`, {
      name: fileNameOf(error.path),
      detail: error.detail,
    });
  }
  if (error instanceof PageRangeError) {
    return t(`contextMenu.pdf.errors.${error.code}`, {
      part: error.part,
      total: error.pageCount,
    });
  }
  return formatError(error);
};
