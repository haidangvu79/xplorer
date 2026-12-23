import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { ContextMenuFactory, type ContextMenuAction } from '@/lib/context-menu-factory';
import { buildPdfMenuItem } from '@/lib/pdf-tools/pdf-menu';
import type { FileEntry } from '@/lib/tauri-api';
import { saveAdvancedFeatures } from '@/lib/ui-state';

const actions = {
  mergeToPdf: vi.fn(),
  imagesToPdf: vi.fn(),
  splitPdf: vi.fn(),
  extractPdfPages: vi.fn(),
  rotatePdf: vi.fn(),
  compressPdfs: vi.fn(),
};

const entry = (name: string, isDir = false): FileEntry => ({
  name,
  path: `/Users/u/${name}`,
  size: 0,
  modified: 0,
  is_dir: isDir,
  file_type: isDir ? 'folder' : (name.split('.').pop() ?? ''),
});

const ids = (item: ContextMenuItem | null | undefined): string[] =>
  (item?.submenu ?? []).map(({ id }) => id);

const click = (item: ContextMenuItem | null, id: string) =>
  item?.submenu?.find((child) => child.id === id)?.action?.();

const SINGLE_PDF_IDS = [
  'pdf-split',
  'pdf-extract',
  'pdf-compress',
  'pdf-rotate-left',
  'pdf-rotate-right',
];

describe('buildPdfMenuItem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('offers the page tools for one PDF', () => {
    const file = entry('a.PDF');
    const item = buildPdfMenuItem([file], actions);

    expect(ids(item)).toEqual(SINGLE_PDF_IDS);
    SINGLE_PDF_IDS.forEach((id) => click(item, id));
    expect(actions.splitPdf).toHaveBeenCalledWith(file);
    expect(actions.extractPdfPages).toHaveBeenCalledWith(file);
    expect(actions.compressPdfs).toHaveBeenCalledWith([file]);
    expect(actions.rotatePdf.mock.calls).toEqual([
      [file, 'left'],
      [file, 'right'],
    ]);
  });

  it('offers merging and compressing for several PDFs', () => {
    const selected = ['a.pdf', 'b.pdf', 'c.pdf'].map((name) => entry(name));
    const item = buildPdfMenuItem(selected, actions);

    expect(ids(item)).toEqual(['pdf-merge', 'pdf-compress']);
    click(item, 'pdf-merge');
    expect(actions.mergeToPdf).toHaveBeenCalledWith(selected);
    click(item, 'pdf-compress');
    expect(actions.compressPdfs).toHaveBeenCalledWith(selected);
  });

  it('offers only merging for a PDF and images', () => {
    const selected = ['a.pdf', 'b.jpg', 'c.png'].map((name) => entry(name));
    const item = buildPdfMenuItem(selected, actions);

    expect(ids(item)).toEqual(['pdf-merge']);
    click(item, 'pdf-merge');
    expect(actions.mergeToPdf).toHaveBeenCalledWith(selected);
  });

  it.each([
    ['one image', ['a.jpg']],
    ['several images', ['a.jpeg', 'b.png', 'c.webp', 'd.gif', 'e.heic']],
  ])('offers only creating a PDF for %s', (_selection, names) => {
    const selected = names.map((name) => entry(name));
    const item = buildPdfMenuItem(selected, actions);

    expect(ids(item)).toEqual(['pdf-from-images']);
    click(item, 'pdf-from-images');
    expect(actions.imagesToPdf).toHaveBeenCalledWith(selected);
  });

  it.each([
    ['nothing', []],
    ['a folder', [entry('Docs', true)]],
    ['a folder named like a PDF', [entry('Docs.pdf', true)]],
    ['another file', [entry('a.txt')]],
    ['a PDF and a folder', [entry('a.pdf'), entry('Docs', true)]],
    ['a PDF and another file', [entry('a.pdf'), entry('a.txt')]],
  ])('is left out for %s', (_selection, selected) => {
    expect(buildPdfMenuItem(selected, actions)).toBeNull();
  });
});

describe('PDF submenu in the file context menu', () => {
  // Every action is a spy; the menu only needs them to exist
  const allActions = new Proxy({} as ContextMenuAction, { get: () => vi.fn() });

  const pdfItemFor = (selected: FileEntry[]): ContextMenuItem | undefined =>
    new ContextMenuFactory(allActions)
      .getFileContextMenu(selected[0], new Set(selected.map(({ path }) => path)))
      .find(({ id }) => id === 'pdf');

  afterEach(() => {
    localStorage.clear();
  });

  it.each([false, true])('is there with advanced features set to %s', (enabled) => {
    saveAdvancedFeatures(enabled);

    expect(pdfItemFor([entry('a.pdf')])?.label).toBe('PDF');
    expect(ids(pdfItemFor([entry('a.pdf')]))).toEqual(SINGLE_PDF_IDS);
    expect(ids(pdfItemFor([entry('a.pdf'), entry('b.pdf')]))).toEqual([
      'pdf-merge',
      'pdf-compress',
    ]);
    expect(ids(pdfItemFor([entry('a.jpg'), entry('b.png')]))).toEqual(['pdf-from-images']);
    expect(ids(pdfItemFor([entry('a.pdf'), entry('b.png')]))).toEqual(['pdf-merge']);
  });

  it('is left out for a folder or another file', () => {
    expect(pdfItemFor([entry('Docs', true)])).toBeUndefined();
    expect(pdfItemFor([entry('a.txt')])).toBeUndefined();
    expect(pdfItemFor([entry('a.pdf'), entry('a.txt')])).toBeUndefined();
  });
});
