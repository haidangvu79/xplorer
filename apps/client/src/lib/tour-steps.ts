import i18n from '@/i18n';
import { loadAdvancedFeatures } from '@/lib/ui-state';

export interface TourStep {
  /** data-tour attribute value of the target element, or null for a centered step */
  target: string | null;
  title: string;
  description: string;
  /** Preferred tooltip placement; auto-flips if not enough space */
  placement: 'top' | 'bottom' | 'left' | 'right' | 'center';
  /** Lucide icon name */
  icon: string;
}

/** Tour steps; anything about a hidden feature is left out while advanced features are off. */
export const getTourSteps = (): TourStep[] => {
  const advanced = loadAdvancedFeatures();

  const panelSteps: TourStep[] = [
    {
      target: 'extensions-bar',
      title: i18n.t('tour.extensions.title'),
      description: i18n.t('tour.extensions.description'),
      placement: 'left',
      icon: 'Puzzle',
    },
    {
      target: 'bottom-panel-toggle',
      title: i18n.t('tour.terminal.title'),
      description: i18n.t('tour.terminal.description'),
      placement: 'top',
      icon: 'Terminal',
    },
  ];

  const extensionPacksStep: TourStep = {
    target: 'extensions-bar',
    title: i18n.t('tour.extensionPacks.title'),
    description: i18n.t('tour.extensionPacks.description'),
    placement: 'left',
    icon: 'Package',
  };

  return [
    {
      target: null,
      title: i18n.t('tour.welcome.title'),
      description: i18n.t('tour.welcome.description'),
      placement: 'center',
      icon: 'Sparkles',
    },
    {
      target: null,
      title: i18n.t('tour.fullDiskAccess.title'),
      description: i18n.t('tour.fullDiskAccess.description'),
      placement: 'center',
      icon: 'Shield',
    },
    {
      target: 'sidebar',
      title: i18n.t('tour.sidebar.title'),
      description: i18n.t('tour.sidebar.description'),
      placement: 'right',
      icon: 'PanelLeft',
    },
    {
      target: 'file-grid',
      title: i18n.t('tour.fileBrowser.title'),
      description: i18n.t('tour.fileBrowser.description'),
      placement: 'bottom',
      icon: 'FolderOpen',
    },
    {
      target: 'top-bar',
      title: i18n.t('tour.topBar.title'),
      description: i18n.t('tour.topBar.description'),
      placement: 'bottom',
      icon: 'Search',
    },
    ...(advanced ? panelSteps : []),
    {
      target: null,
      title: i18n.t('tour.shortcuts.title'),
      description: i18n.t('tour.shortcuts.description'),
      placement: 'center',
      icon: 'Keyboard',
    },
    {
      target: null,
      title: i18n.t('tour.commandPalette.title'),
      description: advanced
        ? i18n.t('tour.commandPalette.description')
        : i18n.t('tour.commandPalette.descriptionBasic'),
      placement: 'center',
      icon: 'Command',
    },
    ...(advanced ? [extensionPacksStep] : []),
    {
      target: null,
      title: i18n.t('tour.allSet.title'),
      description: advanced
        ? i18n.t('tour.allSet.description')
        : i18n.t('tour.allSet.descriptionBasic'),
      placement: 'center',
      icon: 'CheckCircle',
    },
  ];
};
