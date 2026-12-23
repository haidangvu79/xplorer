/** The "PDF" submenu of the file context menu. */

import React from 'react';
import {
  Combine,
  FileOutput,
  FileText,
  Files,
  Images,
  RotateCcw,
  RotateCw,
  Shrink,
  type LucideIcon,
} from 'lucide-react';
import i18n from '@/i18n';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import type { FileEntry } from '@/lib/tauri-api';
import type { RotateDirection } from './pages';
import { isPdfImageName, isPdfName } from './source-kind';

export interface PdfMenuActions {
  /** PDFs, or PDFs and images */
  mergeToPdf: (files: FileEntry[]) => void;
  imagesToPdf: (files: FileEntry[]) => void;
  splitPdf: (file: FileEntry) => void;
  extractPdfPages: (file: FileEntry) => void;
  rotatePdf: (file: FileEntry, direction: RotateDirection) => void;
  /** PDFs only */
  compressPdfs: (files: FileEntry[]) => void;
}

const menuIcon = (Icon: LucideIcon): React.ReactNode =>
  React.createElement(Icon, { size: 14, className: 'inline-block' });

const compressItem = (files: FileEntry[], actions: PdfMenuActions): ContextMenuItem => ({
  id: 'pdf-compress',
  label: i18n.t('contextMenu.pdf.compress'),
  icon: menuIcon(Shrink),
  action: () => actions.compressPdfs(files),
});

const singlePdfItems = (file: FileEntry, actions: PdfMenuActions): ContextMenuItem[] => [
  {
    id: 'pdf-split',
    label: i18n.t('contextMenu.pdf.split'),
    icon: menuIcon(Files),
    action: () => actions.splitPdf(file),
  },
  {
    id: 'pdf-extract',
    label: i18n.t('contextMenu.pdf.extract'),
    icon: menuIcon(FileOutput),
    action: () => actions.extractPdfPages(file),
  },
  compressItem([file], actions),
  {
    id: 'pdf-rotate-left',
    label: i18n.t('contextMenu.pdf.rotateLeft'),
    icon: menuIcon(RotateCcw),
    action: () => actions.rotatePdf(file, 'left'),
  },
  {
    id: 'pdf-rotate-right',
    label: i18n.t('contextMenu.pdf.rotateRight'),
    icon: menuIcon(RotateCw),
    action: () => actions.rotatePdf(file, 'right'),
  },
];

const submenuItems = (files: FileEntry[], actions: PdfMenuActions): ContextMenuItem[] => {
  const pdfCount = files.filter((file) => isPdfName(file.name)).length;
  if (pdfCount === 0) {
    return [
      {
        id: 'pdf-from-images',
        label: i18n.t('contextMenu.pdf.fromImages'),
        icon: menuIcon(Images),
        action: () => actions.imagesToPdf(files),
      },
    ];
  }
  if (files.length === 1) return singlePdfItems(files[0], actions);
  return [
    {
      id: 'pdf-merge',
      label: i18n.t('contextMenu.pdf.merge'),
      icon: menuIcon(Combine),
      action: () => actions.mergeToPdf(files),
    },
    // Images among the PDFs can only be merged
    ...(pdfCount === files.length ? [compressItem(files, actions)] : []),
  ];
};

/** The submenu, or null unless every selected item is a PDF or an image. */
export const buildPdfMenuItem = (
  files: FileEntry[],
  actions: PdfMenuActions,
): ContextMenuItem | null => {
  const isSupported = (file: FileEntry): boolean =>
    !file.is_dir && (isPdfName(file.name) || isPdfImageName(file.name));
  if (files.length === 0 || !files.every(isSupported)) return null;

  return {
    id: 'pdf',
    label: i18n.t('contextMenu.pdf.title'),
    icon: menuIcon(FileText),
    submenu: submenuItems(files, actions),
  };
};
