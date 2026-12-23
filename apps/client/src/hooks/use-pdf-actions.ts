import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { TauriAPI, type FileEntry } from '@/lib/tauri-api';
import { showConfirmationToast } from '@/components/ui/Toast';
import type { ExtractPagesRequest } from '@/components/dialogs/ExtractPagesDialog';
import type {
  CompressPdfProgress,
  CompressPdfRequest,
} from '@/components/dialogs/CompressPdfDialog';
import { formatFileSize } from '@/lib/utils';
import { compressPdf, type CompressionLevel } from '@/lib/pdf-tools/compress';
import { describePdfError, fileNameOf, type Translate } from '@/lib/pdf-tools/errors';
import { imagesToPdf } from '@/lib/pdf-tools/images';
import { mergeToPdf } from '@/lib/pdf-tools/merge';
import {
  extractPdfPages,
  getPdfPageCount,
  rotatePdfPages,
  splitPdf,
  type RotateDirection,
} from '@/lib/pdf-tools/pages';
import type { PdfMenuActions } from '@/lib/pdf-tools/pdf-menu';

/** Sources are read whole into the webview's memory: ask first above this size. */
export const LARGE_SOURCE_BYTES = 100 * 1024 * 1024;

interface UsePdfActionsDeps {
  toast: (opts: {
    title?: string;
    description?: string;
    variant?: 'default' | 'destructive';
  }) => void;
  openExtractPagesDialog: (request: ExtractPagesRequest) => void;
  openCompressPdfDialog: (request: CompressPdfRequest) => void;
  selectWhenListed: (paths: string | string[]) => void;
  emitFilesChanged: () => void;
  emitFileActivity: (type: string, path: string, name?: string) => void;
}

const sourceSize = async (path: string): Promise<number> => {
  try {
    return (await TauriAPI.getFileProperties(path)).size;
  } catch {
    // Reading the file reports the problem, with its name
    return 0;
  }
};

const totalSourceSize = async (files: FileEntry[]): Promise<number> => {
  const sizes = await Promise.all(files.map((file) => sourceSize(file.path)));
  return sizes.reduce((sum, size) => sum + size, 0);
};

interface CompressedFile {
  outputPath: string;
  originalSize: number;
  compressedSize: number;
}

/** What was saved, and which files were left alone. */
const describeCompression = (
  created: CompressedFile[],
  skippedNames: string[],
  t: Translate,
): string => {
  const parts: string[] = [];
  if (created.length > 0) {
    const before = created.reduce((sum, { originalSize }) => sum + originalSize, 0);
    const after = created.reduce((sum, { compressedSize }) => sum + compressedSize, 0);
    const percent = Math.floor((1 - after / before) * 100);
    const values = {
      before: formatFileSize(before),
      after: formatFileSize(after),
      percent: percent < 1 ? '<1' : percent,
    };
    parts.push(
      created.length === 1
        ? t('contextMenu.pdf.compressedOne', { ...values, name: fileNameOf(created[0].outputPath) })
        : t('contextMenu.pdf.compressedMany', { ...values, total: created.length }),
    );
  }
  if (skippedNames.length > 0) {
    parts.push(t('contextMenu.pdf.compressSkipped', { names: skippedNames.join(', ') }));
  }
  return parts.join(' ');
};

