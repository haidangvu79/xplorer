import React, { useSyncExternalStore } from 'react';
import {
  AppWindow,
  BookOpen,
  Database,
  Disc,
  File,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FileText,
  Film,
  FolderClosed,
  Globe,
  Image as ImageIcon,
  MessageSquare,
  Music,
  Package,
  Palette,
  Presentation,
  Terminal,
  Type,
  type LucideIcon,
} from 'lucide-react';
import type { FileIconType } from '@/lib/file-types';

// ── Outlines, for those who prefer them without colours ─────────────────────

const OUTLINES: Record<FileIconType, LucideIcon> = {
  folder: FolderClosed,
  app: AppWindow,
  pdf: BookOpen,
  word: FileText,
  sheet: FileSpreadsheet,
  slides: Presentation,
  text: FileText,
  ebook: BookOpen,
  image: ImageIcon,
  design: Palette,
  video: Film,
  audio: Music,
  archive: Package,
  disk: Disc,
  web: Globe,
  code: FileCode,
  data: FileJson,
  database: Database,
  script: Terminal,
  font: Type,
  chat: MessageSquare,
  file: File,
};

// ── Coloured pictures ───────────────────────────────────────────────────────
// Drawn on 24 × 24 with few, thick shapes: most of the time they are 16 to 20
// pixels wide. The colour says what it is before the sign on it can be read.

/** A white sign on the coloured shape */
const Sign = ({ d, width = 1.8 }: { d: string; width?: number }) => (
  <path
    d={d}
    fill="none"
    stroke="#fff"
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
  />
);

const Page = ({ color, children }: { color: string; children?: React.ReactNode }) => (
  <>
    <path
      d="M6.5 1.5h7.8L20 7.2v13.3a2 2 0 0 1-2 2H6.5a2 2 0 0 1-2-2v-17a2 2 0 0 1 2-2z"
      fill={color}
    />
    <path d="M14.3 1.5 20 7.2h-4.2a1.5 1.5 0 0 1-1.5-1.5z" fill="#fff" fillOpacity={0.5} />
    {children}
  </>
);

const Tile = ({ color, children }: { color: string; children?: React.ReactNode }) => (
  <>
    <rect x="2" y="3.5" width="20" height="17" rx="3" fill={color} />
    {children}
  </>
);

