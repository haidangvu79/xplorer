import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  TauriAPI,
  type GlobalIndexSettings as Settings,
  type GlobalIndexStatus,
} from '@/lib/tauri-api';
import IndexCoverage from '@/components/settings/IndexCoverage';
import { useToast } from '@/hooks/use-toast';
import { formatFileSize } from '@/lib/utils';

const POLL_SCANNING_MS = 1_000;
const POLL_IDLE_MS = 5_000;

interface ListEditorProps {
  title: string;
  description: string;
  items: string[];
  placeholder: string;
  addLabel: string;
  removeLabel: string;
  onChange: (items: string[]) => void;
}

const ListEditor = ({
  title,
  description,
  items,
  placeholder,
  addLabel,
  removeLabel,
  onChange,
}: ListEditorProps) => {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (v && !items.includes(v)) onChange([...items, v]);
    setDraft('');
  };
  return (
    <div className="rounded-lg border border-xp-border bg-xp-surface p-4">
      <h3 className="font-medium text-xp-text">{title}</h3>
      <p className="mb-3 text-sm text-xp-text-muted">{description}</p>
      <div className="mb-3 flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder={placeholder}
          className="flex-1 rounded-md border border-xp-border bg-xp-bg px-3 py-2 text-sm text-xp-text focus:border-xp-focus focus:outline-none focus:ring-1 focus:ring-xp-focus"
        />
        <button
          onClick={add}
          className="rounded-md bg-xp-fill px-3 py-2 text-sm text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
        >
          {addLabel}
        </button>
      </div>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item} className="flex items-center justify-between text-sm">
            <code className="text-xp-text">{item}</code>
            <button
              onClick={() => onChange(items.filter((i) => i !== item))}
              className="text-xs text-xp-red hover:underline"
            >
              {removeLabel}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

