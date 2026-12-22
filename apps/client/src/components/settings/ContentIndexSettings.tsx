import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  TauriAPI,
  type ContentIndexSettings as Settings,
  type ContentIndexStatus,
  type ContentProblem,
} from '@/lib/tauri-api';
import { showConfirmationToast } from '@/components/ui/Toast';
import { useToast } from '@/hooks/use-toast';
import { formatFileSize } from '@/lib/utils';
import { SelectField, Toggle } from './shared';

const POLL_BUSY_MS = 1_000;
const POLL_IDLE_MS = 5_000;
const PROBLEM_FILES = 100;

type Kind = 'documents' | 'text' | 'code' | 'data';
const KINDS: Kind[] = ['documents', 'text', 'code', 'data'];
const INDEX_SIZES_MB = [512, 1024, 2048, 5120, 10240];
const FILE_SIZES_MB = [50, 100, 250, 500, 1000];

const BUTTON =
  'shrink-0 rounded-md border border-xp-border bg-xp-bg px-3 py-1.5 text-xs text-xp-text transition-colors hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:opacity-50';

const isBusy = (status: ContentIndexStatus | null): boolean =>
  status?.state === 'starting' || status?.state === 'working';

/** The files with one kind of problem, loaded when opened. */
const ProblemRow = ({ problem, count }: { problem: ContentProblem; count: number }) => {
  const { t } = useTranslation();
  const [files, setFiles] = useState<string[] | null>(null);

  const toggle = async () => {
    if (files) {
      setFiles(null);
      return;
    }
    try {
      const found = await TauriAPI.getContentIndexProblems(problem, PROBLEM_FILES);
      setFiles(found.map((f) => f.path));
    } catch (err) {
      console.error('Failed to list files:', err);
    }
  };

  return (
    <li className="py-1 text-xs text-xp-text-muted">
      <div className="flex items-baseline gap-2">
        <span className="text-xp-text">{count.toLocaleString()}</span>
        <span>{t(`settings.contentIndex.problem.${problem}`)}</span>
        <button onClick={toggle} aria-expanded={files !== null} className="text-xp-text underline">
          {files ? t('settings.contentIndex.hide') : t('settings.contentIndex.show')}
        </button>
      </div>
      {files && (
        <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto pl-4">
          {files.map((path) => (
            <li key={path} className="truncate" title={path}>
              <code>{path}</code>
            </li>
          ))}
          {count > files.length && (
            <li>{t('settings.contentIndex.moreFiles', { count: count - files.length })}</li>
          )}
        </ul>
      )}
    </li>
  );
};

const Progress = ({ status }: { status: ContentIndexStatus }) => {
  const { t } = useTranslation();
  const finished = status.total - status.pending;
  const percent = status.total > 0 ? Math.floor((finished / status.total) * 100) : 0;
  return (
    <div className="space-y-1.5 text-xs text-xp-text-muted">
      <div className="flex justify-between gap-2">
        <span className="text-xp-text">{t(`settings.contentIndex.state.${status.state}`)}</span>
        <span>
          {t('settings.contentIndex.summary', {
            done: status.done.toLocaleString(),
            total: status.total.toLocaleString(),
            size: formatFileSize(status.indexBytes),
          })}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={t('settings.contentIndex.title')}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 overflow-hidden rounded-full bg-xp-border"
      >
        <div className="h-full bg-xp-fill" style={{ width: `${percent}%` }} />
      </div>
      {status.current && <code className="block truncate">{status.current}</code>}
      {status.pending > 0 && <p>{t('settings.contentIndex.pending', { count: status.pending })}</p>}
      {status.offline > 0 && <p>{t('settings.contentIndex.offline', { count: status.offline })}</p>}
      {status.cloudOnly > 0 && (
        <p>{t('settings.contentIndex.cloudOnly', { count: status.cloudOnly })}</p>
      )}
      {status.lastError && <p className="text-xp-red">{status.lastError}</p>}
    </div>
  );
};

