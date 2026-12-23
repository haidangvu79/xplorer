/** Reading, copying and saving PDFs, shared by the PDF tools. */

import type { PDFDocument } from 'pdf-lib';
import { TauriAPI } from '@/lib/tauri-api';
import { formatError } from '@/lib/file-operation-helpers';
import { PdfFileError, fileNameOf } from './errors';
import { findAvailablePathAsync } from './output-name';

/** pdf-lib is only loaded on first use, to keep it out of the main bundle. */
export const loadPdfLib = () => import('pdf-lib');

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Same order as the file list sorted by name: `page 2` before `page 10`. */
export const sortByFileName = (paths: string[]): string[] =>
  [...paths].sort((a, b) => naturalOrder.compare(fileNameOf(a), fileNameOf(b)));

export const readSource = async (path: string): Promise<Uint8Array> => {
  try {
    return await TauriAPI.readBinaryFile(path);
  } catch (error) {
    throw new PdfFileError('unreadable', path, formatError(error));
  }
};

const parsePdf = async (bytes: Uint8Array, path: string): Promise<PDFDocument> => {
  const pdfLib = await loadPdfLib();
  try {
    // Encryption is checked by the caller: pdf-lib's own error cannot be told
    // apart from a parse error with instanceof.
    return await pdfLib.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    throw new PdfFileError('corrupt', path);
  }
};

/** pdf-lib repairs what it can, and only fails here when the page tree is gone. */
const countPages = (doc: PDFDocument): number => {
  try {
    return doc.getPageCount();
  } catch {
    return 0;
  }
};

/** Same as `openPdf`, for a file that was already read. `bytes` is not changed. */
export const openPdfBytes = async (bytes: Uint8Array, path: string): Promise<PDFDocument> => {
  const doc = await parsePdf(bytes, path);
  if (doc.isEncrypted) throw new PdfFileError('encrypted', path);
  if (countPages(doc) === 0) throw new PdfFileError('corrupt', path);
  return doc;
};

/** Open a PDF that has pages and is not encrypted, or throw an error naming the file. */
export const openPdf = async (path: string): Promise<PDFDocument> =>
  openPdfBytes(await readSource(path), path);

export const createPdf = async (): Promise<PDFDocument> =>
  (await loadPdfLib()).PDFDocument.create();

/** Append pages of `source` (zero-based indices) to `target`. */
export const appendPages = async (
  target: PDFDocument,
  source: PDFDocument,
  indices: number[],
  sourcePath: string,
): Promise<void> => {
  try {
    const pages = await target.copyPages(source, indices);
    for (const page of pages) target.addPage(page);
  } catch {
    throw new PdfFileError('corrupt', sourcePath);
  }
};

export const serializePdf = (doc: PDFDocument): Promise<Uint8Array> =>
  doc.save({ addDefaultPage: false });

/** Write under the first free name. Returns the path written. */
export const writePdf = async (bytes: Uint8Array, wantedPath: string): Promise<string> => {
  const path = await findAvailablePathAsync(wantedPath, TauriAPI.fileExists);
  await TauriAPI.writeBinaryFile(path, bytes);
  return path;
};

/** Save next to the source under the first free name. Returns the path written. */
export const savePdf = async (doc: PDFDocument, wantedPath: string): Promise<string> =>
  writePdf(await serializePdf(doc), wantedPath);
