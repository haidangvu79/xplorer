import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  GlobalIndexStatus,
  GlobalOfflineReason,
  GlobalRootStatus,
  GlobalUnindexedVolume,
} from '@/lib/tauri-api';
import { formatFileSize } from '@/lib/utils';

const STATE_COLORS: Record<GlobalRootStatus['state'], string> = {
  ready: 'bg-xp-green',
  partial: 'bg-xp-yellow',
  offline: 'bg-xp-text-muted',
  denied: 'bg-xp-red',
  pending: 'bg-xp-text-muted',
};

/** Offline roots that a scan cannot bring back */
const NOT_SCANNABLE: ReadonlyArray<GlobalOfflineReason | null> = ['missing', 'other_volume'];

const SMALL_BUTTON =
  'shrink-0 rounded-md border border-xp-border bg-xp-bg px-2 py-1 text-xs text-xp-text transition-colors hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:opacity-50';

const formatTime = (unixSecs: number): string =>
  unixSecs > 0 ? new Date(unixSecs * 1000).toLocaleString() : '—';

interface RootRowProps {
  root: GlobalRootStatus;
  canScan: boolean;
  onScan: (path: string) => void;
}

/** What the user should know about a root that is not fully up to date. */
const RootHints = ({ root }: { root: GlobalRootStatus }) => {
  const { t } = useTranslation();
  const hints: string[] = [];
  if (root.state === 'offline') {
    if (root.offlineReason) hints.push(t(`settings.globalIndex.reason.${root.offlineReason}`));
  } else {
    if (root.state === 'denied' || root.issues.some((i) => i.kind === 'permission_denied')) {
      hints.push(t('settings.globalIndex.deniedHint'));
    }
    if (root.network) hints.push(t('settings.globalIndex.networkHint'));
    if (root.watchError) {
      hints.push(t('settings.globalIndex.watchErrorHint', { error: root.watchError }));
    }
  }
  return hints.map((hint) => (
    <p key={hint} className="mt-1 pl-4 text-xs text-xp-yellow">
      {hint}
    </p>
  ));
};

const RootRow = ({ root, canScan, onScan }: RootRowProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const updated =
    root.updatedAt > 0
      ? t('settings.globalIndex.rootUpdated', { time: formatTime(root.updatedAt) })
      : undefined;
  return (
    <li className="border-b border-xp-border py-2 last:border-b-0">
      <div className="flex items-center justify-between gap-2 text-sm">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${STATE_COLORS[root.state]}`} />
          <code className="truncate text-xp-text">{root.path}</code>
        </div>
        <span className="flex shrink-0 items-center gap-2 text-xs text-xp-text-muted">
          <span className={root.watching ? 'text-xp-green' : 'text-xp-text-muted'} title={updated}>
            {root.watching
              ? t('settings.globalIndex.watching')
              : t('settings.globalIndex.notWatching')}
          </span>
          {t(`settings.globalIndex.state.${root.state}`)}
          <button
            onClick={() => onScan(root.path)}
            disabled={!canScan || NOT_SCANNABLE.includes(root.offlineReason)}
            aria-label={t('settings.globalIndex.scanRootLabel', { path: root.path })}
            className={SMALL_BUTTON}
          >
            {t('settings.globalIndex.scanRoot')}
          </button>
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
        {updated && <> · {updated}</>}
        {root.issueCount > 0 && (
          <button onClick={() => setOpen(!open)} className="ml-2 text-xp-text underline">
            {open ? t('settings.globalIndex.hideIssues') : t('settings.globalIndex.showIssues')}
          </button>
        )}
      </div>
      <RootHints root={root} />
      {open && (
        <ul className="mt-1 space-y-0.5 pl-4">
          {root.issues.map((i) => (
            <li key={`${i.path}-${i.kind}`} className="text-xs text-xp-text-muted">
              <code>{i.path}</code> —{' '}
              <span title={i.message}>{t(`settings.globalIndex.issue.${i.kind}`)}</span>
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

interface VolumeRowProps {
  volume: GlobalUnindexedVolume;
  canAdd: boolean;
  onAdd: (path: string) => void;
}

const VolumeRow = ({ volume, canAdd, onAdd }: VolumeRowProps) => {
  const { t } = useTranslation();
  const notes = [
    t('settings.globalIndex.volumeSpace', {
      used: formatFileSize(volume.usedBytes),
      total: formatFileSize(volume.totalBytes),
    }),
    volume.partlyIndexed && t('settings.globalIndex.volumePartly'),
    volume.network && t('settings.globalIndex.volumeNetwork'),
  ].filter(Boolean);
  return (
    <li className="flex items-center justify-between gap-2 border-b border-xp-border py-2 last:border-b-0">
      <div className="min-w-0">
        <code className="block truncate text-sm text-xp-text">{volume.path}</code>
        <span className="text-xs text-xp-text-muted">{notes.join(' · ')}</span>
      </div>
      <button
        onClick={() => onAdd(volume.path)}
        disabled={!canAdd}
        aria-label={t('settings.globalIndex.addVolumeLabel', { path: volume.path })}
        className={SMALL_BUTTON}
      >
        {t('settings.globalIndex.addVolume')}
      </button>
    </li>
  );
};

interface IndexCoverageProps {
  status: GlobalIndexStatus;
  /** False while a scan runs or the index is off */
  canScan: boolean;
  onScanRoot: (path: string) => void;
  onAddVolume: (path: string) => void;
}

/** What is indexed, what is not, and why. */
const IndexCoverage = ({ status, canScan, onScanRoot, onAddVolume }: IndexCoverageProps) => {
  const { t } = useTranslation();
  return (
    <>
      {status.roots.length > 0 && (
        <div className="rounded-lg border border-xp-border bg-xp-surface p-4">
          <h3 className="mb-2 font-medium text-xp-text">{t('settings.globalIndex.coverage')}</h3>
          <ul>
            {status.roots.map((r) => (
              <RootRow key={r.path} root={r} canScan={canScan} onScan={onScanRoot} />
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

      {status.unindexedVolumes.length > 0 && (
        <div className="rounded-lg border border-xp-border bg-xp-surface p-4">
          <h3 className="font-medium text-xp-text">{t('settings.globalIndex.volumes')}</h3>
          <p className="mb-1 text-sm text-xp-text-muted">{t('settings.globalIndex.volumesDesc')}</p>
          <ul>
            {status.unindexedVolumes.map((v) => (
              <VolumeRow key={v.path} volume={v} canAdd={canScan} onAdd={onAddVolume} />
            ))}
          </ul>
        </div>
      )}
    </>
  );
};

export default IndexCoverage;