/** Search inside documents: what to read, how far it is, what cannot be read. */
const ContentIndexSettings = () => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<ContentIndexStatus | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await TauriAPI.getContentIndexStatus());
    } catch (err) {
      console.error('Failed to load the content index status:', err);
    }
  }, []);

  useEffect(() => {
    TauriAPI.getContentIndexSettings()
      .then(setSettings)
      .catch((err) => console.error('Failed to load the content index settings:', err));
    refresh();
  }, [refresh]);

  const busy = isBusy(status);
  useEffect(() => {
    const id = setInterval(refresh, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
    return () => clearInterval(id);
  }, [busy, refresh]);

  const run = async (action: () => Promise<void>): Promise<boolean> => {
    try {
      await action();
      return true;
    } catch (err) {
      toast({
        title: t('settings.contentIndex.actionError'),
        description: String(err),
        variant: 'destructive',
      });
      return false;
    } finally {
      await refresh();
    }
  };

  /** Changes apply at once */
  const change = async (patch: Partial<Settings>) => {
    if (!settings) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    if (!(await run(() => TauriAPI.setContentIndexSettings(next)))) setSettings(settings);
  };

  const clear = async () => {
    const confirmed = await showConfirmationToast({
      title: t('settings.contentIndex.clearTitle'),
      description: t('settings.contentIndex.clearDesc'),
      confirmText: t('settings.contentIndex.clear'),
    });
    if (!confirmed) return;
    if (await run(() => TauriAPI.clearContentIndex())) {
      setSettings((prev) => (prev ? { ...prev, enabled: false } : prev));
    }
  };

  if (!settings) return null;

  const sizes = (known: number[], current: number) =>
    [...new Set([...known, current])]
      .sort((a, b) => a - b)
      .map((mb) => ({ value: String(mb), label: formatFileSize(mb * 1024 * 1024) }));
  const paused = status?.state === 'paused';

  return (
    <div className="mb-8 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-xp-text">{t('settings.contentIndex.title')}</h2>
          <p className="text-sm text-xp-text-muted">{t('settings.contentIndex.subtitle')}</p>
        </div>
        <Toggle
          id="contentIndexEnabled"
          label={t('settings.contentIndex.title')}
          checked={settings.enabled}
          onChange={(enabled) => change({ enabled })}
        />
      </div>

      {settings.enabled && (
        <>
          <div className="rounded-lg border border-xp-border bg-xp-surface p-4">
            {status && <Progress status={status} />}
            {status && status.problems.length > 0 && (
              <div className="mt-3 border-t border-xp-border pt-2">
                <h3 className="text-xs font-medium text-xp-text">
                  {t('settings.contentIndex.problems')}
                </h3>
                <ul>
                  {status.problems.map((p) => (
                    <ProblemRow key={p.problem} {...p} />
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-3 flex justify-end gap-2">
              {(busy || paused) && (
                <button
                  className={BUTTON}
                  onClick={() => run(() => TauriAPI.pauseContentIndex(!paused))}
                >
                  {paused ? t('settings.contentIndex.resume') : t('settings.contentIndex.pause')}
                </button>
              )}
              <button className={BUTTON} onClick={clear}>
                {t('settings.contentIndex.clear')}
              </button>
            </div>
          </div>

          <fieldset className="rounded-lg border border-xp-border bg-xp-surface p-4">
            <legend className="sr-only">{t('settings.contentIndex.kinds')}</legend>
            <h3 className="mb-2 font-medium text-xp-text">{t('settings.contentIndex.kinds')}</h3>
            {KINDS.map((kind) => (
              <label key={kind} className="flex items-center gap-2 py-1 text-sm text-xp-text">
                <input
                  type="checkbox"
                  checked={settings[kind]}
                  onChange={(e) => change({ [kind]: e.target.checked })}
                />
                {t(`settings.contentIndex.kind.${kind}`)}
              </label>
            ))}
            <div className="mt-3 space-y-2 border-t border-xp-border pt-3 text-sm text-xp-text">
              <div className="flex items-center justify-between gap-4 [&>button]:w-36 [&>button]:shrink-0">
                {t('settings.contentIndex.maxFile')}
                <SelectField
                  label={t('settings.contentIndex.maxFile')}
                  value={String(settings.maxFileMb)}
                  options={sizes(FILE_SIZES_MB, settings.maxFileMb)}
                  onChange={(mb) => change({ maxFileMb: Number(mb) })}
                />
              </div>
              <div className="flex items-center justify-between gap-4 [&>button]:w-36 [&>button]:shrink-0">
                {t('settings.contentIndex.maxIndex')}
                <SelectField
                  label={t('settings.contentIndex.maxIndex')}
                  value={String(settings.maxIndexMb)}
                  options={sizes(INDEX_SIZES_MB, settings.maxIndexMb)}
                  onChange={(mb) => change({ maxIndexMb: Number(mb) })}
                />
              </div>
            </div>
          </fieldset>
        </>
      )}
    </div>
  );
};

export default ContentIndexSettings;
