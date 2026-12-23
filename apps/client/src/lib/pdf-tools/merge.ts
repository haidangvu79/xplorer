/** Merge PDFs and images into one PDF. */

import { appendPages, createPdf, openPdf, readSource, savePdf, sortByFileName } from './document';
import { appendImagePage } from './images';
import { mergedPdfPath } from './output-name';
import { isPdfImageName } from './source-kind';

/**
 * Merge 2 or more files in file name order; each image becomes a page. Nothing
 * is written unless every file can be read. Returns the path written.
 *
 * Known limit: pdf-lib does not carry over bookmarks and form definitions.
 */
export const mergeToPdf = async (paths: string[]): Promise<string> => {
  if (paths.length < 2) throw new Error('Select at least two files to merge');
  const sources = sortByFileName(paths);
  const merged = await createPdf();
  for (const path of sources) {
    if (isPdfImageName(path)) {
      await appendImagePage(merged, await readSource(path), path);
    } else {
      const source = await openPdf(path);
      await appendPages(merged, source, source.getPageIndices(), path);
    }
  }
  return savePdf(merged, mergedPdfPath(sources[0]));
};
