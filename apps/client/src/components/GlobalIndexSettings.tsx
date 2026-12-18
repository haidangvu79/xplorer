import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  TauriAPI,
  type GlobalIndexSettings as Settings,
  type GlobalIndexStatus,
  type GlobalRootStatus,
} from '@/lib/tauri-api';
import { useToast } from '@/hooks/use-toast';
import { formatFileSize } from '@/lib/utils';

const POLL_SCANNING_MS = 1_000;
const POLL_IDLE_MS = 5_000;

const STATE_COLORS: Record<GlobalRootStatus['state'], string> = {
  ready: 'bg-green-500',
  partial: 'bg-yellow-500',
  offline: 'bg-gray-400',
  denied: 'bg-red-500',
  pending: 'bg-blue-400',
};

const formatTime = (unixSecs: number): string =>
  unixSecs > 0 ? new Date(unixSecs * 1000).toLocaleString() : '—';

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
    <div className="bg-xp-surface border-xp-border rounded-lg border p-4">
      <h3 className="text-xp-text font-medium">{title}</h3>
      <p className="text-xp-text-muted mb-3 text-sm">{description}</p>
      <div className="mb-3 flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder={placeholder}
          className="bg-xp-bg border-xp-border text-xp-text flex-1 rounded-md border px-3 py-2 text-sm"
        />
        <button
          onClick={add}
          className="bg-xp-blue rounded-md px-3 py-2 text-sm text-white hover:opacity-90"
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
              className="text-xs text-red-400 hover:text-red-300"
            >
              {removeLabel}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};

