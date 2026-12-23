import React, { useState, useEffect, useRef } from 'react';
import { PreviewProps } from '@/lib/preview-factory';
import { convertAssetUrl } from '@/lib/transport';

type ReactPdfModule = typeof import('react-pdf');

const PdfPreview = ({ file, onError, onLoad }: PreviewProps) => {
  const [numPages, setNumPages] = useState<number>(0);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pdfSrc, setPdfSrc] = useState<string>('');
  const [pdfLib, setPdfLib] = useState<ReactPdfModule | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const [areaWidth, setAreaWidth] = useState(0);

  // Dynamically import react-pdf (and pdfjs-dist ~1.3MB) on first render
  useEffect(() => {
    import('react-pdf').then((mod) => {
      // The worker must be of the very version react-pdf uses, so package.json
      // has that exact version of pdfjs-dist
      mod.pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      setPdfLib(mod);
    });
  }, []);

  useEffect(() => {
    // Reset states when file changes
    setLoading(true);
    setError(null);
    setPageNumber(1);
    setNumPages(0);

    // Convert file path to Tauri asset URL
    const assetUrl = convertAssetUrl(file.path);
    setPdfSrc(assetUrl);
  }, [file.path]);

  const showsPdf = !error && pdfLib !== null;

  // The page is as wide as the panel, also while that is resized
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return undefined;
    const observer = new ResizeObserver(() => setAreaWidth(area.clientWidth));
    observer.observe(area);
    return () => observer.disconnect();
  }, [showsPdf]);

  const onDocumentLoadSuccess = ({ numPages: pages }: { numPages: number }) => {
    setNumPages(pages);
    setLoading(false);
    onLoad?.();
  };

  const onDocumentLoadError = (err: Error) => {
    setError(err.message);
    setLoading(false);
    onError?.(err);
  };

  const goToPrevPage = () => {
    setPageNumber((prev) => Math.max(1, prev - 1));
  };

  const goToNextPage = () => {
    setPageNumber((prev) => Math.min(numPages, prev + 1));
  };

  const { Document, Page } = pdfLib ?? {};

  return (
    <div className="relative flex h-full flex-col">
      {(loading || !pdfLib) && !error && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded border border-xp-border bg-xp-surface">
          <div className="text-center text-xp-text-muted">
            <div className="animate-pulse">
              <div className="mx-auto mb-2 h-20 w-16 rounded bg-xp-bg" />
              <p className="text-xs">Loading PDF...</p>
            </div>
          </div>
        </div>
      )}

      {error ? (
        <div className="flex flex-1 items-center justify-center rounded border border-xp-border bg-xp-surface">
          <div className="text-center text-xp-text-muted">
            <svg className="mx-auto mb-2 h-12 w-12" fill="currentColor" viewBox="0 0 20 20">
              <path
                fillRule="evenodd"
                d="M4 4a2 2 0 012-2h4.586A2 2 0 0112 2.586L15.414 6A2 2 0 0116 7.414V16a2 2 0 01-2 2H6a2 2 0 01-2-2V4zm2 6a1 1 0 011-1h6a1 1 0 110 2H7a1 1 0 01-1-1zm1 3a1 1 0 100 2h6a1 1 0 100-2H7z"
                clipRule="evenodd"
              />
            </svg>
            <p className="text-sm">Cannot preview PDF</p>
            <p className="mt-1 text-xs opacity-70">{error}</p>
          </div>
        </div>
      ) : null}

      {showsPdf && Document && Page && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* The scrollbar is always there: the page would change size with it */}
          <div
            ref={areaRef}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-scroll border-b border-xp-border bg-xp-surface"
          >
            <Document
              file={pdfSrc}
              onLoadSuccess={onDocumentLoadSuccess}
              onLoadError={onDocumentLoadError}
              loading={null}
            >
              {areaWidth > 0 && (
                <Page
                  pageNumber={pageNumber}
                  width={areaWidth}
                  loading={null}
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                />
              )}
            </Document>
          </div>

          {numPages > 0 && (
            <div className="flex flex-shrink-0 items-center justify-between bg-xp-bg px-2 py-1.5 text-xs">
              <button
                onClick={goToPrevPage}
                disabled={pageNumber <= 1}
                className="rounded border border-xp-border bg-xp-surface px-2 py-1 text-xp-text hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:cursor-not-allowed disabled:opacity-50"
              >
                Previous
              </button>

              <span className="text-xp-text-muted">
                Page {pageNumber} of {numPages}
              </span>

              <button
                onClick={goToNextPage}
                disabled={pageNumber >= numPages}
                className="rounded border border-xp-border bg-xp-surface px-2 py-1 text-xp-text hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default React.memo(PdfPreview);
