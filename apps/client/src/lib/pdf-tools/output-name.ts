/**
 * Output names for the PDF tools.
 *
 * Results always go next to the source file, with fixed English suffixes.
 * Nothing here touches the disk: callers pass a predicate that says whether a
 * path is already taken.
 */

const PDF_EXTENSION = '.pdf';

/** Give up after this many numbered names, like the Rust rename helper. */
const MAX_COPY_NUMBER = 9999;

export type OutputKind = 'file' | 'directory';

export interface PathParts {
  /** Everything up to and including the last separator, or '' for a bare name. */
  dir: string;
  /** File name without its last extension. */
  stem: string;
  /** Last extension with its dot, or '' when there is none. */
  extension: string;
}

/** Absolute POSIX paths may contain a literal backslash in a file name. */
const lastSeparatorIndex = (path: string): number =>
  path.startsWith('/')
    ? path.lastIndexOf('/')
    : Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));

/** Split a path into directory, stem and extension. A leading dot is not an extension. */
export const splitPath = (path: string): PathParts => {
  const nameStart = lastSeparatorIndex(path) + 1;
  const name = path.slice(nameStart);
  const dotIndex = name.lastIndexOf('.');
  const stemEnd = dotIndex > 0 ? dotIndex : name.length;
  return {
    dir: path.slice(0, nameStart),
    stem: name.slice(0, stemEnd),
    extension: name.slice(stemEnd),
  };
};

const siblingPdf = (sourcePath: string, suffix: string): string => {
  const { dir, stem } = splitPath(sourcePath);
  return `${dir}${stem}${suffix}${PDF_EXTENSION}`;
};

/** `1-3, 5` -> `1-3,5`. Characters that do not belong in a file name become `-`. */
export const sanitizeRangeLabel = (rangeLabel: string): string =>
  rangeLabel
    .replace(/\s+/g, '')
    .replace(/[^\w,-]+/g, '-')
    .replace(/^[,-]+|[,-]+$/g, '');

// ── Output paths ────────────────────────────────────────────────────────────

/** `<first stem> (merged).pdf` */
export const mergedPdfPath = (firstSourcePath: string): string =>
  siblingPdf(firstSourcePath, ' (merged)');

/** `<stem> (compressed).pdf` */
export const compressedPdfPath = (sourcePath: string): string =>
  siblingPdf(sourcePath, ' (compressed)');

/** `<stem> (rotated).pdf` */
export const rotatedPdfPath = (sourcePath: string): string => siblingPdf(sourcePath, ' (rotated)');

/** `<stem> p<range>.pdf`, for example `report p1-3,5.pdf` */
export const extractedPdfPath = (sourcePath: string, rangeLabel: string): string =>
  siblingPdf(sourcePath, ` p${sanitizeRangeLabel(rangeLabel)}`);

/** `<first image stem>.pdf` */
export const imagesPdfPath = (firstImagePath: string): string => siblingPdf(firstImagePath, '');

/** Directory `<stem>` for split pages, without a trailing separator. */
export const splitDirectoryPath = (sourcePath: string): string => {
  const { dir, stem } = splitPath(sourcePath);
  // Windows drops trailing dots and spaces from directory names.
  return `${dir}${stem.replace(/[. ]+$/, '') || stem}`;
};

/**
 * `<directory>/<stem> p<page>.pdf`. `directory` is passed in because collision
 * avoidance may have renamed it; page files keep the source stem.
 */
export const splitPagePath = (directory: string, sourcePath: string, page: number): string => {
  const { stem } = splitPath(sourcePath);
  const separator = directory.charAt(lastSeparatorIndex(directory)) || '/';
  return `${directory}${separator}${stem} p${page}${PDF_EXTENSION}`;
};

// ── Collision avoidance ─────────────────────────────────────────────────────

const numberedPath = (path: string, copyNumber: number, kind: OutputKind): string => {
  if (kind === 'directory') return `${path} ${copyNumber}`;
  const { dir, stem, extension } = splitPath(path);
  return `${dir}${stem} ${copyNumber}${extension}`;
};

const noFreeNameError = (path: string): Error =>
  new Error(`Could not find an unused name for ${path}`);

/**
 * First free path, Finder-style: `a.pdf`, `a 2.pdf`, `a 3.pdf`...
 * Pass `'directory'` so dots in a directory name are not read as an extension.
 */
export const findAvailablePath = (
  path: string,
  isTaken: (candidate: string) => boolean,
  kind: OutputKind = 'file',
): string => {
  if (!isTaken(path)) return path;
  for (let copyNumber = 2; copyNumber <= MAX_COPY_NUMBER; copyNumber += 1) {
    const candidate = numberedPath(path, copyNumber, kind);
    if (!isTaken(candidate)) return candidate;
  }
  throw noFreeNameError(path);
};

/** Same as `findAvailablePath`, for checks that hit the disk (`TauriAPI.fileExists`). */
export const findAvailablePathAsync = async (
  path: string,
  isTaken: (candidate: string) => Promise<boolean>,
  kind: OutputKind = 'file',
): Promise<string> => {
  if (!(await isTaken(path))) return path;
  for (let copyNumber = 2; copyNumber <= MAX_COPY_NUMBER; copyNumber += 1) {
    const candidate = numberedPath(path, copyNumber, kind);
    if (!(await isTaken(candidate))) return candidate;
  }
  throw noFreeNameError(path);
};
