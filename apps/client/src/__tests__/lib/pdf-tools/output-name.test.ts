import { describe, it, expect } from 'vitest';
import {
  compressedPdfPath,
  extractedPdfPath,
  findAvailablePath,
  findAvailablePathAsync,
  imagesPdfPath,
  mergedPdfPath,
  rotatedPdfPath,
  sanitizeRangeLabel,
  splitDirectoryPath,
  splitPagePath,
  splitPath,
} from '@/lib/pdf-tools/output-name';

const takenIn =
  (...paths: string[]) =>
  (candidate: string): boolean =>
    paths.includes(candidate);

describe('splitPath', () => {
  it.each([
    ['/a/b/c.pdf', '/a/b/', 'c', '.pdf'],
    ['C:\\a\\b\\c.pdf', 'C:\\a\\b\\', 'c', '.pdf'],
    ['C:/a/b/c.pdf', 'C:/a/b/', 'c', '.pdf'],
    ['C:\\a/b\\c.pdf', 'C:\\a/b\\', 'c', '.pdf'],
    ['\\\\server\\share\\c.pdf', '\\\\server\\share\\', 'c', '.pdf'],
    ['/c.pdf', '/', 'c', '.pdf'],
    ['c.pdf', '', 'c', '.pdf'],
    ['/a/report.v2.final.pdf', '/a/', 'report.v2.final', '.pdf'],
    ['/a/.hidden', '/a/', '.hidden', ''],
    ['/a/.hidden.pdf', '/a/', '.hidden', '.pdf'],
    ['/a.b/report', '/a.b/', 'report', ''],
    ['/a/odd\\name.pdf', '/a/', 'odd\\name', '.pdf'],
  ])('splits %s', (path, dir, stem, extension) => {
    expect(splitPath(path)).toEqual({ dir, stem, extension });
  });
});

describe('output paths', () => {
  it('adds the fixed suffix next to the source', () => {
    expect(mergedPdfPath('/a/b/c.pdf')).toBe('/a/b/c (merged).pdf');
    expect(compressedPdfPath('/a/b/c.pdf')).toBe('/a/b/c (compressed).pdf');
    expect(rotatedPdfPath('/a/b/c.pdf')).toBe('/a/b/c (rotated).pdf');
  });

  it('keeps the separators of Windows paths', () => {
    expect(mergedPdfPath('C:\\a\\b\\c.pdf')).toBe('C:\\a\\b\\c (merged).pdf');
    expect(mergedPdfPath('C:/a/b/c.pdf')).toBe('C:/a/b/c (merged).pdf');
  });

  it('only drops the last extension', () => {
    expect(rotatedPdfPath('/a/report.v2.final.pdf')).toBe('/a/report.v2.final (rotated).pdf');
  });

  it('handles names without an extension and dotfiles', () => {
    expect(rotatedPdfPath('/a/report')).toBe('/a/report (rotated).pdf');
    expect(rotatedPdfPath('/a/.hidden')).toBe('/a/.hidden (rotated).pdf');
  });

  it('always writes a lower-case .pdf extension', () => {
    expect(rotatedPdfPath('/a/SCAN.PDF')).toBe('/a/SCAN (rotated).pdf');
  });

  it('names a PDF made from images after the first image', () => {
    expect(imagesPdfPath('/a/photo.jpg')).toBe('/a/photo.pdf');
    expect(imagesPdfPath('C:\\a\\IMG.0001.png')).toBe('C:\\a\\IMG.0001.pdf');
  });

  it('puts the page range in the name of extracted pages', () => {
    expect(extractedPdfPath('/a/report.pdf', '1-3, 5')).toBe('/a/report p1-3,5.pdf');
  });
});

describe('sanitizeRangeLabel', () => {
  it.each([
    ['1-3, 5', '1-3,5'],
    [' 1 - 3 ,\t5\n', '1-3,5'],
    ['1–3', '1-3'],
    ['1/3', '1-3'],
    ['1:3\\4*5?6"7<8>9|10', '1-3-4-5-6-7-8-9-10'],
    ['../5', '5'],
    ['1-3,', '1-3'],
  ])('turns %j into %j', (label, expected) => {
    expect(sanitizeRangeLabel(label)).toBe(expected);
  });
});

