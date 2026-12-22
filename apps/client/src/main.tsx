import React from 'react';
import ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import './i18n';
import App from './App';
import './index.css';
import {
  migrateUiState,
  startColoredFileIcons,
  startDisplaySettings,
  startTheme,
} from './lib/ui-state';

// Before the first render, so the window never flashes another theme.
migrateUiState();
startTheme();
startColoredFileIcons();
startDisplaySettings();

// Once bundled, Prism starts before refractor can tell it not to highlight the
// page by itself, and that pass overwrites code previews with "[object Object]".
(window as unknown as Record<string, unknown>).Prism = { manual: true };

// Expose React on window so extensions loaded via new Function() can access it
(window as unknown as Record<string, unknown>).React = React;
(window as unknown as Record<string, unknown>).ReactDOM = ReactDOM;

// Expose the Extension SDK so extensions can import from '@xplorer/extension-sdk'
import * as XplorerSDK from '@xplorer/extension-sdk';
(window as unknown as Record<string, unknown>).XplorerSDK = XplorerSDK;

// Install theme event bridge so extension themes register in the theme picker
import { installThemeEventBridge } from './lib/theme-registry';
installThemeEventBridge();

import { toast } from './hooks/use-toast';
window.addEventListener('xplorer:extension-toast', ((e: CustomEvent) => {
  const { title, description, variant } = e.detail;
  toast({ title, description, variant });
}) as EventListener);

window.addEventListener('unhandledrejection', (event) => {
  console.error('[Unhandled Promise Rejection]', event.reason);
});

createRoot(document.getElementById('root')!).render(<App />);