const PICTURES: Record<FileIconType, React.ReactNode> = {
  folder: (
    <>
      <path
        d="M2 6.2A2.2 2.2 0 0 1 4.2 4h4.3c.6 0 1.2.25 1.6.7L11.4 6h8.4A2.2 2.2 0 0 1 22 8.2v9.6a2.2 2.2 0 0 1-2.2 2.2H4.2A2.2 2.2 0 0 1 2 17.8z"
        fill="currentColor"
        style={{ filter: 'brightness(0.78)' }}
      />
      <path
        d="M2 10.7a2.2 2.2 0 0 1 2.2-2.2h15.6a2.2 2.2 0 0 1 2.2 2.2v7.1a2.2 2.2 0 0 1-2.2 2.2H4.2A2.2 2.2 0 0 1 2 17.8z"
        fill="currentColor"
      />
    </>
  ),
  app: (
    <>
      <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#4c7ff0" />
      <path
        d="M7 8a1 1 0 0 1 1-1h2.2a1 1 0 0 1 1 1v2.2a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1zM12.8 8a1 1 0 0 1 1-1H16a1 1 0 0 1 1 1v2.2a1 1 0 0 1-1 1h-2.2a1 1 0 0 1-1-1zM7 13.8a1 1 0 0 1 1-1h2.2a1 1 0 0 1 1 1V16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1zM12.8 13.8a1 1 0 0 1 1-1H16a1 1 0 0 1 1 1V16a1 1 0 0 1-1 1h-2.2a1 1 0 0 1-1-1z"
        fill="#fff"
      />
    </>
  ),
  pdf: (
    <Page color="#e5484d">
      <text
        x="12.2"
        y="18"
        textAnchor="middle"
        fontSize="7.4"
        fontWeight="800"
        fontFamily="system-ui, sans-serif"
        fill="#fff"
      >
        PDF
      </text>
    </Page>
  ),
  word: (
    <Page color="#2f78d8">
      <Sign d="m7.8 11 2 7 2.4-6.2 2.4 6.2 2-7" />
    </Page>
  ),
  sheet: (
    <Page color="#1f9d5f">
      <Sign d="M8 11h8.4v7.6H8zM8 14.8h8.4M12.2 11v7.6" width={1.5} />
    </Page>
  ),
  slides: (
    <Page color="#ea6b32">
      <Sign d="M9.4 19.2v-8.6h3.2a2.8 2.8 0 0 1 0 5.6H9.4" />
    </Page>
  ),
  text: (
    <Page color="#7d8896">
      <Sign d="M8 11.2h8.4M8 14.8h8.4M8 18.4h5" width={1.6} />
    </Page>
  ),
  ebook: (
    <Page color="#a8683f">
      <Sign d="M8.6 10.5h7.2v8.2l-3.6-2.6-3.6 2.6z" width={1.6} />
    </Page>
  ),
  image: (
    <Tile color="#16a3b5">
      <circle cx="8" cy="9" r="2" fill="#fff" />
      <path d="M4.5 18 10 12.5l2.8 2.8 2.7-2.7 4 4V18z" fill="#fff" />
    </Tile>
  ),
  design: (
    <Page color="#d6409f">
      <Sign d="m8.4 18.6.8-3.2 5-5 2.4 2.4-5 5z" width={1.6} />
    </Page>
  ),
  video: (
    <Tile color="#7c5ce6">
      <path
        d="M9.5 8.3v7.4a.7.7 0 0 0 1.1.6l5.7-3.7a.7.7 0 0 0 0-1.2l-5.7-3.7a.7.7 0 0 0-1.1.6z"
        fill="#fff"
      />
    </Tile>
  ),
  audio: (
    <>
      <circle cx="12" cy="12" r="10" fill="#e2558f" />
      <Sign d="M9.8 15.8V8.4l6-1.4v7.4" />
      <circle cx="8.3" cy="15.9" r="1.9" fill="#fff" />
      <circle cx="14.3" cy="14.5" r="1.9" fill="#fff" />
    </>
  ),
  archive: (
    <Page color="#dc9a14">
      <path
        d="M9 3h2v2H9zm2 2h2v2h-2zM9 7h2v2H9zm2 2h2v2h-2zm-2 2h2v2H9z"
        fill="#fff"
        fillOpacity={0.95}
      />
      <rect x="8.6" y="14" width="4.8" height="5" rx="1.2" fill="#fff" />
    </Page>
  ),
  disk: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="3" fill="#6f7f95" />
      <Sign d="M2.8 14.5h18.4" width={1.4} />
      <circle cx="17.5" cy="17.2" r="1.1" fill="#fff" />
      <Sign d="M12 6.6v4.6M9.9 9.3l2.1 2.1 2.1-2.1" width={1.6} />
    </>
  ),
  web: (
    <>
      <circle cx="12" cy="12" r="10" fill="#e8743b" />
      <Sign
        d="M2.8 12h18.4M12 2.6c2.6 2.5 3.9 5.7 3.9 9.4s-1.3 6.9-3.9 9.4c-2.6-2.5-3.9-5.7-3.9-9.4S9.4 5.1 12 2.6z"
        width={1.5}
      />
    </>
  ),
  code: (
    <Page color="#4a63d9">
      <Sign d="m9.6 11.4-2.6 3 2.6 3M14.8 11.4l2.6 3-2.6 3" />
    </Page>
  ),
  data: (
    <Page color="#2f9488">
      <Sign
        d="M10.4 10.6c-1.4 0-1.7.7-1.7 1.8 0 1.2-.3 2-1.4 2.2 1.1.2 1.4 1 1.4 2.2 0 1.1.3 1.8 1.7 1.8M14 10.6c1.4 0 1.7.7 1.7 1.8 0 1.2.3 2 1.4 2.2-1.1.2-1.4 1-1.4 2.2 0 1.1-.3 1.8-1.7 1.8"
        width={1.6}
      />
    </Page>
  ),
  database: (
    <>
      <path d="M3.5 5.5v13c0 1.9 3.8 3.5 8.5 3.5s8.5-1.6 8.5-3.5v-13z" fill="#4e7fa6" />
      <ellipse cx="12" cy="5.5" rx="8.5" ry="3.5" fill="#8fb8d6" />
      <Sign d="M3.8 12.2c1 1.5 4.3 2.6 8.2 2.6s7.2-1.1 8.2-2.6" width={1.5} />
    </>
  ),
  script: (
    <Tile color="#4d5a6b">
      <Sign d="m6.5 8.5 3.5 3.5-3.5 3.5M12.5 15.7h5" />
    </Tile>
  ),
  font: (
    <Page color="#8d6e5c">
      <Sign d="m8.2 18.6 4-8.2 4 8.2M9.7 15.8h5" />
    </Page>
  ),
  chat: (
    <>
      <path
        d="M5 3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-6.5L7.5 22v-4H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3z"
        fill="#9a6be0"
      />
      <Sign d="M7 8.5h10M7 12.5h6" />
    </>
  ),
  file: <Page color="#98a2af" />,
};

const FOLDER_COLOR = '#4ba3ee';

// ── Which of the two ────────────────────────────────────────────────────────

const watchRootClass = (onChange: () => void) => {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  return () => observer.disconnect();
};
const isColored = () => {
  const { classList } = document.documentElement;
  return classList.contains('color-icons') || classList.contains('theme-glass');
};

interface FileTypeIconProps {
  type: FileIconType;
  /** Colour the user gave this folder */
  tint?: string | null;
}

/** As large as the text around it. */
export const FileTypeIcon = React.memo(({ type, tint }: FileTypeIconProps) => {
  const colored = useSyncExternalStore(watchRootClass, isColored);
  if (!colored) {
    const Outline = OUTLINES[type];
    return (
      <Outline
        size="1em"
        className="xp-file-icon inline-block align-middle"
        style={tint ? { color: tint } : undefined}
        data-file-type={type}
      />
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      aria-hidden="true"
      className="inline-block align-middle"
      style={{ color: tint || FOLDER_COLOR }}
      data-file-type={type}
    >
      {PICTURES[type]}
    </svg>
  );
});
FileTypeIcon.displayName = 'FileTypeIcon';
