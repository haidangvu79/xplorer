import { useState, useEffect, useCallback } from 'react';
import { applyTheme } from '@/lib/utils';
import { useAllThemes, installThemeEventBridge } from '@/lib/theme-registry';
import { loadSavedTheme } from '@/lib/ui-state';

// Install the event bridge once (listens for extension theme register/unregister)
installThemeEventBridge();

export const useThemeManager = () => {
  const themes = useAllThemes();
  const [theme, setTheme] = useState(() => loadSavedTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const handleApplyTheme = useCallback((themeKey: string) => setTheme(themeKey), []);

  return {
    themes,
    theme,
    setTheme,
    handleApplyTheme,
  };
};
