import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { CompressPdfRequest } from '@/components/dialogs/CompressPdfDialog';
import { usePdfActions } from '@/hooks/use-pdf-actions';
import { PdfFileError } from '@/lib/pdf-tools/errors';
import type { FileEntry } from '@/lib/tauri-api';

const { compressPdf } = vi.hoisted(() => ({ compressPdf: vi.fn() }));
vi.mock('@/lib/pdf-tools/compress', () => ({ compressPdf }));

const entry = (name: string): FileEntry => ({
  name,
  path: `/d/${name}`,
  is_dir: false,
  size: 0,
  modified: 0,
  file_type: 'pdf',
});

const compressed = (name: string) => ({
  status: 'compressed',
  outputPath: `/d/${name} (compressed).pdf`,
  originalSize: 1000,
  compressedSize: 400,
});

const notSmaller = { status: 'not-smaller', originalSize: 1000, compressedSize: 1000 };

describe('compressPdfs', () => {
  const openCompressPdfDialog = vi.fn<(request: CompressPdfRequest) => void>();
  const deps = {
    toast: vi.fn(),
    openExtractPagesDialog: vi.fn(),
    openCompressPdfDialog,
    selectWhenListed: vi.fn(),
    emitFilesChanged: vi.fn(),
    emitFileActivity: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    compressPdf.mockReset();
  });

  /** Open the dialog for these files and submit it. */
  const submit = async (names: string[], onProgress = vi.fn()) => {
    const { result } = renderHook(() => usePdfActions(deps));
    result.current.compressPdfs(names.map(entry));
    await vi.waitFor(() => expect(openCompressPdfDialog).toHaveBeenCalled());
    const [request] = openCompressPdfDialog.mock.calls[0];
    expect(request.fileNames).toEqual(names);
    await request.onSubmit('medium', onProgress);
  };

  it('goes on after a bad file, and reports every result', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    compressPdf
      .mockResolvedValueOnce(compressed('a'))
      .mockRejectedValueOnce(new PdfFileError('encrypted', '/d/b.pdf'))
      .mockResolvedValueOnce(notSmaller)
      .mockResolvedValueOnce(compressed('d'));

    await submit(['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf']);
    consoleError.mockRestore();

    expect(deps.selectWhenListed).toHaveBeenCalledTimes(1);
    expect(deps.selectWhenListed).toHaveBeenCalledWith([
      '/d/a (compressed).pdf',
      '/d/d (compressed).pdf',
    ]);
    expect(deps.emitFilesChanged).toHaveBeenCalledTimes(1);
    // The mocked t() returns the last part of the key
    expect(deps.toast.mock.calls.map(([options]) => options)).toEqual([
      { title: 'done', description: 'compressedMany compressSkipped' },
      { title: 'failed', description: 'encrypted', variant: 'destructive' },
    ]);
  });

  it('creates and selects nothing when no file gets smaller', async () => {
    compressPdf.mockResolvedValue(notSmaller);

    await submit(['a.pdf']);

    expect(deps.toast).toHaveBeenCalledTimes(1);
    expect(deps.toast).toHaveBeenCalledWith({
      title: 'compressNothingTitle',
      description: 'compressSkipped',
    });
    expect(deps.selectWhenListed).not.toHaveBeenCalled();
    expect(deps.emitFilesChanged).not.toHaveBeenCalled();
  });

  it('passes on the progress of each file', async () => {
    compressPdf.mockImplementation(async (_path, _level, { onProgress }) => {
      onProgress(1, 1);
      return notSmaller;
    });
    const onProgress = vi.fn();

    await submit(['a.pdf', 'b.pdf'], onProgress);

    expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual([
      { name: 'a.pdf', current: 0, total: 0 },
      { name: 'a.pdf', current: 1, total: 1 },
      { name: 'b.pdf', current: 0, total: 0 },
      { name: 'b.pdf', current: 1, total: 1 },
    ]);
  });
});
