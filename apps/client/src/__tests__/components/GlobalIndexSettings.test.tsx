import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  getGlobalIndexSettings: vi.fn(),
  getGlobalIndexStatus: vi.fn(),
  setGlobalIndexSettings: vi.fn(),
  startGlobalScan: vi.fn(),
  cancelGlobalScan: vi.fn(),
  pauseGlobalScan: vi.fn(),
  resumeGlobalScan: vi.fn(),
}));
const mockToast = vi.hoisted(() => vi.fn());

vi.mock('@/lib/tauri-api', () => ({ TauriAPI: api }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mockToast }) }));
vi.mock('@/lib/utils', () => ({ formatFileSize: (n: number) => `${n} B` }));

import GlobalIndexSettings from '@/components/GlobalIndexSettings';

const settings = {
  enabled: true,
  roots: ['~'],
  excludes: ['~/Library', 'node_modules'],
  includeHidden: false,
  packageExtensions: ['app'],
  stayOnVolume: true,
};

const status = (over: Record<string, unknown> = {}) => ({
  enabled: true,
  loaded: true,
  scanning: false,
  paused: false,
  currentPath: '',
  dirsScanned: 0,
  entriesFound: 0,
  issuesFound: 0,
  totalEntries: 1200,
  estimatedMemoryBytes: 4096,
  roots: [
    {
      path: '/Users/u',
      state: 'ready',
      entries: 1200,
      scannedAt: 1_700_000_000,
      scanDurationMs: 1500,
      updatedAt: 0,
      watching: true,
      issueCount: 1,
      issues: [{ path: '/Users/u/Desktop', kind: 'permission_denied', message: 'EPERM' }],
      excludedCount: 3,
    },
  ],
  coveredRoots: [],
  lastError: null,
  indexFile: '/tmp/idx.bin',
  watching: true,
  changesApplied: 0,
  lastChangeAt: 0,
  lastReconcileAt: 0,
  unsavedChanges: false,
  ...over,
});

describe('GlobalIndexSettings', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
    api.getGlobalIndexSettings.mockResolvedValue(settings);
    api.getGlobalIndexStatus.mockResolvedValue(status());
    api.setGlobalIndexSettings.mockResolvedValue(undefined);
    api.startGlobalScan.mockResolvedValue(undefined);
  });

  it('shows coverage per root, including macOS permission hint', async () => {
    render(<GlobalIndexSettings />);
    expect(await screen.findByText('/Users/u')).toBeTruthy();
    expect(screen.getByText('deniedHint')).toBeTruthy();
    expect(screen.getByText('ready')).toBeTruthy();
  });

  it('shows live watcher status per root and unsaved changes', async () => {
    api.getGlobalIndexStatus.mockResolvedValue(
      status({
        unsavedChanges: true,
        roots: [{ ...status().roots[0], watching: false }],
      }),
    );
    render(<GlobalIndexSettings />);
    expect(await screen.findByText('notWatching')).toBeTruthy();
    expect(screen.queryByText('watching')).toBeNull();
    expect(screen.getByText('unsavedChanges')).toBeTruthy();
  });

  it('starts a scan', async () => {
    render(<GlobalIndexSettings />);
    fireEvent.click(await screen.findByText('scanNow'));
    await waitFor(() => expect(api.startGlobalScan).toHaveBeenCalled());
    expect(api.setGlobalIndexSettings).not.toHaveBeenCalled();
  });

  it('saves edited settings before scanning', async () => {
    render(<GlobalIndexSettings />);
    const input = await screen.findByPlaceholderText('~/Documents');
    fireEvent.change(input, { target: { value: '/Volumes/Backup' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByText('scanNow'));
    await waitFor(() => expect(api.startGlobalScan).toHaveBeenCalled());
    expect(api.setGlobalIndexSettings).toHaveBeenCalledWith(
      expect.objectContaining({ roots: ['~', '/Volumes/Backup'] }),
    );
  });

  it('offers pause and cancel while scanning', async () => {
    api.getGlobalIndexStatus.mockResolvedValue(
      status({ scanning: true, currentPath: '/Users/u/Documents', dirsScanned: 7 }),
    );
    render(<GlobalIndexSettings />);
    fireEvent.click(await screen.findByText('cancel'));
    await waitFor(() => expect(api.cancelGlobalScan).toHaveBeenCalled());
    fireEvent.click(screen.getByText('pause'));
    await waitFor(() => expect(api.pauseGlobalScan).toHaveBeenCalled());
    expect(screen.getByText('/Users/u/Documents')).toBeTruthy();
  });
});
