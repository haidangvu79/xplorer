/**
 * Make a PDF smaller by storing its images again as smaller JPEGs. Text, vector
 * graphics and the page structure are not touched.
 */

import type { PDFDocument } from 'pdf-lib';
import { loadPdfLib, openPdfBytes, readSource, serializePdf, writePdf } from './document';
import { findRasters, readRaster, replaceRaster } from './embedded-images';
import { encodeJpeg, type JpegEncoder, type JpegSettings } from './jpeg-encoder';
import { compressedPdfPath } from './output-name';

export const COMPRESSION_LEVELS = ['light', 'medium', 'strong'] as const;
export type CompressionLevel = (typeof COMPRESSION_LEVELS)[number];

const PRESETS: Record<CompressionLevel, JpegSettings> = {
  light: { quality: 0.85, maxDimension: 2200 },
  medium: { quality: 0.65, maxDimension: 1500 },
  strong: { quality: 0.45, maxDimension: 1000 },
};

export type CompressResult =
  | { status: 'compressed'; outputPath: string; originalSize: number; compressedSize: number }
  /** Nothing was written */
  | { status: 'not-smaller'; originalSize: number; compressedSize: number };

export interface CompressOptions {
  /** Called after each image */
  onProgress?: (current: number, total: number) => void;
  /** Replaced in tests: jsdom has no canvas */
  encode?: JpegEncoder;
}

/** Replace the images that get smaller. Returns how many were replaced. */
const recompressImages = async (
  doc: PDFDocument,
  settings: JpegSettings,
  { onProgress, encode = encodeJpeg }: CompressOptions,
): Promise<number> => {
  const lib = await loadPdfLib();
  const rasters = findRasters(lib, doc.context);
  let replaced = 0;
  for (const [index, raster] of rasters.entries()) {
    try {
      const jpeg = await encode(readRaster(lib, raster), settings);
      if (jpeg.bytes.length < raster.stream.getContentsSize()) {
        replaceRaster(lib, doc.context, raster, jpeg);
        replaced += 1;
      }
    } catch (error) {
      // One image the webview cannot decode is no reason to give up on the rest
      console.warn('PDF image left as it is:', error);
    }
    onProgress?.(index + 1, rasters.length);
  }
  return replaced;
};

/** Write `<stem> (compressed).pdf`, unless it would not be smaller than the source. */
export const compressPdf = async (
  path: string,
  level: CompressionLevel,
  options: CompressOptions = {},
): Promise<CompressResult> => {
  const original = await readSource(path);
  const originalSize = original.length;
  const doc = await openPdfBytes(original, path);

  // Without a smaller image, a copy could only differ by a few bytes of structure
  if ((await recompressImages(doc, PRESETS[level], options)) === 0) {
    return { status: 'not-smaller', originalSize, compressedSize: originalSize };
  }

  const compressed = await serializePdf(doc);
  const compressedSize = compressed.length;
  if (compressedSize >= originalSize) {
    return { status: 'not-smaller', originalSize, compressedSize };
  }

  const outputPath = await writePdf(compressed, compressedPdfPath(path));
  return { status: 'compressed', outputPath, originalSize, compressedSize };
};
