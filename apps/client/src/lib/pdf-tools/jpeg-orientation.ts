/**
 * EXIF orientation of a JPEG. PDF viewers ignore EXIF, so an embedded photo has
 * to be turned when it is drawn on the page.
 */

const MARKER_APP1 = 0xe1;
const MARKER_START_OF_SCAN = 0xda;
const EXIF_SIGNATURE = 0x45786966; // "Exif"
const LITTLE_ENDIAN = 0x4949; // "II"
const ORIENTATION_TAG = 0x0112;

const readOrientationTag = (view: DataView, tiffStart: number): number => {
  const littleEndian = view.getUint16(tiffStart) === LITTLE_ENDIAN;
  const directory = tiffStart + view.getUint32(tiffStart + 4, littleEndian);
  const entryCount = view.getUint16(directory, littleEndian);
  for (let index = 0; index < entryCount; index += 1) {
    const entry = directory + 2 + index * 12;
    if (view.getUint16(entry, littleEndian) === ORIENTATION_TAG) {
      const value = view.getUint16(entry + 8, littleEndian);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
};

const findOrientation = (view: DataView): number => {
  let position = 2;
  while (position + 4 <= view.byteLength) {
    if (view.getUint8(position) !== 0xff) return 1;
    const marker = view.getUint8(position + 1);
    if (marker === MARKER_START_OF_SCAN) return 1;
    if (marker === 0xff) {
      // Fill byte before a marker
      position += 1;
    } else if (marker === MARKER_APP1 && view.getUint32(position + 4) === EXIF_SIGNATURE) {
      return readOrientationTag(view, position + 10);
    } else {
      position += 2 + view.getUint16(position + 2);
    }
  }
  return 1;
};

/** 1 to 8 as in the EXIF standard; 1 (upright) when missing or unreadable. */
export const readJpegOrientation = (bytes: Uint8Array): number => {
  try {
    return findOrientation(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } catch {
    // Truncated EXIF data: the image itself may still be fine
    return 1;
  }
};

/** `[a, b, c, d, e, f]` of a PDF transformation matrix. */
export type Matrix = [number, number, number, number, number, number];

/** Orientations 5 to 8 swap width and height. */
export const swapsSides = (orientation: number): boolean => orientation >= 5;

/** Matrix that turns an image drawn at the origin, `width` x `height`, upright. */
export const orientationMatrix = (orientation: number, width: number, height: number): Matrix => {
  switch (orientation) {
    case 2:
      return [-1, 0, 0, 1, width, 0];
    case 3:
      return [-1, 0, 0, -1, width, height];
    case 4:
      return [1, 0, 0, -1, 0, height];
    case 5:
      return [0, -1, -1, 0, height, width];
    case 6:
      return [0, -1, 1, 0, 0, width];
    case 7:
      return [0, 1, 1, 0, 0, 0];
    case 8:
      return [0, 1, -1, 0, height, 0];
    default:
      return [1, 0, 0, 1, 0, 0];
  }
};
