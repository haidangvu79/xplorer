import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderOpen } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { isMac } from '@/lib/constants';
import { TauriAPI } from '@/lib/tauri-api';
import { Divider, SectionTitle, SettingRow, Toggle } from './shared';

/** macOS only: "Show in Finder" of other apps goes to this app. */
export const MacFileViewerSettings = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  // Unknown until macOS has answered
  const [isDefault, setIsDefault] = useState<boolean | null>(null);

  useEffect(() => {
    if (!isMac) return;
    TauriAPI.getShellIntegrationStatus()
      .then((status) => setIsDefault(status.is_default_handler))
      .catch((err: unknown) => console.warn('Failed to read the file viewer:', err));
  }, []);

  if (isDefault === null) return null;

  const change = async (enable: boolean) => {
    try {
      await TauriAPI.setDefaultFolderHandler(enable);
      // What macOS made of it, not what was asked for
      setIsDefault((await TauriAPI.getShellIntegrationStatus()).is_default_handler);
    } catch (err) {
      toast({
        title: t('settings.general.macFileViewerFailed'),
        description: String(err),
        variant: 'destructive',
      });
    }
  };

  return (
    <>
      <Divider />
      <SectionTitle title={t('settings.general.systemIntegration')} />
      <SettingRow
        icon={FolderOpen}
        label={t('settings.general.macFileViewer')}
        description={t('settings.general.macFileViewerDesc')}
      >
        <Toggle
          id="macFileViewer"
          label={t('settings.general.macFileViewer')}
          checked={isDefault}
          onChange={change}
        />
      </SettingRow>
      {isDefault && (
        <p className="px-4 pb-2 text-xs text-xp-text-muted">
          {t('settings.general.macFileViewerNote')}
        </p>
      )}
    </>
  );
};
