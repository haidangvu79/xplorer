import { expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useFileActions, type FileActionsDeps } from '@/hooks/use-file-actions';
import type { FileEntry } from '@/lib/tauri-api';

const api = vi.hoisted(() => ({
  addRecentFile: vi.fn(() => Promise.resolve()),
  openInVSCode: vi.fn(() => Promise.resolve()),
  executeCommand: vi.fn(),
}));
vi.mock('@/lib/tauri-api', () => ({ TauriAPI: api }));

it('opens a file in VS Code by its path, not through a terminal command', async () => {
  const toast = vi.fn();
  const deps = {
    toast,
    openOpenWithDialog: (_path, choose) => choose?.('vscode'),
  } as Partial<FileActionsDeps> as FileActionsDeps;
  const { result } = renderHook(() => useFileActions(deps));
  const path = '/work/R&D/$price; "draft".ts';

  await act(() => result.current.handleFileDoubleClick({ path, is_dir: false } as FileEntry));
  expect(api.openInVSCode).toHaveBeenCalledWith(path);
  expect(api.executeCommand).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();

  api.openInVSCode.mockRejectedValueOnce(new Error('VS Code is not installed'));
  await act(() => result.current.handleFileDoubleClick({ path, is_dir: false } as FileEntry));
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));
});
