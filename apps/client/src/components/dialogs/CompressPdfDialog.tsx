import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Shrink } from 'lucide-react';
import { COMPRESSION_LEVELS, type CompressionLevel } from '@/lib/pdf-tools/compress';
import { formatFileSize } from '@/lib/utils';

export interface CompressPdfProgress {
  /** File being compressed */
  name: string;
  /** Images done in this file */
  current: number;
  /** Images in this file; 0 while it is being opened */
  total: number;
}

export interface CompressPdfRequest {
  fileNames: string[];
  /** Bytes, all files together */
  totalSize: number;
  /** The dialog shows the progress and stays open until this settles */
  onSubmit: (
    level: CompressionLevel,
    onProgress: (progress: CompressPdfProgress) => void,
  ) => Promise<void>;
}

interface CompressPdfDialogProps {
  request: CompressPdfRequest;
  onClose: () => void;
}

const CompressPdfDialog = ({ request, onClose }: CompressPdfDialogProps) => {
  const { t } = useTranslation();
  const { fileNames, totalSize, onSubmit } = request;
  const [level, setLevel] = useState<CompressionLevel>('medium');
  const [progress, setProgress] = useState<CompressPdfProgress | null>(null);
  const selectedRef = useRef<HTMLInputElement>(null);
  const isBusy = progress !== null;
  const names = fileNames.join(', ');

  useEffect(() => {
    selectedRef.current?.focus();
  }, []);

  const closeUnlessBusy = () => {
    if (!isBusy) onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    setProgress({ name: fileNames[0], current: 0, total: 0 });
    try {
      await onSubmit(level, setProgress);
    } finally {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeUnlessBusy();
      }}
    >
      <form
        role="dialog"
        aria-labelledby="compress-pdf-title"
        aria-modal="true"
        aria-busy={isBusy}
        className="w-[420px] max-w-[90vw] rounded-lg border border-xp-border bg-xp-surface shadow-2xl"
        onSubmit={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') closeUnlessBusy();
        }}
      >
        <div className="flex items-center gap-3 border-b border-xp-border p-5">
          <Shrink size={20} className="shrink-0 text-xp-text-secondary" />
          <div className="min-w-0">
            <h2 id="compress-pdf-title" className="text-lg font-semibold text-xp-text">
              {t('contextMenu.pdf.compressTitle')}
            </h2>
            <div className="truncate text-xs text-xp-text-muted" title={names}>
              {names}
            </div>
          </div>
        </div>

        <div className="p-5">
          <p className="mb-3 text-sm text-xp-text-secondary">
            {t('contextMenu.pdf.compressSize', { size: formatFileSize(totalSize) })}
          </p>
          <fieldset disabled={isBusy} className="space-y-2">
            <legend className="mb-2 text-sm text-xp-text">
              {t('contextMenu.pdf.compressLevel')}
            </legend>
            {COMPRESSION_LEVELS.map((option) => (
              <label
                key={option}
                className="flex cursor-pointer items-start gap-3 rounded-md border border-xp-border px-3 py-2 hover:bg-xp-surface-light"
              >
                <input
                  ref={option === level ? selectedRef : undefined}
                  type="radio"
                  name="compress-pdf-level"
                  value={option}
                  checked={option === level}
                  onChange={() => setLevel(option)}
                  className="mt-1 accent-xp-fill"
                />
                <span className="min-w-0">
                  <span className="block text-sm text-xp-text">
                    {t(`contextMenu.pdf.levels.${option}`)}
                  </span>
                  <span className="block text-xs text-xp-text-muted">
                    {t(`contextMenu.pdf.levels.${option}Desc`)}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          {progress && (
            <p role="status" className="mt-3 truncate text-sm text-xp-text-secondary">
              {t(
                progress.total > 0
                  ? 'contextMenu.pdf.compressProgress'
                  : 'contextMenu.pdf.compressOpening',
                { ...progress },
              )}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-3 border-t border-xp-border p-5">
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="rounded-md border border-xp-border px-4 py-2 text-sm text-xp-text transition-colors hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            disabled={isBusy}
            className="rounded-md bg-xp-fill px-4 py-2 text-sm text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:opacity-50"
          >
            {t('contextMenu.pdf.compressSubmit')}
          </button>
        </div>
      </form>
    </div>
  );
};

export default CompressPdfDialog;