const GlobalIndexSettings = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<GlobalIndexStatus | null>(null);
  const [dirty, setDirty] = useState(false);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await TauriAPI.getGlobalIndexStatus());
    } catch (err) {
      console.error('Failed to load global index status:', err);
    }
  }, []);

  useEffect(() => {
    TauriAPI.getGlobalIndexSettings()
      .then(setSettings)
      .catch((err) => console.error('Failed to load global index settings:', err));
    refreshStatus();
  }, [refreshStatus]);

  const scanning = status?.scanning ?? false;
  useEffect(() => {
    const id = setInterval(refreshStatus, scanning ? POLL_SCANNING_MS : POLL_IDLE_MS);
    return () => clearInterval(id);
  }, [scanning, refreshStatus]);

  const update = (patch: Partial<Settings>) => {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev));
    setDirty(true);
  };

  const save = async (next: Settings | null = settings): Promise<boolean> => {
    if (!next) return false;
    try {
      await TauriAPI.setGlobalIndexSettings(next);
      setSettings(next);
      setDirty(false);
      await refreshStatus();
      return true;
    } catch (err) {
      toast({
        title: t('settings.globalIndex.saveError'),
        description: String(err),
        variant: 'destructive',
      });
      return false;
    }
  };

  const run = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (err) {
      toast({
        title: t('settings.globalIndex.actionError'),
        description: String(err),
        variant: 'destructive',
      });
    }
    await refreshStatus();
  };

  const scan = (roots?: string[]) => run(() => TauriAPI.startGlobalScan(roots));

  /** Scan with the rules on screen: all folders, or only `roots` */
  const saveAndScan = async (roots?: string[]) => {
    if (dirty && !(await save())) return;
    await scan(roots);
  };

  const addVolume = async (path: string) => {
    if (!settings) return;
    if (!(await save({ ...settings, roots: [...settings.roots, path] }))) return;
    await scan([path]);
  };

  if (!settings) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-xp-text-secondary" />
      </div>
    );
  }

  return (
    <div className="mb-8 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-semibold text-xp-text">{t('settings.globalIndex.title')}</h2>
          <p className="text-sm text-xp-text-muted">{t('settings.globalIndex.subtitle')}</p>
        </div>
        {status && (
          <div className="text-right text-xs text-xp-text-muted">
            {t('settings.globalIndex.totals', {
              entries: status.totalEntries.toLocaleString(),
              memory: formatFileSize(status.estimatedMemoryBytes),
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-xp-border bg-xp-surface p-4">
        <button
          onClick={() => update({ enabled: !settings.enabled })}
          className={`rounded-md border px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus ${
            settings.enabled
              ? 'border-xp-green/40 bg-xp-green/15 text-xp-green hover:bg-xp-green/20'
              : 'border-xp-border bg-xp-surface-light text-xp-text-secondary hover:text-xp-text'
          }`}
        >
          {settings.enabled
            ? t('settings.globalIndex.enabled')
            : t('settings.globalIndex.disabled')}
        </button>
        <label className="flex items-center gap-2 text-sm text-xp-text">
          <input
            type="checkbox"
            checked={settings.includeHidden}
            onChange={(e) => update({ includeHidden: e.target.checked })}
          />
          {t('settings.globalIndex.includeHidden')}
        </label>
        <div className="flex-1" />
        {dirty && (
          <button
            onClick={() => save()}
            className="rounded-md bg-xp-fill px-4 py-2 text-sm text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          >
            {t('settings.globalIndex.save')}
          </button>
        )}
        {!scanning ? (
          <button
            onClick={() => saveAndScan()}
            disabled={!settings.enabled}
            className="rounded-md bg-xp-fill px-4 py-2 text-sm text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:opacity-50"
          >
            {t('settings.globalIndex.scanNow')}
          </button>
        ) : (
          <>
            <button
              onClick={() =>
                run(() =>
                  status?.paused ? TauriAPI.resumeGlobalScan() : TauriAPI.pauseGlobalScan(),
                )
              }
              className="rounded-md border border-xp-border bg-xp-bg px-4 py-2 text-sm text-xp-text transition-colors hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
            >
              {status?.paused ? t('settings.globalIndex.resume') : t('settings.globalIndex.pause')}
            </button>
            <button
              onClick={() => run(() => TauriAPI.cancelGlobalScan())}
              className="rounded-md border border-xp-red/40 bg-xp-red/15 px-4 py-2 text-sm font-medium text-xp-red transition-colors hover:bg-xp-red/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
            >
              {t('settings.globalIndex.cancel')}
            </button>
          </>
        )}
      </div>

      {scanning && status && (
        <div className="rounded-lg border border-xp-border bg-xp-surface p-4 text-sm">
          <div className="mb-1 flex items-center gap-2 text-xp-text">
            <span className="h-2 w-2 animate-pulse rounded-full bg-xp-text-secondary" />
            {status.paused ? t('settings.globalIndex.paused') : t('settings.globalIndex.scanning')}
          </div>
          <div className="text-xs text-xp-text-muted">
            {t('settings.globalIndex.progress', {
              dirs: status.dirsScanned.toLocaleString(),
              entries: status.entriesFound.toLocaleString(),
              issues: status.issuesFound.toLocaleString(),
            })}
          </div>
          <code className="block truncate text-xs text-xp-text-muted">{status.currentPath}</code>
        </div>
      )}

      {status?.lastError && <p className="text-sm text-xp-red">{status.lastError}</p>}

      {status && (
        <IndexCoverage
          status={status}
          canScan={settings.enabled && status.enabled && !scanning}
          onScanRoot={(path) => saveAndScan([path])}
          onAddVolume={addVolume}
        />
      )}

      <ListEditor
        title={t('settings.globalIndex.roots')}
        description={t('settings.globalIndex.rootsDesc')}
        items={settings.roots}
        placeholder="~/Documents"
        addLabel={t('settings.globalIndex.add')}
        removeLabel={t('settings.globalIndex.remove')}
        onChange={(roots) => update({ roots })}
      />
      <ListEditor
        title={t('settings.globalIndex.excludes')}
        description={t('settings.globalIndex.excludesDesc')}
        items={settings.excludes}
        placeholder="node_modules, *.tmp, ~/Library"
        addLabel={t('settings.globalIndex.add')}
        removeLabel={t('settings.globalIndex.remove')}
        onChange={(excludes) => update({ excludes })}
      />
    </div>
  );
};

export default GlobalIndexSettings;
