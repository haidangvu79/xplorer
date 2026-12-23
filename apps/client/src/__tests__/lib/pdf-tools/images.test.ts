import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { imagesToPdf } from '@/lib/pdf-tools/images';
import { orientationMatrix, readJpegOrientation, swapsSides } from '@/lib/pdf-tools/jpeg-orientation';
import {
  contentOf,
  fakeTauri,
  files,
  makeJpeg,
  makePng,
  openOutput,
  resetDisk,
  toJpegDataUrl,
} from './fixtures';

vi.mock('@/lib/tauri-api', async () => ({ TauriAPI: (await import('./fixtures')).fakeTauri }));

/** jsdom does not decode images, so say whether the webview could. */
const stubWebviewImage = (canDecode: boolean) => {
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 40;
    naturalHeight = 30;

    set src(_url: string) {
      queueMicrotask(() => (canDecode ? this.onload?.() : this.onerror?.()));
    }
  }
  vi.stubGlobal('Image', FakeImage);
};

const notAnImage = (): Uint8Array => new TextEncoder().encode('This is not an image');

describe('imagesToPdf', () => {
  beforeEach(() => {
    resetDisk();
    stubWebviewImage(false);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('puts JPEG and PNG images in one PDF, in file name order', async () => {
    files.set('/d/photo 10.jpg', makeJpeg(300, 100));
    files.set('/d/photo 2.png', makePng());
    files.set('/d/photo 1.jpeg', makeJpeg(400, 200));

    const output = await imagesToPdf(['/d/photo 10.jpg', '/d/photo 2.png', '/d/photo 1.jpeg']);

    expect(output).toBe('/d/photo 1.pdf');
    const pages = (await openOutput(output)).getPages();
    expect(pages.map((page) => page.getSize())).toEqual([
      { width: 400, height: 200 },
      { width: 1, height: 1 },
      { width: 300, height: 100 },
    ]);
  });

  it('turns a photo upright from its EXIF orientation', async () => {
    files.set('/d/photo.jpg', makeJpeg(400, 200, 6));

    const [page] = (await openOutput(await imagesToPdf(['/d/photo.jpg']))).getPages();

    expect(page.getSize()).toEqual({ width: 200, height: 400 });
    expect(contentOf(page)).toContain('0 -1 1 0 0 400 cm');
  });

  it('redraws formats that pdf-lib cannot embed', async () => {
    stubWebviewImage(true);
    const context = { fillRect: vi.fn(), drawImage: vi.fn() };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const toDataURL = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue(toJpegDataUrl(makeJpeg(40, 30)));
    files.set('/d/photo.webp', notAnImage());

    try {
      const [page] = (await openOutput(await imagesToPdf(['/d/photo.webp']))).getPages();

      expect(context.drawImage).toHaveBeenCalledTimes(1);
      expect(page.getSize()).toEqual({ width: 40, height: 30 });
    } finally {
      getContext.mockRestore();
      toDataURL.mockRestore();
    }
  });

  it.each([
    ['unsupported', 'problem.heic', notAnImage()],
    ['misnamed', 'problem.png', notAnImage()],
    ['truncated', 'problem.jpg', new Uint8Array([0xff, 0xd8, 0xff])],
  ])('names an %s image and writes nothing', async (_kind, name, bytes) => {
    files.set('/d/good.jpg', makeJpeg(400, 200));
    files.set(`/d/${name}`, bytes);

    await expect(imagesToPdf(['/d/good.jpg', `/d/${name}`])).rejects.toMatchObject({
      code: 'badImage',
      path: `/d/${name}`,
      message: expect.stringContaining(name),
    });
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });

  it('names an image that cannot be read', async () => {
    files.set('/d/good.jpg', makeJpeg(400, 200));

    await expect(imagesToPdf(['/d/good.jpg', '/d/missing.jpg'])).rejects.toMatchObject({
      code: 'unreadable',
      message: expect.stringContaining('missing.jpg'),
    });
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });

  it('needs at least one image', async () => {
    await expect(imagesToPdf([])).rejects.toThrow();
  });
});

describe('JPEG orientation', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('reads EXIF orientation %i', (orientation) => {
    expect(readJpegOrientation(makeJpeg(4, 2, orientation))).toBe(orientation);
  });

  it.each([
    ['missing', makeJpeg(4, 2)],
    ['out of range', makeJpeg(4, 2, 9)],
    ['truncated', makeJpeg(4, 2, 6).slice(0, 20)],
  ])('is upright when the tag is %s', (_problem, jpeg) => {
    expect(readJpegOrientation(jpeg)).toBe(1);
  });

  // Where the first pixel of the file belongs, by the EXIF standard
  it.each([
    [1, 'top left'],
    [2, 'top right'],
    [3, 'bottom right'],
    [4, 'bottom left'],
    [5, 'top left'],
    [6, 'top right'],
    [7, 'bottom right'],
    [8, 'bottom left'],
  ])('orientation %i fills the page, with the first pixel at the %s', (orientation, corner) => {
    const [width, height] = [400, 200];
    const [pageWidth, pageHeight] = swapsSides(orientation) ? [height, width] : [width, height];
    const [a, b, c, d, e, f] = orientationMatrix(orientation, width, height);
    const place = (x: number, y: number) => ({ x: a * x + c * y + e, y: b * x + d * y + f });

    const corners = [place(0, 0), place(width, 0), place(0, height), place(width, height)];
    const xs = corners.map(({ x }) => x);
    const ys = corners.map(({ y }) => y);

    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, pageWidth]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([0, pageHeight]);
    expect(place(0, height)).toEqual({
      x: corner.endsWith('right') ? pageWidth : 0,
      y: corner.startsWith('top') ? pageHeight : 0,
    });
  });
});
