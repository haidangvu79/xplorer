import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

// PdfPreview loads the worker of our own pdfjs-dist for the one inside react-pdf,
// and PDF.js refuses to work when the two differ
it('has the same PDF.js for the worker as react-pdf', () => {
  const own = createRequire(import.meta.url);
  const versionFrom = (require: NodeJS.Require): string =>
    (require('pdfjs-dist/package.json') as { version: string }).version;
  expect(versionFrom(own)).toBe(versionFrom(createRequire(own.resolve('react-pdf'))));
});
