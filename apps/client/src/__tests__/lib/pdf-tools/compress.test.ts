import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { compressPdf, type CompressionLevel } from '@/lib/pdf-tools/compress';
import {
  withoutJpegMetadata,
  type EncodedJpeg,
  type ImageSource,
  type JpegSettings,
} from '@/lib/pdf-tools/jpeg-encoder';
import { readJpegOrientation } from '@/lib/pdf-tools/jpeg-orientation';
import {
  contentOf,
  fakeTauri,
  files,
  makeEncryptedPdf,
  makeJpeg,
  makeNumberedPdf,
  notAPdf,
  openOutput,
  resetDisk,
} from './fixtures';

vi.mock('@/lib/tauri-api', async () => ({ TauriAPI: (await import('./fixtures')).fakeTauri }));

const IMAGE_BYTES = 50_000;

/** JPEG headers followed by filler, as heavy as a real photo. */
const makeHeavyJpeg = (width: number, height: number): Uint8Array => {
  const jpeg = new Uint8Array(IMAGE_BYTES).fill(0x55);
  jpeg.set(makeJpeg(width, height));
  return jpeg;
};

const makePhotoPdf = async (photoCount = 1): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  for (let index = 0; index < photoCount; index += 1) {
    const page = doc.addPage([400, 300]);
    page.drawText('Selectable text', { size: 12, x: 10, y: 10 });
    page.drawImage(await doc.embedJpg(makeHeavyJpeg(3000, 2000)), { x: 0, y: 50, width: 300 });
  }
  return doc.save();
};

/** Stands in for the canvas: scales the size, and returns `size` bytes. */
const fakeEncoder = (size: number) =>
  vi.fn(
    async (_source: ImageSource, { maxDimension }: JpegSettings): Promise<EncodedJpeg> => ({
      bytes: new Uint8Array(size).fill(0x11),
      width: maxDimension,
      height: Math.round((maxDimension * 2) / 3),
    }),
  );

const imagesOf = (doc: PDFDocument): PDFRawStream[] =>
  doc.context
    .enumerateIndirectObjects()
    .map(([, object]) => object)
    .filter(
      (object): object is PDFRawStream =>
        object instanceof PDFRawStream &&
        object.dict.lookup(PDFName.of('Subtype')) === PDFName.of('Image'),
    );

const entryOf = (image: PDFRawStream, key: string): string | undefined =>
  image.dict.lookup(PDFName.of(key))?.toString();

