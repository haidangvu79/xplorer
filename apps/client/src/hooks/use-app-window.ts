import { useEffect, useRef, useState } from 'react';
import { isTauri } from '@/lib/transport';

/** The native window, and whether it is maximized. */
export const useAppWindow = () => {
  const [isMaximized, setIsMaximized] = useState(false);
  const appWindowRef = useRef<Awaited<
    ReturnType<typeof import('@tauri-apps/api/window').getCurrentWindow>
  > | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const cleanupRef = { current: null as (() => void) | null };
    (async () => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      if (cancelled) return;
      appWindowRef.current = win;
      win
        .isMaximized()
        .then(setIsMaximized)
        .catch((err: unknown) => console.warn('Failed to check maximized state:', err));
      const unlisten = win.onResized(() => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          win
            .isMaximized()
            .then(setIsMaximized)
            .catch((err: unknown) => console.warn('Failed to check maximized state:', err));
        }, 150);
      });
      // Store unlisten for cleanup
      if (!cancelled) {
        cleanupRef.current = async () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          (await unlisten)();
        };
      }
    })();
    return () => {
      cancelled = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      cleanupRef.current?.();
    };
  }, []);

  return { appWindowRef, isMaximized };
};