describe('split paths', () => {
  it('uses the stem as the directory', () => {
    expect(splitDirectoryPath('/a/report.pdf')).toBe('/a/report');
    expect(splitDirectoryPath('C:\\a\\report.v2.pdf')).toBe('C:\\a\\report.v2');
  });

  it('drops trailing dots and spaces that Windows would strip', () => {
    expect(splitDirectoryPath('C:\\a\\report .pdf')).toBe('C:\\a\\report');
    expect(splitDirectoryPath('C:\\a\\report..pdf')).toBe('C:\\a\\report');
  });

  it('names page files after the source, with the separator of the directory', () => {
    expect(splitPagePath('/a/report', '/a/report.pdf', 1)).toBe('/a/report/report p1.pdf');
    expect(splitPagePath('C:\\a\\report', 'C:\\a\\report.pdf', 12)).toBe(
      'C:\\a\\report\\report p12.pdf',
    );
    expect(splitPagePath('C:/a/report', 'C:/a/report.pdf', 2)).toBe('C:/a/report/report p2.pdf');
    expect(splitPagePath('report', 'report.pdf', 1)).toBe('report/report p1.pdf');
  });

  it('keeps the source stem when the directory was renumbered', () => {
    expect(splitPagePath('/a/report 2', '/a/report.pdf', 1)).toBe('/a/report 2/report p1.pdf');
  });
});

describe('findAvailablePath', () => {
  it('returns the path unchanged when it is free', () => {
    expect(findAvailablePath('/a/c (merged).pdf', () => false)).toBe('/a/c (merged).pdf');
  });

  it('adds 2, then 3, before the extension', () => {
    const path = '/a/c (merged).pdf';
    expect(findAvailablePath(path, takenIn(path))).toBe('/a/c (merged) 2.pdf');
    expect(findAvailablePath(path, takenIn(path, '/a/c (merged) 2.pdf'))).toBe(
      '/a/c (merged) 3.pdf',
    );
  });

  it('handles Windows paths and multi-dot names', () => {
    const path = 'C:\\a.b\\report.v2.pdf';
    expect(findAvailablePath(path, takenIn(path))).toBe('C:\\a.b\\report.v2 2.pdf');
  });

  it('adds the number after the whole name of a directory', () => {
    const path = '/a/report.v2';
    expect(findAvailablePath(path, takenIn(path), 'directory')).toBe('/a/report.v2 2');
    expect(findAvailablePath(path, takenIn(path, '/a/report.v2 2'), 'directory')).toBe(
      '/a/report.v2 3',
    );
  });

  it('avoids the source itself when a PDF without extension is split', () => {
    const source = '/a/report';
    expect(findAvailablePath(splitDirectoryPath(source), takenIn(source), 'directory')).toBe(
      '/a/report 2',
    );
  });

  it('throws instead of looping forever', () => {
    expect(() => findAvailablePath('/a/c.pdf', () => true)).toThrow('/a/c.pdf');
  });
});

describe('findAvailablePathAsync', () => {
  it('returns the path unchanged when it is free', async () => {
    await expect(findAvailablePathAsync('/a/c.pdf', async () => false)).resolves.toBe('/a/c.pdf');
  });

  it('numbers files and directories like the sync version', async () => {
    const isTaken = takenIn('/a/c.pdf', '/a/c 2.pdf', '/a/v1.2');
    const isTakenAsync = async (candidate: string) => isTaken(candidate);

    await expect(findAvailablePathAsync('/a/c.pdf', isTakenAsync)).resolves.toBe('/a/c 3.pdf');
    await expect(findAvailablePathAsync('/a/v1.2', isTakenAsync, 'directory')).resolves.toBe(
      '/a/v1.2 2',
    );
  });

  it('passes on a failed check', async () => {
    const isTaken = () => Promise.reject(new Error('Access denied'));
    await expect(findAvailablePathAsync('/a/c.pdf', isTaken)).rejects.toThrow('Access denied');
  });
});
