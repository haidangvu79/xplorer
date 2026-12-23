import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { REVEAL_FILE_EVENT, useSelectWhenListed } from '@/hooks/use-select-when-listed';
import type { FileEntry } from '@/lib/tauri-api';

const entry = (path: string): FileEntry => ({
  name: path.split('/').pop() ?? '',
  path,
  is_dir: false,
  size: 0,
  modified: 0,
  file_type: 'txt',
  is_readonly: false,
});

const oldFolder = [entry('/old/a.txt')];
const newFolder = [entry('/new/b.txt'), entry('/new/c.txt')];

describe('useSelectWhenListed', () => {
  const setSelectedFile = vi.fn();
  const setSelectedFiles = vi.fn();
  const revealed = vi.fn();
  const onReveal = (e: Event) => revealed((e as CustomEvent<{ path: string }>).detail.path);

  beforeEach(() => {
    vi.clearAllMocks();
    window.addEventListener(REVEAL_FILE_EVENT, onReveal);
  });
  afterEach(() => window.removeEventListener(REVEAL_FILE_EVENT, onReveal));

  const setup = (files: FileEntry[]) =>
    renderHook(
      (props: { files: FileEntry[] }) =>
        useSelectWhenListed({ ...props, setSelectedFile, setSelectedFiles }),
      { initialProps: { files } },
    );

  it('selects and reveals a file that is already listed', () => {
    const { result } = setup(newFolder);
    act(() => result.current('/new/c.txt'));
    expect(setSelectedFile).toHaveBeenCalledWith(newFolder[1]);
    expect(setSelectedFiles).toHaveBeenCalledWith(new Set(['/new/c.txt']));
    expect(revealed).toHaveBeenCalledWith('/new/c.txt');
  });

  it('waits until the folder of the file is listed', () => {
    const { result, rerender } = setup(oldFolder);
    act(() => result.current('/new/c.txt'));
    rerender({ files: [...oldFolder] }); // the old folder is refreshed once more
    rerender({ files: [] }); // the new folder is loading
    expect(setSelectedFiles).not.toHaveBeenCalled();
    rerender({ files: newFolder });
    expect(setSelectedFiles).toHaveBeenCalledWith(new Set(['/new/c.txt']));
  });

  it('selects several files together', () => {
    const { result, rerender } = setup(oldFolder);
    act(() => result.current(['/new/c.txt', '/new/b.txt']));
    rerender({ files: newFolder });
    expect(setSelectedFiles).toHaveBeenCalledTimes(1);
    expect(setSelectedFiles).toHaveBeenCalledWith(new Set(['/new/b.txt', '/new/c.txt']));
    expect(revealed).toHaveBeenCalledWith('/new/b.txt');
  });

  it('selects only once', () => {
    const { result, rerender } = setup(oldFolder);
    act(() => result.current('/new/c.txt'));
    rerender({ files: newFolder });
    rerender({ files: [...newFolder] });
    expect(setSelectedFiles).toHaveBeenCalledTimes(1);
  });

  it('gives up when the folder does not have the file', () => {
    const { result, rerender } = setup(oldFolder);
    act(() => result.current('/new/gone.txt'));
    rerender({ files: newFolder });
    rerender({ files: [...newFolder, entry('/new/gone.txt')] });
    expect(setSelectedFiles).not.toHaveBeenCalled();
  });
});