describe('compressPdf', () => {
  beforeEach(resetDisk);

  it('writes nothing for a PDF without images', async () => {
    const original = await makeNumberedPdf(3);
    files.set('/d/text.pdf', original);
    const encode = fakeEncoder(10);
    const onProgress = vi.fn();

    const result = await compressPdf('/d/text.pdf', 'strong', { encode, onProgress });

    expect(result).toEqual({
      status: 'not-smaller',
      originalSize: original.length,
      compressedSize: original.length,
    });
    expect(encode).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });

  it.each([
    ['encrypted', makeEncryptedPdf],
    ['corrupt', async () => notAPdf()],
  ])('names an %s file and writes nothing', async (code, makeBad) => {
    files.set('/d/problem.pdf', await makeBad());

    await expect(compressPdf('/d/problem.pdf', 'medium')).rejects.toMatchObject({
      code,
      path: '/d/problem.pdf',
      message: expect.stringContaining('problem.pdf'),
    });
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });

  it('replaces images and keeps the text and the source', async () => {
    const original = await makePhotoPdf(2);
    const before = Array.from(original);
    files.set('/d/scan.pdf', original);
    const onProgress = vi.fn();

    const result = await compressPdf('/d/scan.pdf', 'medium', {
      encode: fakeEncoder(1000),
      onProgress,
    });

    const output = files.get('/d/scan (compressed).pdf');
    expect(result).toEqual({
      status: 'compressed',
      outputPath: '/d/scan (compressed).pdf',
      originalSize: original.length,
      compressedSize: output?.length,
    });
    expect(output?.length).toBeLessThan(original.length);
    expect(Array.from(original)).toEqual(before);
    expect(onProgress.mock.calls).toEqual([
      [1, 2],
      [2, 2],
    ]);

    const doc = await openOutput('/d/scan (compressed).pdf');
    const sourceDoc = await PDFDocument.load(original);
    expect(doc.getPages().map(contentOf)).toEqual(sourceDoc.getPages().map(contentOf));
    expect(contentOf(doc.getPage(0))).toContain('Tj');
    expect(imagesOf(doc)).toHaveLength(2);
    for (const image of imagesOf(doc)) {
      expect(image.getContentsSize()).toBe(1000);
      expect(entryOf(image, 'Width')).toBe('1500');
      expect(entryOf(image, 'Height')).toBe('1000');
      expect(entryOf(image, 'Filter')).toBe('/DCTDecode');
    }
  });

  it.each<[CompressionLevel, JpegSettings]>([
    ['light', { quality: 0.85, maxDimension: 2200 }],
    ['medium', { quality: 0.65, maxDimension: 1500 }],
    ['strong', { quality: 0.45, maxDimension: 1000 }],
  ])('encodes with the %s preset', async (level, settings) => {
    files.set('/d/scan.pdf', await makePhotoPdf());
    const encode = fakeEncoder(1000);

    await compressPdf('/d/scan.pdf', level, { encode });

    expect(encode).toHaveBeenCalledTimes(1);
    expect(encode.mock.calls[0][0].kind).toBe('jpeg');
    expect(encode.mock.calls[0][1]).toEqual(settings);
  });

  it('does not overwrite an earlier result', async () => {
    const earlier = notAPdf();
    files.set('/d/scan.pdf', await makePhotoPdf());
    files.set('/d/scan (compressed).pdf', earlier);

    const result = await compressPdf('/d/scan.pdf', 'medium', { encode: fakeEncoder(1000) });

    expect(result).toMatchObject({ outputPath: '/d/scan (compressed) 2.pdf' });
    expect(files.get('/d/scan (compressed).pdf')).toBe(earlier);
  });

  it.each([IMAGE_BYTES, IMAGE_BYTES + 1])(
    'leaves an image alone when the new one takes %i bytes',
    async (size) => {
      files.set('/d/scan.pdf', await makePhotoPdf());

      const result = await compressPdf('/d/scan.pdf', 'light', { encode: fakeEncoder(size) });

      expect(result.status).toBe('not-smaller');
      expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
    },
  );

  it('leaves an image alone when it cannot be decoded, and goes on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    files.set('/d/scan.pdf', await makePhotoPdf(2));
    const encode = fakeEncoder(1000);
    encode.mockRejectedValueOnce(new Error('Unsupported or damaged image'));

    const result = await compressPdf('/d/scan.pdf', 'medium', { encode });

    expect(result.status).toBe('compressed');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    const sizes = imagesOf(await openOutput('/d/scan (compressed).pdf')).map((image) =>
      image.getContentsSize(),
    );
    expect(sizes.sort((a, b) => a - b)).toEqual([1000, IMAGE_BYTES]);
  });
});