/** Actions of the "PDF" context menu. The returned object never changes. */
export const usePdfActions = (deps: UsePdfActionsDeps): PdfMenuActions => {
  const { t } = useTranslation();
  const depsRef = useRef({ ...deps, t });
  depsRef.current = { ...deps, t };

  return useMemo(() => {
    const reportErrors = (...errors: unknown[]) => {
      console.error('PDF tool failed:', ...errors);
      const { toast, t } = depsRef.current;
      toast({
        title: t('contextMenu.pdf.failed'),
        description: errors.map((error) => describePdfError(error, t)).join(' '),
        variant: 'destructive',
      });
    };

    const confirmSize = async (total: number): Promise<boolean> => {
      if (total <= LARGE_SOURCE_BYTES) return true;
      const { t } = depsRef.current;
      return showConfirmationToast({
        title: t('contextMenu.pdf.largeTitle'),
        description: t('contextMenu.pdf.largeDesc', { size: formatFileSize(total) }),
        confirmText: t('contextMenu.pdf.largeConfirm'),
        cancelText: t('common.cancel'),
      });
    };

    /** Refresh the listing with the new files or folders selected. */
    const showCreated = (outputPaths: string[]) => {
      const { selectWhenListed, emitFilesChanged, emitFileActivity } = depsRef.current;
      outputPaths.forEach((path) => emitFileActivity('create', path, fileNameOf(path)));
      // Before the refresh, so the new listing already knows what to select
      selectWhenListed(outputPaths);
      emitFilesChanged();
    };

    /** Run a tool, then select and announce the file or folder it created. */
    const runTool = async (tool: () => Promise<string>) => {
      try {
        const outputPath = await tool();
        showCreated([outputPath]);
        const { toast, t } = depsRef.current;
        toast({
          title: t('contextMenu.pdf.done'),
          description: t('contextMenu.pdf.doneDesc', { name: fileNameOf(outputPath) }),
        });
      } catch (error) {
        reportErrors(error);
      }
    };

    /** One file after the other, to hold only one in memory. A bad file does not stop the rest. */
    const runCompression = async (
      files: FileEntry[],
      level: CompressionLevel,
      onProgress: (progress: CompressPdfProgress) => void,
    ) => {
      const created: CompressedFile[] = [];
      const skippedNames: string[] = [];
      const errors: unknown[] = [];
      for (const { name, path } of files) {
        onProgress({ name, current: 0, total: 0 });
        try {
          const result = await compressPdf(path, level, {
            onProgress: (current, total) => onProgress({ name, current, total }),
          });
          if (result.status === 'compressed') created.push(result);
          else skippedNames.push(name);
        } catch (error) {
          errors.push(error);
        }
      }

      if (created.length > 0) showCreated(created.map(({ outputPath }) => outputPath));
      if (created.length + skippedNames.length > 0) {
        const { toast, t } = depsRef.current;
        toast({
          title: t(
            created.length > 0 ? 'contextMenu.pdf.done' : 'contextMenu.pdf.compressNothingTitle',
          ),
          description: describeCompression(created, skippedNames, t),
        });
      }
      if (errors.length > 0) reportErrors(...errors);
    };

    const confirmAndRun = async (files: FileEntry[], tool: () => Promise<string>) => {
      if (await confirmSize(await totalSourceSize(files))) await runTool(tool);
    };

    const pathsOf = (files: FileEntry[]): string[] => files.map((file) => file.path);

    return {
      mergeToPdf: (files: FileEntry[]) => confirmAndRun(files, () => mergeToPdf(pathsOf(files))),
      imagesToPdf: (files: FileEntry[]) => confirmAndRun(files, () => imagesToPdf(pathsOf(files))),
      splitPdf: (file: FileEntry) => confirmAndRun([file], () => splitPdf(file.path)),
      rotatePdf: (file: FileEntry, direction: RotateDirection) =>
        confirmAndRun([file], () => rotatePdfPages(file.path, direction)),
      extractPdfPages: async (file: FileEntry) => {
        if (!(await confirmSize(await sourceSize(file.path)))) return;
        try {
          // The dialog checks the range against the real page count
          const pageCount = await getPdfPageCount(file.path);
          depsRef.current.openExtractPagesDialog({
            fileName: file.name,
            pageCount,
            onSubmit: (range) => runTool(() => extractPdfPages(file.path, range)),
          });
        } catch (error) {
          reportErrors(error);
        }
      },
      compressPdfs: async (files: FileEntry[]) => {
        const totalSize = await totalSourceSize(files);
        if (!(await confirmSize(totalSize))) return;
        depsRef.current.openCompressPdfDialog({
          fileNames: files.map(({ name }) => name),
          totalSize,
          onSubmit: (level, onProgress) => runCompression(files, level, onProgress),
        });
      },
    };
  }, []);
};
