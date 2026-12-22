import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import App from '@/App';
import { showConfirmationToast } from '@/components/ui/Toast';

vi.mock('@/pages/xplorer', () => ({ default: () => null }));
vi.mock('@/pages/settings', () => ({ default: () => null }));
vi.mock('@/components/UpdateBanner', () => ({ default: () => null }));
vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: { listenToEvent: vi.fn(() => Promise.resolve(() => {})) },
}));

// It used to be part of the file browser, so nothing in Settings was ever shown
it('shows messages whatever page is open', async () => {
  render(<App />);
  let answer: Promise<boolean> = Promise.resolve(false);
  act(() => {
    answer = showConfirmationToast({ title: 'Delete it?', confirmText: 'Yes, delete' });
  });
  fireEvent.click(await screen.findByText('Yes, delete'));
  expect(await answer).toBe(true);
});