describe('images stored without JPEG', () => {
  beforeEach(resetDisk);

  /** A PDF with one image XObject made of `data`, plus what `dict` refers to. */
  const makeFlatePdf = async (
    data: Uint8Array,
    makeDict: (doc: PDFDocument) => Parameters<PDFDocument['context']['flateStream']>[1],
  ): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    doc.addPage();
    const image = doc.context.flateStream(data, {
      Type: 'XObject',
      Subtype: 'Image',
      BitsPerComponent: 8,
      ...makeDict(doc),
    });
    doc.context.register(image);
    return doc.save();
  };

  it('undoes the PNG row filters', async () => {
    // Two RGB pixels per row. Every filter: none, sub, up, average, Paeth
    const rows = [
      [0, 10, 20, 30, 40, 50, 60],
      [1, 10, 20, 30, 5, 5, 5],
      [2, 1, 1, 1, 1, 1, 1],
      [3, 10, 10, 10, 10, 10, 10],
      [4, 1, 1, 1, 1, 1, 1],
    ];
    files.set(
      '/d/a.pdf',
      await makeFlatePdf(new Uint8Array(rows.flat()), () => ({
        Width: 2,
        Height: 5,
        ColorSpace: 'DeviceRGB',
        DecodeParms: { Predictor: 15, Colors: 3, Columns: 2 },
      })),
    );
    const encode = fakeEncoder(1000);

    await compressPdf('/d/a.pdf', 'medium', { encode });

    const [source] = encode.mock.calls[0];
    expect(source).toMatchObject({ kind: 'raw', components: 3, width: 2, height: 5 });
    expect(source.kind === 'raw' && Array.from(source.samples)).toEqual([
      ...[10, 20, 30, 40, 50, 60],
      ...[10, 20, 30, 15, 25, 35],
      ...[11, 21, 31, 16, 26, 36],
      ...[15, 20, 25, 25, 33, 40],
      ...[16, 21, 26, 26, 34, 41],
    ]);
  });

  it('replaces a gray image but not its mask', async () => {
    const noise = Uint8Array.from({ length: 100 * 100 }, (_, index) => (index * 7919) % 251);
    const size = { Width: 100, Height: 100, ColorSpace: 'DeviceGray' };
    files.set(
      '/d/a.pdf',
      await makeFlatePdf(noise, (doc) => ({
        ...size,
        SMask: doc.context.register(
          doc.context.flateStream(noise, {
            Type: 'XObject',
            Subtype: 'Image',
            BitsPerComponent: 8,
            ...size,
          }),
        ),
      })),
    );
    const encode = fakeEncoder(20);

    const result = await compressPdf('/d/a.pdf', 'medium', { encode });

    expect(result.status).toBe('compressed');
    expect(encode).toHaveBeenCalledTimes(1);
    const images = imagesOf(await openOutput('/d/a (compressed).pdf'));
    const replaced = images.find((image) => entryOf(image, 'Filter') === '/DCTDecode');
    const mask = images.find((image) => entryOf(image, 'Filter') === '/FlateDecode');
    // The canvas writes three components, whatever the source had
    expect(replaced && entryOf(replaced, 'ColorSpace')).toBe('/DeviceRGB');
    expect(replaced?.dict.lookup(PDFName.of('SMask'))).toBe(mask);
    expect(mask && entryOf(mask, 'ColorSpace')).toBe('/DeviceGray');
    expect(mask?.dict.lookup(PDFName.of('Width'), PDFNumber).asNumber()).toBe(100);
  });

  it.each([
    ['CMYK', { ColorSpace: 'DeviceCMYK' }],
    ['1-bit', { ColorSpace: 'DeviceGray', BitsPerComponent: 1 }],
    ['inverted', { ColorSpace: 'DeviceGray', Decode: [1, 0] }],
    ['color-keyed', { ColorSpace: 'DeviceGray', Mask: [0, 0] }],
  ])('leaves a %s image alone', async (_kind, dict) => {
    files.set(
      '/d/a.pdf',
      await makeFlatePdf(new Uint8Array(4096), () => ({ Width: 32, Height: 32, ...dict })),
    );
    const encode = fakeEncoder(1);

    const result = await compressPdf('/d/a.pdf', 'strong', { encode });

    expect(result.status).toBe('not-smaller');
    expect(encode).not.toHaveBeenCalled();
  });
});

describe('withoutJpegMetadata', () => {
  it('drops EXIF data, which PDF viewers ignore', () => {
    const jpeg = withoutJpegMetadata(makeJpeg(4, 2, 6));

    expect(readJpegOrientation(jpeg)).toBe(1);
    expect(Array.from(jpeg)).toEqual(Array.from(makeJpeg(4, 2)));
  });
});
