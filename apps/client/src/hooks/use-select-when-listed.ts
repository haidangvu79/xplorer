import { useCallback, useEffect, useRef } from 'react';
import type { FileEntry } from '@/lib/tauri-api';

/** Asks the file grid to scroll to a file it lists */
export const REVEAL_FILE_EVENT = 'reveal-file';

const parentOf = (path: string): string => path.replace(/[/\\][^/\\]*$/, '');

interface SelectWhenListedOptions {
  /** Files listed in the active pane */
  files: FileEntry[];
  setSelectedFile: (file: FileEntry | null) => void;
  setSelectedFiles: (paths: Set<string>) => void;
}

/**
 * Select a file by path, or several, now or as soon as their folder is listed.
 *
 * Opening another folder clears the selection, so a file cannot be selected
 * together with the navigation that leads to it.
 */
export const useSelectWhenListed = ({
  files,
  setSelectedFile,
  setSelectedFiles,
}: SelectWhenListedOptions) => {
  const pendingRef = useRef<string[]>([]);

  const select = useCallback(
    (found: FileEntry[]) => {
      const [first] = found;
      pendingRef.current = [];
      setSelectedFile(first);
      setSelectedFiles(new Set(found.map((f) => f.path)));
      window.dispatchEvent(new CustomEvent(REVEAL_FILE_EVENT, { detail: { path: first.path } }));
    },
    [setSelectedFile, setSelectedFiles],
  );

  useEffect(() => {
    const targets = pendingRef.current;
    if (targets.length === 0 || files.length === 0) return;
    const found = files.filter((f) => targets.includes(f.path));
    if (found.length > 0) {
      select(found);
    } else if (targets.some((target) => parentOf(files[0].path) === parentOf(target))) {
      // The right folder, but the file is gone or not shown
      pendingRef.current = [];
    }
  }, [files, select]);

  return useCallback(
    (paths: string | string[]) => {
      const targets = typeof paths === 'string' ? [paths] : paths;
      const found = files.filter((f) => targets.includes(f.path));
      if (found.length > 0 && found.length === targets.length) select(found);
      else pendingRef.current = targets;
    },
    [files, select],
  );
};
