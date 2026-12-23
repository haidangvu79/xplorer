/**
 * Raster images embedded in a PDF: which ones can be stored as a JPEG instead,
 * their pixels, and how to replace them.
 *
 * Only 8-bit gray and RGB images stored as JPEG or Flate are supported. Masks,
 * CMYK, indexed, 1-bit (fax, JBIG2) and JPEG 2000 images are left as they are.
 */

import type { PDFContext, PDFDict, PDFObject, PDFRawStream, PDFRef } from 'pdf-lib';
import type { loadPdfLib } from './document';
import type { EncodedJpeg, ImageSource } from './jpeg-encoder';

type PdfLib = Awaited<ReturnType<typeof loadPdfLib>>;

export interface EmbeddedRaster {
  ref: PDFRef;
  stream: PDFRawStream;
  width: number;
  height: number;
  components: 1 | 3;
  storage: 'jpeg' | 'flate' | 'flate-png-predictor';
}

// ── Reading the image dictionary ────────────────────────────────────────────

const DEVICE_COMPONENTS: Record<string, 1 | 3 | undefined> = {
  '/DeviceGray': 1,
  '/DeviceRGB': 3,
};

const PNG_PREDICTORS_START = 10;

const lookup = ({ PDFName }: PdfLib, dict: PDFDict, key: string): PDFObject | undefined =>
  dict.lookup(PDFName.of(key));

const numberAt = (lib: PdfLib, dict: PDFDict, key: string): number | undefined => {
  const value = lookup(lib, dict, key);
  return value instanceof lib.PDFNumber ? value.asNumber() : undefined;
};

const nameText = ({ PDFName }: PdfLib, value: PDFObject | undefined): string =>
  value instanceof PDFName ? value.asString() : '';

/** Filters and their parameters may be wrapped in an array; unwrap a single one. */
const unwrapSingle = ({ PDFArray }: PdfLib, value: PDFObject | undefined): PDFObject | undefined =>
  value instanceof PDFArray && value.size() === 1 ? value.lookup(0) : value;

const readComponents = (lib: PdfLib, dict: PDFDict): 1 | 3 | undefined => {
  const colorSpace = lookup(lib, dict, 'ColorSpace');
  if (!(colorSpace instanceof lib.PDFArray)) return DEVICE_COMPONENTS[nameText(lib, colorSpace)];
  if (colorSpace.size() < 2) return undefined;

  const family = nameText(lib, colorSpace.lookup(0));
  if (family === '/CalRGB') return 3;
  const profile = colorSpace.lookup(1);
  if (family !== '/ICCBased' || !(profile instanceof lib.PDFStream)) return undefined;
  const count = numberAt(lib, profile.dict, 'N');
  return count === 1 || count === 3 ? count : undefined;
};

const readStorage = (
  lib: PdfLib,
  dict: PDFDict,
  width: number,
  components: number,
): EmbeddedRaster['storage'] | undefined => {
  const filter = nameText(lib, unwrapSingle(lib, lookup(lib, dict, 'Filter')));
  const params = unwrapSingle(lib, lookup(lib, dict, 'DecodeParms'));
  if (filter === '/DCTDecode') return params instanceof lib.PDFDict ? undefined : 'jpeg';
  if (filter !== '/FlateDecode' || numberAt(lib, dict, 'BitsPerComponent') !== 8) return undefined;
  if (!(params instanceof lib.PDFDict)) return 'flate';

  const predictor = numberAt(lib, params, 'Predictor') ?? 1;
  if (predictor === 1) return 'flate';
  const matchesImage =
    predictor >= PNG_PREDICTORS_START &&
    numberAt(lib, params, 'Columns') === width &&
    (numberAt(lib, params, 'Colors') ?? 1) === components &&
    (numberAt(lib, params, 'BitsPerComponent') ?? 8) === 8;
  return matchesImage ? 'flate-png-predictor' : undefined;
};

/** Inverted samples, color keys and premultiplied colors do not survive a JPEG. */
const hasSpecialSamples = (lib: PdfLib, dict: PDFDict): boolean => {
  const decode = lookup(lib, dict, 'Decode');
  const isDefaultDecode =
    !(decode instanceof lib.PDFArray) ||
    decode
      .asArray()
      .every((value, index) => value instanceof lib.PDFNumber && value.asNumber() === index % 2);
  const softMask = lookup(lib, dict, 'SMask');
  const isPremultiplied =
    softMask instanceof lib.PDFStream && lookup(lib, softMask.dict, 'Matte') !== undefined;
  return !isDefaultDecode || isPremultiplied || lookup(lib, dict, 'Mask') instanceof lib.PDFArray;
};

// ── Finding images ──────────────────────────────────────────────────────────

