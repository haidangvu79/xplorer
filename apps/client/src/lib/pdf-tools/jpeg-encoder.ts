/** Scale an image down and encode it as a JPEG, with the webview's canvas. */

import { loadImage, toDataUrl } from './images';

export type ImageSource =
  | { kind: 'jpeg'; bytes: Uint8Array }
  /** 8-bit samples, row by row: gray (1 component) or RGB (3 components) */
  | { kind: 'raw'; samples: Uint8Array; components: 1 | 3; width: number; height: number };

export interface JpegSettings {
  /** 0 to 1 */
  quality: number;
  /** Longest side in pixels. Smaller images are not scaled. */
  maxDimension: number;
}

export interface EncodedJpeg {
  /** Always three components, even for a gray source */
  bytes: Uint8Array;
  width: number;
  height: number;
}

/** Rejects when the image cannot be decoded. */
export type JpegEncoder = (source: ImageSource, settings: JpegSettings) => Promise<EncodedJpeg>;

const MARKER_APP1 = 0xe1; // EXIF
const MARKER_APP2 = 0xe2; // Color profile
const MARKER_START_OF_SCAN = 0xda;

/**
 * Drop the EXIF data and the color profile. PDF viewers ignore both, but the
 * webview would turn the picture or convert its colors.
 */
export const withoutJpegMetadata = (jpeg: Uint8Array): Uint8Array => {
  const kept = [jpeg.subarray(0, 2)];
  let position = 2;
  while (position + 4 <= jpeg.length && jpeg[position] === 0xff) {
    const marker = jpeg[position + 1];
    if (marker === MARKER_START_OF_SCAN) break;
    // 0xff is a fill byte before a marker
    const length = marker === 0xff ? 1 : 2 + jpeg[position + 2] * 256 + jpeg[position + 3];
    if (marker !== MARKER_APP1 && marker !== MARKER_APP2) {
      kept.push(jpeg.subarray(position, position + length));
    }
    position += length;
  }
  kept.push(jpeg.subarray(position));

  const result = new Uint8Array(kept.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of kept) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
};

const createCanvas = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available');
  return { canvas, context };
};

/** WebKit keeps canvas memory for a while, which adds up in a long scan. */
const releaseCanvas = (canvas: HTMLCanvasElement) => {
  canvas.width = 0;
  canvas.height = 0;
};

const drawRawImage = ({
  samples,
  components,
  width,
  height,
}: Extract<ImageSource, { kind: 'raw' }>): HTMLCanvasElement => {
  const { canvas, context } = createCanvas(width, height);
  const image = context.createImageData(width, height);
  // Gray repeats its only sample
  const [green, blue] = components === 3 ? [1, 2] : [0, 0];
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const from = pixel * components;
    const to = pixel * 4;
    image.data[to] = samples[from];
    image.data[to + 1] = samples[from + green];
    image.data[to + 2] = samples[from + blue];
    image.data[to + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
};

const toJpegBytes = async (canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> => {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', quality);
  });
  if (blob?.type !== 'image/jpeg') throw new Error('Unsupported image size');
  return new Uint8Array(await blob.arrayBuffer());
};

const encodeDrawable = async (
  drawable: HTMLImageElement | HTMLCanvasElement,
  sourceWidth: number,
  sourceHeight: number,
  { quality, maxDimension }: JpegSettings,
): Promise<EncodedJpeg> => {
  const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const { canvas, context } = createCanvas(width, height);
  try {
    context.imageSmoothingQuality = 'high';
    context.drawImage(drawable, 0, 0, width, height);
    return { bytes: await toJpegBytes(canvas, quality), width, height };
  } finally {
    releaseCanvas(canvas);
  }
};

export const encodeJpeg: JpegEncoder = async (source, settings) => {
  if (source.kind === 'jpeg') {
    // The app's CSP allows data: images, not blob: ones
    const url = await toDataUrl(withoutJpegMetadata(source.bytes), 'image/jpeg');
    const element = await loadImage(url);
    return encodeDrawable(element, element.naturalWidth, element.naturalHeight, settings);
  }
  const canvas = drawRawImage(source);
  try {
    return await encodeDrawable(canvas, source.width, source.height, settings);
  } finally {
    releaseCanvas(canvas);
  }
};
