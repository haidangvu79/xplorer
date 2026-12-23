import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { TauriAPI, type FileEntry } from '@/lib/tauri-api';
import { showConfirmationToast } from '@/components/ui/Toast';
import type { ExtractPagesRequest } from '@/components/dialogs/ExtractPagesDialog';
import { formatFileSize } from '@/lib/utils';
import { describePdfError, fileNameOf } from '@/lib/pdf-tools/errors';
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
  selectWhenListed: (path: string) => void;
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

/** Actions of the "PDF" context menu. The returned object never changes. */
export const usePdfActions = (deps: UsePdfActionsDeps): PdfMenuActions => {
  const { t } = useTranslation();
  const depsRef = useRef({ ...deps, t });
  depsRef.current = { ...deps, t };

  return useMemo(() => {
    const reportError = (error: unknown) => {
      console.error('PDF tool failed:', error);
      const { toast, t } = depsRef.current;
      toast({
        title: t('contextMenu.pdf.failed'),
        description: describePdfError(error, t),
        variant: 'destructive',
      });
    };

    const confirmSize = async (files: FileEntry[]): Promise<boolean> => {
      const sizes = await Promise.all(files.map((file) => sourceSize(file.path)));
      const total = sizes.reduce((sum, size) => sum + size, 0);
      if (total <= LARGE_SOURCE_BYTES) return true;
      const { t } = depsRef.current;
      return showConfirmationToast({
        title: t('contextMenu.pdf.largeTitle'),
        description: t('contextMenu.pdf.largeDesc', { size: formatFileSize(total) }),
        confirmText: t('contextMenu.pdf.largeConfirm'),
        cancelText: t('common.cancel'),
      });
    };

    /** Run a tool, then select and announce the file or folder it created. */
    const runTool = async (tool: () => Promise<string>) => {
      try {
        const outputPath = await tool();
        const { toast, t, selectWhenListed, emitFilesChanged, emitFileActivity } = depsRef.current;
        const name = fileNameOf(outputPath);
        emitFileActivity('create', outputPath, name);
        // Before the refresh, so the new listing already knows what to select
        selectWhenListed(outputPath);
        emitFilesChanged();
        toast({
          title: t('contextMenu.pdf.done'),
          description: t('contextMenu.pdf.doneDesc', { name }),
        });
      } catch (error) {
        reportError(error);
      }
    };

    const confirmAndRun = async (files: FileEntry[], tool: () => Promise<string>) => {
      if (await confirmSize(files)) await runTool(tool);
    };

    const pathsOf = (files: FileEntry[]): string[] => files.map((file) => file.path);

    return {
      mergeToPdf: (files: FileEntry[]) => confirmAndRun(files, () => mergeToPdf(pathsOf(files))),
      imagesToPdf: (files: FileEntry[]) => confirmAndRun(files, () => imagesToPdf(pathsOf(files))),
      splitPdf: (file: FileEntry) => confirmAndRun([file], () => splitPdf(file.path)),
      rotatePdf: (file: FileEntry, direction: RotateDirection) =>
        confirmAndRun([file], () => rotatePdfPages(file.path, direction)),
      extractPdfPages: async (file: FileEntry) => {
        if (!(await confirmSize([file]))) return;
        try {
          // The dialog checks the range against the real page count
          const pageCount = await getPdfPageCount(file.path);
          depsRef.current.openExtractPagesDialog({
            fileName: file.name,
            pageCount,
            onSubmit: (range) => runTool(() => extractPdfPages(file.path, range)),
          });
        } catch (error) {
          reportError(error);
        }
      },
    };
  }, []);
};
