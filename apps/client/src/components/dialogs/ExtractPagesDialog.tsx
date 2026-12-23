import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileOutput } from 'lucide-react';
import { describePdfError } from '@/lib/pdf-tools/errors';
import { parsePageRange } from '@/lib/pdf-tools/pages';

export interface ExtractPagesRequest {
  fileName: string;
  pageCount: number;
  /** Called with a range that is valid for `pageCount` */
  onSubmit: (range: string) => void;
}

interface ExtractPagesDialogProps {
  request: ExtractPagesRequest;
  onClose: () => void;
}

const ExtractPagesDialog = ({ request, onClose }: ExtractPagesDialogProps) => {
  const { t } = useTranslation();
  const { fileName, pageCount, onSubmit } = request;
  const [range, setRange] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      parsePageRange(range, pageCount);
    } catch (err) {
      setError(describePdfError(err, t));
      inputRef.current?.focus();
      return;
    }
    onClose();
    onSubmit(range);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        role="dialog"
        aria-labelledby="extract-pages-title"
        aria-modal="true"
        className="w-[420px] max-w-[90vw] rounded-lg border border-xp-border bg-xp-surface shadow-2xl"
        onSubmit={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div className="flex items-center gap-3 border-b border-xp-border p-5">
          <FileOutput size={20} className="shrink-0 text-xp-text-secondary" />
          <div className="min-w-0">
            <h2 id="extract-pages-title" className="text-lg font-semibold text-xp-text">
              {t('contextMenu.pdf.extractTitle')}
            </h2>
            <div className="truncate text-xs text-xp-text-muted" title={fileName}>
              {fileName}
            </div>
          </div>
        </div>

        <div className="p-5">
          <label htmlFor="extract-pages-range" className="mb-2 block text-sm text-xp-text">
            {t('contextMenu.pdf.rangeLabel', { total: pageCount })}
          </label>
          <input
            ref={inputRef}
            id="extract-pages-range"
            type="text"
            autoComplete="off"
            value={range}
            onChange={(e) => {
              setRange(e.target.value);
              setError(null);
            }}
            placeholder="1-3, 5"
            aria-invalid={error !== null}
            aria-describedby={error ? 'extract-pages-error' : undefined}
            className="w-full rounded-md border border-xp-border bg-xp-field px-3 py-2 text-sm text-xp-text placeholder:text-xp-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          />
          {error && (
            <p id="extract-pages-error" role="alert" className="mt-2 text-sm text-xp-red">
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-3 border-t border-xp-border p-5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-xp-border px-4 py-2 text-sm text-xp-text transition-colors hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className="rounded-md bg-xp-fill px-4 py-2 text-sm text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          >
            {t('contextMenu.pdf.extractSubmit')}
          </button>
        </div>
      </form>
    </div>
  );
};

export default ExtractPagesDialog;