const RootRow = ({ root }: { root: GlobalRootStatus }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const denied = root.issues.some((i) => i.kind === 'permission_denied') || root.state === 'denied';
  return (
    <li className="border-xp-border border-b py-2 last:border-b-0">
      <div className="flex items-center justify-between gap-2 text-sm">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${STATE_COLORS[root.state]}`} />
          <code className="text-xp-text truncate">{root.path}</code>
        </div>
        <span className="text-xp-text-muted flex shrink-0 items-center gap-2 text-xs">
          <span
            className={root.watching ? 'text-green-400' : 'text-xp-text-muted'}
            title={
              root.updatedAt > 0
                ? t('settings.globalIndex.rootUpdated', { time: formatTime(root.updatedAt) })
                : undefined
            }
          >
            {root.watching
              ? t('settings.globalIndex.watching')
              : t('settings.globalIndex.notWatching')}
          </span>
          {t(`settings.globalIndex.state.${root.state}`)}
        </span>
      </div>
      <div className="text-xp-text-muted mt-1 pl-4 text-xs">
        {t('settings.globalIndex.rootSummary', {
          entries: root.entries.toLocaleString(),
          excluded: root.excludedCount.toLocaleString(),
          issues: root.issueCount.toLocaleString(),
          scanned: formatTime(root.scannedAt),
          seconds: (root.scanDurationMs / 1000).toFixed(1),
        })}
        {root.updatedAt > 0 && (
          <> · {t('settings.globalIndex.rootUpdated', { time: formatTime(root.updatedAt) })}</>
        )}
        {root.issueCount > 0 && (
          <button onClick={() => setOpen(!open)} className="text-xp-blue ml-2 hover:underline">
            {open ? t('settings.globalIndex.hideIssues') : t('settings.globalIndex.showIssues')}
          </button>
        )}
      </div>
      {denied && (
        <p className="mt-1 pl-4 text-xs text-yellow-400">{t('settings.globalIndex.deniedHint')}</p>
      )}
      {open && (
        <ul className="mt-1 space-y-0.5 pl-4">
          {root.issues.map((i) => (
            <li key={`${i.path}-${i.kind}`} className="text-xp-text-muted text-xs">
              <code>{i.path}</code> — {i.kind}
            </li>
          ))}
          {root.issueCount > root.issues.length && (
            <li className="text-xp-text-muted text-xs">
              {t('settings.globalIndex.moreIssues', {
                count: root.issueCount - root.issues.length,
              })}
            </li>
          )}
        </ul>
      )}
    </li>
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

  const save = async (): Promise<boolean> => {
    if (!settings) return false;
    try {
      await TauriAPI.setGlobalIndexSettings(settings);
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

  const scanNow = async () => {
    if (dirty && !(await save())) return;
    await run(() => TauriAPI.startGlobalScan());
  };

  if (!settings) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="border-xp-blue h-8 w-8 animate-spin rounded-full border-b-2" />
      </div>
    );
  }

  return (
    <div className="mb-8 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xp-text text-xl font-semibold">{t('settings.globalIndex.title')}</h2>
          <p className="text-xp-text-muted text-sm">{t('settings.globalIndex.subtitle')}</p>
        </div>
        {status && (
          <div className="text-xp-text-muted text-right text-xs">
            {t('settings.globalIndex.totals', {
              entries: status.totalEntries.toLocaleString(),
              memory: formatFileSize(status.estimatedMemoryBytes),
            })}
          </div>
        )}
      </div>

      <div className="bg-xp-surface border-xp-border flex flex-wrap items-center gap-2 rounded-lg border p-4">
        <button
          onClick={() => update({ enabled: !settings.enabled })}
          className={`rounded-md px-4 py-2 text-sm text-white ${
            settings.enabled ? 'bg-green-600 hover:bg-green-700' : 'bg-gray-600 hover:bg-gray-700'
          }`}
        >
          {settings.enabled
            ? t('settings.globalIndex.enabled')
            : t('settings.globalIndex.disabled')}
        </button>
        <label className="text-xp-text flex items-center gap-2 text-sm">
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
            onClick={save}
            className="bg-xp-blue rounded-md px-4 py-2 text-sm text-white hover:opacity-90"
          >
            {t('settings.globalIndex.save')}
          </button>
        )}
        {!scanning ? (
          <button
            onClick={scanNow}
            disabled={!settings.enabled}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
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
              className="bg-xp-bg border-xp-border text-xp-text rounded-md border px-4 py-2 text-sm"
            >
              {status?.paused ? t('settings.globalIndex.resume') : t('settings.globalIndex.pause')}
            </button>
            <button
              onClick={() => run(() => TauriAPI.cancelGlobalScan())}
              className="rounded-md bg-red-600 px-4 py-2 text-sm text-white hover:bg-red-700"
            >
              {t('settings.globalIndex.cancel')}
            </button>
          </>
        )}
      </div>

      {scanning && status && (
        <div className="bg-xp-surface border-xp-border rounded-lg border p-4 text-sm">
          <div className="text-xp-text mb-1 flex items-center gap-2">
            <span className="h-2 w-2 animate-pulse rounded-full bg-blue-500" />
            {status.paused ? t('settings.globalIndex.paused') : t('settings.globalIndex.scanning')}
          </div>
          <div className="text-xp-text-muted text-xs">
            {t('settings.globalIndex.progress', {
              dirs: status.dirsScanned.toLocaleString(),
              entries: status.entriesFound.toLocaleString(),
              issues: status.issuesFound.toLocaleString(),
            })}
          </div>
          <code className="text-xp-text-muted block truncate text-xs">{status.currentPath}</code>
        </div>
      )}

      {status?.lastError && <p className="text-sm text-red-400">{status.lastError}</p>}

      {status && status.roots.length > 0 && (
        <div className="bg-xp-surface border-xp-border rounded-lg border p-4">
          <h3 className="text-xp-text mb-2 font-medium">{t('settings.globalIndex.coverage')}</h3>
          <ul>
            {status.roots.map((r) => (
              <RootRow key={r.path} root={r} />
            ))}
          </ul>
          <p className="text-xp-text-muted mt-2 text-xs">
            {t('settings.globalIndex.liveSummary', {
              changes: status.changesApplied.toLocaleString(),
              lastChange: formatTime(status.lastChangeAt),
              lastReconcile: formatTime(status.lastReconcileAt),
            })}
            {status.unsavedChanges && (
              <span className="ml-2 text-yellow-400">
                {t('settings.globalIndex.unsavedChanges')}
              </span>
            )}
          </p>
          {status.coveredRoots.length > 0 && (
            <p className="text-xp-text-muted mt-2 text-xs">
              {t('settings.globalIndex.coveredRoots', { roots: status.coveredRoots.join(', ') })}
            </p>
          )}
        </div>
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
