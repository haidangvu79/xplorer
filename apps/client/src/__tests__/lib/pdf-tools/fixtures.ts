/** Small generated sources and an in-memory disk for the PDF tool tests. */

import { vi } from 'vitest';
import {
  PDFArray,
  PDFDocument,
  PDFRawStream,
  StandardFonts,
  decodePDFRawStream,
  degrees,
  type PDFPage,
} from 'pdf-lib';

// ── Fake disk ───────────────────────────────────────────────────────────────

export const files = new Map<string, Uint8Array>();
export const directories = new Set<string>();

const parentOf = (path: string): string => path.replace(/[/\\][^/\\]*$/, '');

/** Stands in for `TauriAPI`; `writeBinaryFile` refuses to overwrite, like the real one. */
export const fakeTauri = {
  readBinaryFile: vi.fn(async (path: string) => {
    const bytes = files.get(path);
    if (!bytes) throw new Error(`No such file: ${path}`);
    return bytes;
  }),
  writeBinaryFile: vi.fn(async (path: string, data: Uint8Array) => {
    if (files.has(path)) throw new Error(`File already exists: ${path}`);
    files.set(path, data);
  }),
  fileExists: vi.fn(async (path: string) => files.has(path) || directories.has(path)),
  createDirRecursive: vi.fn(async (path: string) => {
    directories.add(path);
  }),
  readDirectory: vi.fn(async (path: string) =>
    [...files.keys()].filter((file) => parentOf(file) === path),
  ),
  removeFile: vi.fn(async (path: string) => {
    files.delete(path);
  }),
  removeDir: vi.fn(async (path: string) => {
    directories.delete(path);
  }),
};

export const resetDisk = () => {
  files.clear();
  directories.clear();
  vi.clearAllMocks();
};

// ── PDFs ────────────────────────────────────────────────────────────────────

interface PageSpec {
  size: [number, number];
  rotate?: number;
}

export const makePdf = async (pages: PageSpec[]): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const { size, rotate } of pages) {
    const page = doc.addPage(size);
    page.drawText('Some text', { font, size: 12, x: 10, y: 10 });
    if (rotate !== undefined) page.setRotation(degrees(rotate));
  }
  return doc.save();
};

/** Pages 101, 102, 103... points wide, so the width tells which page it is. */
export const makeNumberedPdf = (count: number): Promise<Uint8Array> =>
  makePdf(Array.from({ length: count }, (_, index) => ({ size: [101 + index, 300] })));

/** Has the /Encrypt entry that marks a protected PDF. */
export const makeEncryptedPdf = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  doc.addPage();
  const { context } = doc;
  context.trailerInfo.Encrypt = context.register(context.obj({ Filter: 'Standard', V: 1, R: 2 }));
  return doc.save();
};

export const notAPdf = (): Uint8Array => new TextEncoder().encode('This is not a PDF');

export const openOutput = async (path: string): Promise<PDFDocument> => {
  const bytes = files.get(path);
  if (!bytes) throw new Error(`Nothing was written to ${path}`);
  return PDFDocument.load(bytes);
};

export const widthsOf = (doc: PDFDocument): number[] =>
  doc.getPages().map((page) => page.getWidth());

/** Decoded drawing operators of a page. */
export const contentOf = (page: PDFPage): string => {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents];
  return streams
    .map((item) => page.doc.context.lookup(item))
    .map((stream) =>
      stream instanceof PDFRawStream
        ? new TextDecoder().decode(decodePDFRawStream(stream).decode())
        : '',
    )
    .join('\n');
};

// ── Images ──────────────────────────────────────────────────────────────────

const uint16 = (value: number): number[] => [value >> 8, value & 0xff];

const exifSegment = (orientation: number): number[] => [
  ...[0xff, 0xe1, ...uint16(34)],
  ...[0x45, 0x78, 0x69, 0x66, 0, 0], // "Exif"
  ...[0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8], // big endian, directory at 8
  ...uint16(1),
  ...[0x01, 0x12, 0, 3, 0, 0, 0, 1, ...uint16(orientation), 0, 0],
  ...[0, 0, 0, 0],
];

/** JPEG headers only: enough for pdf-lib, which does not decode the pixels. */
export const makeJpeg = (width: number, height: number, orientation?: number): Uint8Array =>
  new Uint8Array([
    ...[0xff, 0xd8],
    ...(orientation === undefined ? [] : exifSegment(orientation)),
    ...[0xff, 0xc0, ...uint16(17), 8, ...uint16(height), ...uint16(width), 3],
    ...[1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0],
    ...[0xff, 0xd9],
  ]);

const PNG_1X1 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export const makePng = (): Uint8Array =>
  Uint8Array.from(atob(PNG_1X1), (character) => character.charCodeAt(0));

export const toJpegDataUrl = (jpeg: Uint8Array): string =>
  `data:image/jpeg;base64,${btoa(String.fromCharCode(...jpeg))}`;