const describeRaster = (
  lib: PdfLib,
  ref: PDFRef,
  stream: PDFRawStream,
): EmbeddedRaster | undefined => {
  const { dict } = stream;
  if (nameText(lib, lookup(lib, dict, 'Subtype')) !== '/Image') return undefined;
  const width = numberAt(lib, dict, 'Width') ?? 0;
  const height = numberAt(lib, dict, 'Height') ?? 0;
  const components = readComponents(lib, dict);
  if (width < 1 || height < 1 || !components || hasSpecialSamples(lib, dict)) return undefined;
  const storage = readStorage(lib, dict, width, components);
  return storage && { ref, stream, width, height, components, storage };
};

/** Every image that can be replaced, once, however many pages show it. */
export const findRasters = (lib: PdfLib, context: PDFContext): EmbeddedRaster[] => {
  const streams: Array<[PDFRef, PDFRawStream]> = [];
  // A mask has to stay gray, so it is never replaced itself
  const masks = new Set<PDFObject>();
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof lib.PDFRawStream)) continue;
    streams.push([ref, object]);
    for (const key of ['SMask', 'Mask']) {
      const mask = lookup(lib, object.dict, key);
      if (mask) masks.add(mask);
    }
  }
  return streams.flatMap(([ref, stream]) => {
    const raster = masks.has(stream) ? undefined : describeRaster(lib, ref, stream);
    return raster ? [raster] : [];
  });
};

// ── Pixels ──────────────────────────────────────────────────────────────────

const paeth = (left: number, above: number, corner: number): number => {
  const toLeft = Math.abs(above - corner);
  const toAbove = Math.abs(left - corner);
  const toCorner = Math.abs(left + above - 2 * corner);
  if (toLeft <= toAbove && toLeft <= toCorner) return left;
  return toAbove <= toCorner ? above : corner;
};

const predict = (filter: number, left: number, above: number, corner: number): number => {
  switch (filter) {
    case 1:
      return left;
    case 2:
      return above;
    case 3:
      return (left + above) >> 1;
    case 4:
      return paeth(left, above, corner);
    default:
      return 0;
  }
};

/** pdf-lib inflates the data but leaves the PNG row filters in place. */
const undoPngPredictor = (data: Uint8Array, rowBytes: number, pixelBytes: number): Uint8Array => {
  const rowCount = Math.floor(data.length / (rowBytes + 1));
  const samples = new Uint8Array(rowCount * rowBytes);
  for (let row = 0; row < rowCount; row += 1) {
    const from = row * (rowBytes + 1);
    const to = row * rowBytes;
    for (let index = 0; index < rowBytes; index += 1) {
      const hasLeft = index >= pixelBytes;
      const left = hasLeft ? samples[to + index - pixelBytes] : 0;
      const above = row > 0 ? samples[to + index - rowBytes] : 0;
      const corner = hasLeft && row > 0 ? samples[to + index - rowBytes - pixelBytes] : 0;
      samples[to + index] = data[from + 1 + index] + predict(data[from], left, above, corner);
    }
  }
  return samples;
};

/** Input for the JPEG encoder. Throws when the image data is damaged. */
export const readRaster = (lib: PdfLib, raster: EmbeddedRaster): ImageSource => {
  const { stream, width, height, components, storage } = raster;
  if (storage === 'jpeg') return { kind: 'jpeg', bytes: stream.getContents() };

  const data = lib.decodePDFRawStream(stream).decode();
  const samples =
    storage === 'flate' ? data : undoPngPredictor(data, width * components, components);
  if (samples.length < width * height * components) throw new Error('Image data is incomplete');
  return { kind: 'raw', samples, components, width, height };
};

// ── Replacing ───────────────────────────────────────────────────────────────

/** Swap the pixels only: pages, masks and everything else keep pointing at it. */
export const replaceRaster = (
  { PDFName, PDFRawStream }: PdfLib,
  context: PDFContext,
  { ref, stream, components }: EmbeddedRaster,
  jpeg: EncodedJpeg,
): void => {
  const dict = stream.dict.clone();
  dict.set(PDFName.of('Width'), context.obj(jpeg.width));
  dict.set(PDFName.of('Height'), context.obj(jpeg.height));
  dict.set(PDFName.of('BitsPerComponent'), context.obj(8));
  dict.set(PDFName.of('Filter'), context.obj('DCTDecode'));
  dict.delete(PDFName.of('DecodeParms'));
  dict.delete(PDFName.of('Decode'));
  // The canvas only writes three components. RGB images keep their color space.
  if (components === 1) dict.set(PDFName.of('ColorSpace'), context.obj('DeviceRGB'));
  context.assign(ref, PDFRawStream.of(dict, jpeg.bytes));
};
