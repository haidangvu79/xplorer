import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'wouter';
import {
  Palette,
  FolderClosed,
  Check,
  Globe,
  Type,
  Sparkles,
  PanelLeft,
  Bell,
  Save,
  HelpCircle,
  AlertTriangle,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { startTour, resetTourCompleted } from '@/hooks/use-tour';
import { resetBetaWarning } from '@/components/dialogs/BetaWarningDialog';
import { applyFontSize, type ThemeDef } from '@/lib/utils';
import AccessibilitySettings from './AccessibilitySettings';
import BackupRestoreSettings from './BackupRestoreSettings';
import { useAllThemes } from '@/lib/theme-registry';
import {
  applyAccessibility,
  loadSavedTheme,
  saveTheme,
  loadColoredFileIcons,
  saveColoredFileIcons,
  saveAdvancedFeatures,
  saveSidebarOptionalSections,
} from '@/lib/ui-state';
import { useAdvancedFeatures } from '@/hooks/use-advanced-features';
import {
  Toggle,
  SelectField,
  SettingRow,
  SectionTitle,
  Divider,
  SystemIntegrationSettings,
  type AppSettings,
  DEFAULT_SETTINGS,
} from './shared';
import { MacFileViewerSettings } from './MacFileViewerSettings';

interface GeneralSettingsProps {
  settings: AppSettings;
  updateSetting: (key: string, value: string | boolean | number) => void;
  setSettings: (s: AppSettings) => void;
}

const languageOptions = [
  { value: 'en', label: 'English' },
  { value: 'zh', label: '中文' },
  { value: 'ja', label: '日本語' },
  { value: 'id', label: 'Bahasa Indonesia' },
];

const GeneralSettings = ({ settings, updateSetting, setSettings }: GeneralSettingsProps) => {
  const [, setLocation] = useLocation();
  const { t, i18n } = useTranslation();
  const allThemes = useAllThemes();
  const [theme, setTheme] = useState(() => loadSavedTheme());
  const [coloredIcons, setColoredIcons] = useState(() => loadColoredFileIcons());
  const advancedFeatures = useAdvancedFeatures();

  const themeEntries = Object.entries(allThemes);

  const getSwatchHalves = (key: string, th: ThemeDef): [string, string] => {
    if (key === 'system') {
      return [allThemes.light?.bg ?? th.bg, allThemes.dark?.bg ?? th.text];
    }
    const left = th.bg === 'transparent' ? th.primary : th.bg;
    return [left, th.primary];
  };

  const fontSizes = [
    { value: 'small', label: t('settings.general.small') },
    { value: 'medium', label: t('settings.general.medium') },
    { value: 'large', label: t('settings.general.large') },
    { value: 'xl', label: t('settings.general.extraLarge') },
  ];

  const sidebarWidths = [
    { value: 'narrow', label: t('settings.general.narrow') },
    { value: 'medium', label: t('settings.general.medium') },
    { value: 'wide', label: t('settings.general.wide') },
  ];

  return (
    <div className="space-y-1">
      <SectionTitle title={t('settings.general.appearance')} />
      <div className="rounded-lg px-4 py-3">
        <div className="mb-2.5 flex items-center gap-3">
          <Palette size={18} className="shrink-0 text-xp-text-secondary" />
          <div className="min-w-0">
            <div className="text-sm font-medium text-xp-text">{t('settings.general.theme')}</div>
            <div className="mt-0.5 text-xs leading-relaxed text-xp-text-secondary">
              {t('settings.general.themeDesc')}
            </div>
          </div>
        </div>
        <div
          role="radiogroup"
          aria-label={t('settings.general.theme')}
          className="ml-[30px] grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {themeEntries.map(([key, th]) => {
            const isSelected = theme === key;
            const [leftColor, rightColor] = getSwatchHalves(key, th);
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => {
                  setTheme(key);
                  saveTheme(key);
                  updateSetting('theme', key);
                }}
                className={`flex items-center gap-2 rounded-md border px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus ${
                  isSelected
                    ? 'border-xp-focus bg-xp-selected font-medium text-xp-text'
                    : 'border-xp-border bg-xp-surface/50 text-xp-text-secondary hover:border-xp-border-light hover:bg-xp-surface-light hover:text-xp-text'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="flex h-4 w-4 shrink-0 overflow-hidden rounded-full border border-xp-border-light"
                >
                  <span className="h-full w-1/2" style={{ backgroundColor: leftColor }} />
                  <span className="h-full w-1/2" style={{ backgroundColor: rightColor }} />
                </span>
                <span className="min-w-0 flex-1 truncate">{th.name}</span>
                {isSelected && <Check size={13} className="shrink-0 text-xp-text" />}
              </button>
            );
          })}
        </div>
      </div>
      <SettingRow
        icon={FolderClosed}
        label={t('settings.general.coloredFileIcons')}
        description={t('settings.general.coloredFileIconsDesc')}
      >
        <Toggle
          id="coloredFileIcons"
          label={t('settings.general.coloredFileIcons')}
          checked={coloredIcons}
          onChange={(v) => {
            setColoredIcons(v);
            saveColoredFileIcons(v);
          }}
        />
      </SettingRow>
      <SettingRow
        icon={Globe}
        label={t('settings.general.language')}
        description={t('settings.general.languageDesc')}
      >
        <SelectField
          label={t('settings.general.language')}
          value={settings.language || i18n.language?.split('-')[0] || 'en'}
          onChange={(v) => {
            updateSetting('language', v);
            i18n.changeLanguage(v);
          }}
          options={languageOptions}
        />
      </SettingRow>
      <SettingRow
        icon={Type}
        label={t('settings.general.fontSize')}
        description={t('settings.general.fontSizeDesc')}
      >
        <SelectField
          label={t('settings.general.fontSize')}
          value={settings.fontSize}
          onChange={(v) => {
            updateSetting('fontSize', v);
            applyFontSize(v as 'small' | 'medium' | 'large' | 'xl');
          }}
          options={fontSizes}
        />
      </SettingRow>
      <SettingRow
        icon={Sparkles}
        label={t('settings.general.animations')}
        description={t('settings.general.animationsDesc')}
      >
        <Toggle
          id="animations"
          label={t('settings.general.animations')}
          checked={settings.enableAnimations}
          onChange={(v) => updateSetting('enableAnimations', v)}
        />
      </SettingRow>

      <Divider />
      <SectionTitle title={t('settings.general.layout')} />
      <SettingRow
        icon={PanelLeft}
        label={t('settings.general.sidebarWidth')}
        description={t('settings.general.sidebarWidthDesc')}
      >
        <SelectField
          label={t('settings.general.sidebarWidth')}
          value={settings.sidebarWidth}
          onChange={(v) => updateSetting('sidebarWidth', v)}
          options={sidebarWidths}
        />
      </SettingRow>

      <Divider />
      <SectionTitle title={t('settings.general.system')} />
      <SettingRow
        icon={Bell}
        label={t('settings.general.notifications')}
        description={t('settings.general.notificationsDesc')}
      >
        <Toggle
          id="notifications"
          label={t('settings.general.notifications')}
          checked={settings.enableNotifications}
          onChange={(v) => updateSetting('enableNotifications', v)}
        />
      </SettingRow>
      <SettingRow
        icon={Save}
        label={t('settings.general.autoSave')}
        description={t('settings.general.autoSaveDesc')}
      >
        <Toggle
          id="autoSave"
          label={t('settings.general.autoSave')}
          checked={settings.autoSave}
          onChange={(v) => updateSetting('autoSave', v)}
        />
      </SettingRow>

      <SystemIntegrationSettings />
      <MacFileViewerSettings />

      <Divider />
      <SectionTitle title={t('settings.general.advanced')} />
      <SettingRow
        icon={SlidersHorizontal}
        label={t('settings.general.advancedFeatures')}
        description={t('settings.general.advancedFeaturesDesc')}
      >
        <Toggle
          id="advancedFeatures"
          label={t('settings.general.advancedFeatures')}
          checked={advancedFeatures}
          onChange={saveAdvancedFeatures}
        />
      </SettingRow>

      <Divider />
      <AccessibilitySettings settings={settings} updateSetting={updateSetting} />

      <Divider />
      <BackupRestoreSettings />

      <Divider />
      <SectionTitle title={t('settings.general.help')} />
      <SettingRow
        icon={HelpCircle}
        label={t('settings.general.onboardingTour')}
        description={t('settings.general.onboardingTourDesc')}
      >
        <button
          onClick={() => {
            resetTourCompleted();
            setLocation('/');
            setTimeout(() => startTour(), 300);
          }}
          className="flex items-center gap-2 rounded-md bg-xp-fill px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
        >
          {t('settings.general.replayTour')}
        </button>
      </SettingRow>
      <SettingRow
        icon={AlertTriangle}
        label={t('settings.general.betaWarning')}
        description={t('settings.general.betaWarningDesc')}
      >
        <button
          onClick={() => {
            resetBetaWarning();
            setLocation('/');
          }}
          className="flex items-center gap-2 rounded-md border border-xp-orange/40 bg-xp-orange/15 px-3 py-2 text-sm font-medium text-xp-orange transition-colors hover:bg-xp-orange/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
        >
          {t('settings.general.showWarning')}
        </button>
      </SettingRow>

      <Divider />
      <div className="px-4 pt-4">
        <button
          onClick={() => {
            setSettings(DEFAULT_SETTINGS);
            setTheme(DEFAULT_SETTINGS.theme);
            saveTheme(DEFAULT_SETTINGS.theme);
            applyFontSize('medium');
            applyAccessibility(DEFAULT_SETTINGS);
            setColoredIcons(false);
            saveColoredFileIcons(false);
            saveAdvancedFeatures(false);
            saveSidebarOptionalSections({ recent: false, collections: false, fileTree: false });
          }}
          className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-xp-red transition-colors hover:bg-xp-red/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
        >
          <RotateCcw size={14} />
          {t('settings.resetAll')}
        </button>
      </div>
    </div>
  );
};

export default GeneralSettings;
