/** The kinds of files that have an icon of their own. */
export type FileIconType =
  | 'folder'
  | 'app'
  | 'pdf'
  | 'word'
  | 'sheet'
  | 'slides'
  | 'text'
  | 'ebook'
  | 'image'
  | 'design'
  | 'video'
  | 'audio'
  | 'archive'
  | 'disk'
  | 'web'
  | 'code'
  | 'data'
  | 'database'
  | 'script'
  | 'font'
  | 'chat'
  | 'file';

const EXTENSIONS: Partial<Record<FileIconType, string>> = {
  app: 'app exe msi pkg deb rpm apk appimage',
  pdf: 'pdf',
  word: 'doc docx docm dot dotx odt pages rtf',
  sheet: 'xls xlsx xlsm xlsb ods numbers csv tsv',
  slides: 'ppt pptx pptm pps ppsx odp key',
  text: 'txt md markdown log tex srt vtt',
  ebook: 'epub mobi azw azw3 fb2',
  image: 'jpg jpeg png gif svg webp ico bmp tif tiff heic heif avif raw dng cr2 nef arw icns',
  design: 'psd ai eps fig sketch xd indd afdesign afphoto xcf',
  video: 'mp4 m4v avi mkv mov webm ogv wmv flv mpg mpeg',
  audio: 'mp3 wav flac ogg oga aac m4a opus wma aif aiff mid midi',
  archive: 'zip rar 7z tar gz tgz bz2 xz zst jar',
  disk: 'dmg iso img vhd vmdk',
  web: 'html htm xhtml css scss sass less webloc url',
  code: 'js mjs cjs jsx ts tsx py rb go rs java kt swift c h cc cpp hpp m mm cs php lua r dart scala vue svelte ipynb sql',
  data: 'json jsonl xml yaml yml toml ini conf cfg env plist lock',
  database: 'db sqlite sqlite3 mdb accdb',
  script: 'sh bash zsh fish command bat cmd ps1',
  font: 'ttf otf woff woff2 ttc',
  chat: 'chat',
};

const TYPE_OF_EXTENSION = new Map(
  Object.entries(EXTENSIONS).flatMap(([type, list]) =>
    list.split(' ').map((ext) => [ext, type as FileIconType] as const),
  ),
);

export const getFileIconType = (name: string, isDir: boolean): FileIconType => {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  // A Mac application is a folder, but nobody opens it as one
  if (isDir) return ext === 'app' && name.includes('.') ? 'app' : 'folder';
  return TYPE_OF_EXTENSION.get(ext) ?? 'file';
};
