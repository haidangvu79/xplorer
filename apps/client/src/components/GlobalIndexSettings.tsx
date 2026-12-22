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
  ready: 'bg-xp-green',
  partial: 'bg-xp-yellow',
  offline: 'bg-xp-text-muted',
  denied: 'bg-xp-red',
  pending: 'bg-xp-text-muted',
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

const RootRow = ({ root }: { root: GlobalRootStatus }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const denied = root.issues.some((i) => i.kind === 'permission_denied') || root.state === 'denied';
  return (
    <li className="border-b border-xp-border py-2 last:border-b-0">
      <div className="flex items-center justify-between gap-2 text-sm">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${STATE_COLORS[root.state]}`} />
          <code className="truncate text-xp-text">{root.path}</code>
        </div>
        <span className="flex shrink-0 items-center gap-2 text-xs text-xp-text-muted">
          <span
            className={root.watching ? 'text-xp-green' : 'text-xp-text-muted'}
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
      <div className="mt-1 pl-4 text-xs text-xp-text-muted">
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
          <button onClick={() => setOpen(!open)} className="ml-2 text-xp-text underline">
            {open ? t('settings.globalIndex.hideIssues') : t('settings.globalIndex.showIssues')}
          </button>
        )}
      </div>
      {denied && (
        <p className="mt-1 pl-4 text-xs text-xp-yellow">{t('settings.globalIndex.deniedHint')}</p>
      )}
      {open && (
        <ul className="mt-1 space-y-0.5 pl-4">
          {root.issues.map((i) => (
            <li key={`${i.path}-${i.kind}`} className="text-xs text-xp-text-muted">
              <code>{i.path}</code> — {i.kind}
            </li>
          ))}
          {root.issueCount > root.issues.length && (
            <li className="text-xs text-xp-text-muted">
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
              ? 'border-xp-green/40 bg-xp-green/15 text-xp-green hover:bg-xp-green/25'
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
            onClick={save}
            className="rounded-md bg-xp-fill px-4 py-2 text-sm text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
          >
            {t('settings.globalIndex.save')}
          </button>
        )}
        {!scanning ? (
          <button
            onClick={scanNow}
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
              className="rounded-md border border-xp-red/40 bg-xp-red/15 px-4 py-2 text-sm font-medium text-xp-red transition-colors hover:bg-xp-red/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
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

      {status && status.roots.length > 0 && (
        <div className="rounded-lg border border-xp-border bg-xp-surface p-4">
          <h3 className="mb-2 font-medium text-xp-text">{t('settings.globalIndex.coverage')}</h3>
          <ul>
            {status.roots.map((r) => (
              <RootRow key={r.path} root={r} />
            ))}
          </ul>
          <p className="mt-2 text-xs text-xp-text-muted">
            {t('settings.globalIndex.liveSummary', {
              changes: status.changesApplied.toLocaleString(),
              lastChange: formatTime(status.lastChangeAt),
              lastReconcile: formatTime(status.lastReconcileAt),
            })}
            {status.unsavedChanges && (
              <span className="ml-2 text-xp-yellow">
                {t('settings.globalIndex.unsavedChanges')}
              </span>
            )}
          </p>
          {status.coveredRoots.length > 0 && (
            <p className="mt-2 text-xs text-xp-text-muted">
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
