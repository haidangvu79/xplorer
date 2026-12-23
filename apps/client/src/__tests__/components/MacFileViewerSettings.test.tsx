import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MacFileViewerSettings } from '@/components/settings/MacFileViewerSettings';
import { TauriAPI } from '@/lib/tauri-api';

const toast = vi.hoisted(() => vi.fn());
const platform = vi.hoisted(() => ({ isMac: true }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('@/lib/constants', () => platform);
vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: { getShellIntegrationStatus: vi.fn(), setDefaultFolderHandler: vi.fn() },
}));

const api = vi.mocked(TauriAPI);
const isDefault = (value: boolean) => ({
  is_default_handler: value,
  context_menu_installed: false,
});

describe('MacFileViewerSettings', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    platform.isMac = true;
  });

  it('is not there on other systems', () => {
    platform.isMac = false;
    const { container } = render(<MacFileViewerSettings />);
    expect(container.innerHTML).toBe('');
    expect(api.getShellIntegrationStatus).not.toHaveBeenCalled();
  });

  it('shows what macOS made of the change', async () => {
    api.getShellIntegrationStatus.mockResolvedValueOnce(isDefault(false));
    api.getShellIntegrationStatus.mockResolvedValueOnce(isDefault(true));
    render(<MacFileViewerSettings />);
    const toggle = await screen.findByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByText('macFileViewerNote')).toBeNull();

    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
    expect(api.setDefaultFolderHandler).toHaveBeenCalledWith(true);
    expect(screen.getByText('macFileViewerNote')).toBeTruthy();
  });

  it('stays as it was and says so when macOS refuses', async () => {
    api.getShellIntegrationStatus.mockResolvedValue(isDefault(true));
    api.setDefaultFolderHandler.mockRejectedValue('refused');
    render(<MacFileViewerSettings />);
    const toggle = await screen.findByRole('switch');
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'refused' })),
    );
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });
});
