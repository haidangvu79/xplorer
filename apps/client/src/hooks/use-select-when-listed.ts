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
 * Select a file by path, now or as soon as its folder is listed.
 *
 * Opening another folder clears the selection, so a file cannot be selected
 * together with the navigation that leads to it.
 */
export const useSelectWhenListed = ({
  files,
  setSelectedFile,
  setSelectedFiles,
}: SelectWhenListedOptions) => {
  const pendingRef = useRef<string | null>(null);

  const select = useCallback(
    (file: FileEntry) => {
      pendingRef.current = null;
      setSelectedFile(file);
      setSelectedFiles(new Set([file.path]));
      window.dispatchEvent(new CustomEvent(REVEAL_FILE_EVENT, { detail: { path: file.path } }));
    },
    [setSelectedFile, setSelectedFiles],
  );

  useEffect(() => {
    const target = pendingRef.current;
    if (!target || files.length === 0) return;
    const file = files.find((f) => f.path === target);
    if (file) {
      select(file);
    } else if (parentOf(files[0].path) === parentOf(target)) {
      // The right folder, but the file is gone or not shown
      pendingRef.current = null;
    }
  }, [files, select]);

  return useCallback(
    (path: string) => {
      const file = files.find((f) => f.path === path);
      if (file) select(file);
      else pendingRef.current = path;
    },
    [files, select],
  );
};
