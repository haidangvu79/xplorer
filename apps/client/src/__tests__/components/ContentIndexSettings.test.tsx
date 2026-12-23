import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ContentIndexSettings from '@/components/settings/ContentIndexSettings';
import { showConfirmationToast } from '@/components/ui/Toast';
import {
  TauriAPI,
  type ContentIndexSettings as Settings,
  type ContentIndexStatus,
} from '@/lib/tauri-api';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }), toast }));
vi.mock('@/components/ui/Toast', () => ({ showConfirmationToast: vi.fn() }));
vi.mock('@/lib/utils', () => ({
  formatFileSize: (n: number) => `${n / 1024 / 1024} MB`,
  cn: (...parts: string[]) => parts.join(' '),
}));

const settings: Settings = {
  enabled: true,
  documents: true,
  text: true,
  code: false,
  data: false,
  maxTextKb: 1024,
  maxFileMb: 100,
  maxIndexMb: 2048,
};
const status: ContentIndexStatus = {
  state: 'working',
  total: 200,
  done: 90,
  pending: 100,
  problems: [
    { problem: 'no_text', count: 9 },
    { problem: 'locked', count: 1 },
  ],
  cloudOnly: 0,
  offline: 0,
  current: '/docs/now.pdf',
  indexBytes: 1024 * 1024,
  lastError: null,
};

describe('ContentIndexSettings', () => {
  const api = vi.mocked(TauriAPI);
  const has = (s: Partial<Settings>, st: Partial<ContentIndexStatus> = {}) => {
    api.getContentIndexSettings.mockResolvedValue({ ...settings, ...s });
    api.getContentIndexStatus.mockResolvedValue({ ...status, ...st });
  };
  const open = async () => {
    render(<ContentIndexSettings />);
    const toggle = await screen.findByRole('switch', { name: 'title' });
    await act(async () => {});
    return toggle;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    api.setContentIndexSettings.mockResolvedValue(undefined);
    has({});
  });

  it('shows nothing but the switch while it is off', async () => {
    has({ enabled: false }, { state: 'off' });
    const toggle = await open();
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('progressbar')).toBeNull();

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(api.setContentIndexSettings).toHaveBeenCalledWith({ ...settings, enabled: true }),
    );
    expect(screen.getByRole('progressbar')).toBeTruthy();
  });

  it('shows how far it is and why files have no text', async () => {
    await open();
    // Files that cannot be read are finished too
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
    expect(screen.getByText('working')).toBeTruthy();
    expect(screen.getByText('/docs/now.pdf')).toBeTruthy();

    api.getContentIndexProblems.mockResolvedValue([
      { path: '/docs/secret.pdf', problem: 'locked' },
    ]);
    fireEvent.click(screen.getAllByText('show')[1]);
    expect(await screen.findByText('/docs/secret.pdf')).toBeTruthy();
    expect(api.getContentIndexProblems).toHaveBeenCalledWith('locked', 100);
    fireEvent.click(screen.getByText('hide'));
    expect(screen.queryByText('/docs/secret.pdf')).toBeNull();
  });

  it('applies a change at once and takes it back when that fails', async () => {
    await open();
    const code = screen.getByLabelText('code') as HTMLInputElement;
    fireEvent.click(code);
    await waitFor(() =>
      expect(api.setContentIndexSettings).toHaveBeenCalledWith({ ...settings, code: true }),
    );
    expect(code.checked).toBe(true);

    api.setContentIndexSettings.mockRejectedValueOnce('disk full');
    fireEvent.click(screen.getByLabelText('data'));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect((screen.getByLabelText('data') as HTMLInputElement).checked).toBe(false);
    expect(code.checked).toBe(true);
  });

  it('pauses and resumes', async () => {
    await open();
    has({}, { state: 'paused' });
    fireEvent.click(screen.getByText('pause'));
    expect(api.pauseContentIndex).toHaveBeenCalledWith(true);
    fireEvent.click(await screen.findByText('resume'));
    expect(api.pauseContentIndex).toHaveBeenLastCalledWith(false);
  });

  it('deletes the index only after asking', async () => {
    const toggle = await open();
    vi.mocked(showConfirmationToast).mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText('clear'));
    await act(async () => {});
    expect(api.clearContentIndex).not.toHaveBeenCalled();

    vi.mocked(showConfirmationToast).mockResolvedValueOnce(true);
    fireEvent.click(screen.getByText('clear'));
    await waitFor(() => expect(api.clearContentIndex).toHaveBeenCalled());
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('false'));
  });
});
