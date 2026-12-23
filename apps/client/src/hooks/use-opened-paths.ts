import { useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { TauriAPI } from '@/lib/tauri-api';

/** Runs `callback` each time macOS has asked the app to show something */
const usePathsOpenedEvent = (callback: () => void) => {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    let stopped = false;
    let unlisten: (() => void) | undefined;
    TauriAPI.listenToEvent('paths-opened', () => callbackRef.current())
      .then((fn) => {
        if (stopped) fn();
        else unlisten = fn;
      })
      .catch((err: unknown) => console.warn('Failed to listen for opened paths:', err));
    return () => {
      stopped = true;
      unlisten?.();
    };
  }, []);
};

/**
 * Shows the folder or file macOS asked for, from "Open With", the Dock icon or
 * "Show in Finder" of another app. The backend keeps the request until it is
 * taken, so one that started the app, or came while Settings was open, counts too.
 */
export const useOpenedPaths = (show: (path: string, isDir: boolean) => void) => {
  const showRef = useRef(show);
  showRef.current = show;

  const takeRef = useRef(async () => {
    try {
      const opened = await TauriAPI.takeOpenedPaths();
      // Several files come from one folder: going to the first shows them all
      if (opened?.[0]) showRef.current(opened[0].path, opened[0].is_dir);
    } catch (err) {
      console.warn('Failed to read opened paths:', err);
    }
  });

  usePathsOpenedEvent(takeRef.current);
  useEffect(() => void takeRef.current(), []);
};

/** Leaves pages without files, such as Settings, when macOS asks to show one */
export const useExplorerForOpenedPaths = () => {
  const [location, setLocation] = useLocation();
  usePathsOpenedEvent(() => {
    if (location !== '/' && location !== '/explorer') setLocation('/');
  });
};
