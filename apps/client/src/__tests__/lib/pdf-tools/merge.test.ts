import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mergeToPdf } from '@/lib/pdf-tools/merge';
import {
  fakeTauri,
  files,
  makeEncryptedPdf,
  makeJpeg,
  makeNumberedPdf,
  makePdf,
  notAPdf,
  openOutput,
  resetDisk,
  widthsOf,
} from './fixtures';

vi.mock('@/lib/tauri-api', async () => ({ TauriAPI: (await import('./fixtures')).fakeTauri }));

describe('mergeToPdf', () => {
  beforeEach(resetDisk);

  it('merges in natural file name order, whatever the selection order', async () => {
    files.set('/d/part 10.pdf', await makePdf([{ size: [310, 400] }]));
    files.set('/d/part 2.pdf', await makePdf([{ size: [302, 400] }]));
    files.set('/d/Part 1.pdf', await makeNumberedPdf(2));

    const output = await mergeToPdf(['/d/part 10.pdf', '/d/part 2.pdf', '/d/Part 1.pdf']);

    expect(output).toBe('/d/Part 1 (merged).pdf');
    expect(widthsOf(await openOutput(output))).toEqual([101, 102, 302, 310]);
  });

  it('keeps landscape and rotated pages as they are', async () => {
    files.set('/d/a.pdf', await makePdf([{ size: [200, 300] }, { size: [300, 200] }]));
    files.set('/d/b.pdf', await makePdf([{ size: [210, 310], rotate: 90 }]));

    const pages = (await openOutput(await mergeToPdf(['/d/a.pdf', '/d/b.pdf']))).getPages();

    expect(pages.map((page) => page.getSize())).toEqual([
      { width: 200, height: 300 },
      { width: 300, height: 200 },
      { width: 210, height: 310 },
    ]);
    expect(pages.map((page) => page.getRotation().angle)).toEqual([0, 0, 90]);
  });

  it('turns images into pages between PDFs', async () => {
    files.set('/d/1.pdf', await makeNumberedPdf(1));
    files.set('/d/2.jpg', makeJpeg(400, 200));
    files.set('/d/3.pdf', await makeNumberedPdf(1));

    const output = await mergeToPdf(['/d/3.pdf', '/d/2.jpg', '/d/1.pdf']);

    expect(widthsOf(await openOutput(output))).toEqual([101, 400, 101]);
  });

  it('does not change the sources or overwrite an earlier result', async () => {
    const first = await makeNumberedPdf(1);
    const second = await makeNumberedPdf(2);
    const earlier = notAPdf();
    const before = [first, second, earlier].map((bytes) => Array.from(bytes));
    files.set('/d/a.pdf', first);
    files.set('/d/b.pdf', second);
    files.set('/d/a (merged).pdf', earlier);

    const output = await mergeToPdf(['/d/a.pdf', '/d/b.pdf']);

    expect(output).toBe('/d/a (merged) 2.pdf');
    expect([first, second, earlier].map((bytes) => Array.from(bytes))).toEqual(before);
  });

  it.each([
    ['encrypted', makeEncryptedPdf],
    ['corrupt', async () => notAPdf()],
  ])('names the %s file and writes nothing', async (code, makeBad) => {
    files.set('/d/good.pdf', await makeNumberedPdf(1));
    files.set('/d/problem.pdf', await makeBad());

    const merging = mergeToPdf(['/d/good.pdf', '/d/problem.pdf']);

    await expect(merging).rejects.toMatchObject({
      code,
      path: '/d/problem.pdf',
      message: expect.stringContaining('problem.pdf'),
    });
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });

  it('names a file that cannot be read', async () => {
    files.set('/d/good.pdf', await makeNumberedPdf(1));
    await expect(mergeToPdf(['/d/good.pdf', '/d/missing.pdf'])).rejects.toMatchObject({
      code: 'unreadable',
      message: expect.stringContaining('missing.pdf'),
    });
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });

  it('needs at least two files', async () => {
    await expect(mergeToPdf(['/d/a.pdf'])).rejects.toThrow();
  });
});
