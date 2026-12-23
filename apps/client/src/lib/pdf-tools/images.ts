/** Images to PDF pages. */

import type { PDFDocument, PDFImage } from 'pdf-lib';
import { formatError } from '@/lib/file-operation-helpers';
import { createPdf, loadPdfLib, readSource, savePdf, sortByFileName } from './document';
import { PdfFileError } from './errors';
import { orientationMatrix, readJpegOrientation, swapsSides } from './jpeg-orientation';
import { imagesPdfPath, splitPath } from './output-name';

const JPEG_QUALITY = 0.92;

// A4 in points
const PAGE_SHORT_SIDE = 595.28;
const PAGE_LONG_SIDE = 841.89;

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};

interface EmbeddedImage {
  image: PDFImage;
  /** EXIF orientation still to be applied; 1 when the pixels are upright. */
  orientation: number;
}

// ── Decoding with the webview ───────────────────────────────────────────────

export const toDataUrl = (bytes: Uint8Array, mimeType: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes], { type: mimeType }));
  });

export const loadImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('Unsupported or damaged image'));
    element.src = url;
  });

/**
 * Redraw an image pdf-lib cannot embed as a JPEG data URL. The webview applies
 * the EXIF orientation. HEIC only decodes in WebKit, so it fails on Windows.
 */
const decodeToJpeg = async (bytes: Uint8Array, path: string): Promise<string> => {
  const mimeType = MIME_TYPES[splitPath(path).extension.toLowerCase()] ?? 'image/jpeg';
  try {
    // The app's CSP allows data: images, not blob: ones
    const element = await loadImage(await toDataUrl(bytes, mimeType));
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth;
    canvas.height = element.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is not available');
    // JPEG has no transparency
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(element, 0, 0);
    const jpeg = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    // An empty or oversized canvas gives "data:,"
    if (!jpeg.startsWith('data:image/jpeg')) throw new Error('Unsupported image size');
    return jpeg;
  } catch (error) {
    throw new PdfFileError('badImage', path, formatError(error));
  }
};

// ── Embedding ───────────────────────────────────────────────────────────────

const startsWith = (bytes: Uint8Array, signature: number[]): boolean =>
  signature.every((byte, index) => bytes[index] === byte);

/** Embed without re-encoding, or return null when pdf-lib cannot. */
const embedDirectly = async (
  doc: PDFDocument,
  bytes: Uint8Array,
): Promise<EmbeddedImage | null> => {
  // By content, not extension: files are often misnamed
  const isJpeg = startsWith(bytes, [0xff, 0xd8, 0xff]);
  const isPng = startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]);
  if (!isJpeg && !isPng) return null;
  try {
    // pdf-lib reads the whole underlying buffer, so give it one of its own
    const ownBytes = new Uint8Array(bytes);
    if (isPng) return { image: await doc.embedPng(ownBytes), orientation: 1 };
    return { image: await doc.embedJpg(ownBytes), orientation: readJpegOrientation(bytes) };
  } catch {
    return null;
  }
};

const embedImage = async (
  doc: PDFDocument,
  bytes: Uint8Array,
  path: string,
): Promise<EmbeddedImage> => {
  const embedded = await embedDirectly(doc, bytes);
  if (embedded) return embedded;
  return { image: await doc.embedJpg(await decodeToJpeg(bytes, path)), orientation: 1 };
};

/**
 * Add a page the shape of the image. Photos are scaled down to fit on A4, at
 * full resolution; small images keep one point per pixel.
 */
export const appendImagePage = async (
  doc: PDFDocument,
  bytes: Uint8Array,
  path: string,
): Promise<void> => {
  const { concatTransformationMatrix, popGraphicsState, pushGraphicsState } = await loadPdfLib();
  const { image, orientation } = await embedImage(doc, bytes, path);

  const scale = Math.min(
    1,
    PAGE_SHORT_SIDE / Math.min(image.width, image.height),
    PAGE_LONG_SIDE / Math.max(image.width, image.height),
  );
  const width = image.width * scale;
  const height = image.height * scale;

  const page = doc.addPage(swapsSides(orientation) ? [height, width] : [width, height]);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(...orientationMatrix(orientation, width, height)),
  );
  page.drawImage(image, { x: 0, y: 0, width, height });
  page.pushOperators(popGraphicsState());
};

/** One PDF with a page per image, in file name order. Returns the path written. */
export const imagesToPdf = async (paths: string[]): Promise<string> => {
  if (paths.length === 0) throw new Error('No images to convert');
  const sources = sortByFileName(paths);
  const doc = await createPdf();
  for (const path of sources) {
    await appendImagePage(doc, await readSource(path), path);
  }
  return savePdf(doc, imagesPdfPath(sources[0]));
};
