/** Which files the PDF tools accept, by extension. */

export const isPdfName = (nameOrPath: string): boolean => /\.pdf$/i.test(nameOrPath);

export const isPdfImageName = (nameOrPath: string): boolean =>
  /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(nameOrPath);
