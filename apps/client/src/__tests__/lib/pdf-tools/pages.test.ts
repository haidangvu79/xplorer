import { describe, it, expect, vi, beforeEach } from 'vitest';
import { extractPdfPages, parsePageRange, rotatePdfPages, splitPdf } from '@/lib/pdf-tools/pages';
import {
  directories,
  fakeTauri,
  files,
  makeEncryptedPdf,
  makeNumberedPdf,
  makePdf,
  notAPdf,
  openOutput,
  resetDisk,
  widthsOf,
} from './fixtures';

vi.mock('@/lib/tauri-api', async () => ({ TauriAPI: (await import('./fixtures')).fakeTauri }));

const badPdfs: Array<[string, () => Promise<Uint8Array>]> = [
  ['encrypted', makeEncryptedPdf],
  ['corrupt', async () => notAPdf()],
];

describe('parsePageRange', () => {
  it.each([
    ['1-3, 5', [1, 2, 3, 5]],
    ['7', [7]],
    ['10', [10]],
    ['2 - 4', [2, 3, 4]],
    ['5, 1-3, 2, 5', [1, 2, 3, 5]],
  ])('reads "%s"', (input, expected) => {
    expect(parsePageRange(input, 10)).toEqual(expected);
  });

  it.each([
    ['', 'empty'],
    [',', 'empty'],
    ['0', 'outOfBounds'],
    ['11', 'outOfBounds'],
    ['3-1', 'reversed'],
    ['abc', 'invalid'],
  ])('rejects "%s" as %s', (input, code) => {
    expect(() => parsePageRange(input, 10)).toThrow(expect.objectContaining({ code }));
  });
});

describe('splitPdf', () => {
  beforeEach(resetDisk);

  it('writes one PDF per page in a directory named after the source', async () => {
    files.set('/d/report.pdf', await makeNumberedPdf(3));

    const directory = await splitPdf('/d/report.pdf');

    expect(directory).toBe('/d/report');
    expect(directories).toEqual(new Set(['/d/report']));
    expect([...files.keys()]).toEqual([
      '/d/report.pdf',
      '/d/report/report p1.pdf',
      '/d/report/report p2.pdf',
      '/d/report/report p3.pdf',
    ]);
    for (const page of [1, 2, 3]) {
      const single = await openOutput(`/d/report/report p${page}.pdf`);
      expect(widthsOf(single)).toEqual([100 + page]);
    }
  });

  it('uses a new directory when the name is taken', async () => {
    files.set('/d/report.pdf', await makeNumberedPdf(1));
    directories.add('/d/report');

    expect(await splitPdf('/d/report.pdf')).toBe('/d/report 2');
    expect(files.has('/d/report 2/report p1.pdf')).toBe(true);
  });

  it.each(badPdfs)('names the %s file and writes nothing', async (code, makeBad) => {
    files.set('/d/problem.pdf', await makeBad());

    await expect(splitPdf('/d/problem.pdf')).rejects.toMatchObject({
      code,
      message: expect.stringContaining('problem.pdf'),
    });
    expect(fakeTauri.createDirRecursive).not.toHaveBeenCalled();
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });

  it('removes the pages already written when a later one fails', async () => {
    files.set('/d/report.pdf', await makeNumberedPdf(3));
    fakeTauri.writeBinaryFile
      .mockImplementationOnce(async (path, data) => {
        files.set(path, data);
      })
      .mockRejectedValueOnce(new Error('Disk full'));

    await expect(splitPdf('/d/report.pdf')).rejects.toThrow('Disk full');

    expect(fakeTauri.removeFile).toHaveBeenCalledWith('/d/report/report p1.pdf');
    expect([...files.keys()]).toEqual(['/d/report.pdf']);
    expect(directories.size).toBe(0);
  });
});

describe('extractPdfPages', () => {
  beforeEach(resetDisk);

  it('copies the chosen pages and leaves the source untouched', async () => {
    const source = await makeNumberedPdf(6);
    const before = Array.from(source);
    files.set('/d/report.pdf', source);

    const output = await extractPdfPages('/d/report.pdf', '5, 1-3');

    expect(output).toBe('/d/report p1-3,5.pdf');
    expect(widthsOf(await openOutput(output))).toEqual([101, 102, 103, 105]);
    expect(Array.from(files.get('/d/report.pdf') ?? [])).toEqual(before);
  });

  it.each(['', '0', '4', '3-1', 'abc'])('writes nothing for the range "%s"', async (range) => {
    files.set('/d/report.pdf', await makeNumberedPdf(3));

    await expect(extractPdfPages('/d/report.pdf', range)).rejects.toMatchObject({
      name: 'PageRangeError',
      pageCount: 3,
    });
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });
});

describe('rotatePdfPages', () => {
  beforeEach(resetDisk);

  it.each([
    ['left' as const, [270, 0, 180]],
    ['right' as const, [90, 180, 0]],
  ])('turns every page %s on top of its own rotation', async (direction, expected) => {
    const source = await makePdf([
      { size: [200, 300] },
      { size: [210, 300], rotate: 90 },
      { size: [220, 300], rotate: 270 },
    ]);
    const before = Array.from(source);
    files.set('/d/scan.pdf', source);

    const output = await rotatePdfPages('/d/scan.pdf', direction);

    expect(output).toBe('/d/scan (rotated).pdf');
    const doc = await openOutput(output);
    expect(widthsOf(doc)).toEqual([200, 210, 220]);
    expect(doc.getPages().map((page) => page.getRotation().angle)).toEqual(expected);
    expect(Array.from(files.get('/d/scan.pdf') ?? [])).toEqual(before);
  });

  it.each(badPdfs)('names the %s file and writes nothing', async (code, makeBad) => {
    files.set('/d/problem.pdf', await makeBad());

    await expect(rotatePdfPages('/d/problem.pdf', 'right')).rejects.toMatchObject({
      code,
      message: expect.stringContaining('problem.pdf'),
    });
    expect(fakeTauri.writeBinaryFile).not.toHaveBeenCalled();
  });
});
