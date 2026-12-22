import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SearchResultsPanel from '@/components/explorer/SearchResultsPanel';
import { TauriAPI, type ContentResult, type GlobalResult } from '@/lib/tauri-api';

// Every row is on screen
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 30,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ index, start: index * 30, size: 30 })),
    scrollToIndex: vi.fn(),
  }),
}));
vi.mock('@/lib/utils', () => ({
  formatFileSize: (n: number) => `${n} B`,
  getFileIcon: () => 'icon',
}));

const document = (name: string, over: Partial<ContentResult> = {}): ContentResult => ({
  path: `/docs/sub/${name}`,
  name,
  extension: 'pdf',
  size: 1,
  modified: 1,
  offline: false,
  matched: 'phrase',
  excerpt: { text: 'the lease contract ends', marks: [[4, 9]], exact: true },
  ...over,
});

const byName = (name: string): GlobalResult => ({
  path: `/docs/${name}`,
  name,
  extension: 'txt',
  isDir: false,
  isSymlink: false,
  size: 1,
  modified: 1,
  cloudOnly: false,
  root: '/docs',
  offline: false,
  score: 1,
});

describe('results inside documents', () => {
  const props = {
    basePath: '/docs',
    navigateToPath: vi.fn(),
    onFileSelect: vi.fn(),
    onFileOpen: vi.fn(),
  };
  const names = (files: GlobalResult[]) =>
    vi.mocked(TauriAPI.globalSearch).mockResolvedValue({
      results: files,
      totalMatches: files.length,
      elapsedMs: 1,
      entriesSearched: 10,
      scopeIndexed: true,
    });
  const documents = (results: ContentResult[], more = false) =>
    vi
      .mocked(TauriAPI.contentSearch)
      .mockResolvedValue({ results, more, cancelled: false, elapsedMs: 1 });

  const grep = vi.fn(() => Promise.resolve([]));

  beforeEach(() => {
    vi.clearAllMocks();
    (TauriAPI as unknown as Record<string, unknown>).grepSearch = grep;
    vi.mocked(TauriAPI.getContentIndexSettings).mockResolvedValue({ enabled: true } as never);
  });

  const type = async (text: string) => {
    const view = render(<SearchResultsPanel {...props} />);
    await waitFor(() => expect(TauriAPI.getContentIndexSettings).toHaveBeenCalled());
    const input = screen.getByLabelText('Search files and folders');
    fireEvent.change(input, { target: { value: text } });
    return { ...view, input };
  };

  it('come after the files found by name, with the passage', async () => {
    names([byName('lease.txt')]);
    documents([document('scan.pdf')], true);
    const { container } = await type('lease');
    expect(await screen.findByText('scan.pdf')).toBeTruthy();
    const rows = screen.getAllByRole('option').map((row) => row.getAttribute('title'));
    expect(rows).toEqual(['/docs/lease.txt', '/docs/sub/scan.pdf']);
    expect(container.querySelector('mark')?.textContent).toBe('lease');
    expect(screen.getByText('1+')).toBeTruthy();
  });

  it('are reached with the arrow keys and Enter', async () => {
    names([byName('lease.txt')]);
    documents([document('scan.pdf')]);
    const { input } = await type('lease');
    await screen.findByText('scan.pdf');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(props.navigateToPath).toHaveBeenCalledWith('/docs/sub');
    expect(props.onFileSelect).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/docs/sub/scan.pdf' }),
    );
  });

  it('keep the marked file when they arrive late', async () => {
    names([byName('lease.txt')]);
    let arrive: () => void = () => {};
    vi.mocked(TauriAPI.contentSearch).mockImplementation(
      () =>
        new Promise((resolve) => {
          arrive = () =>
            resolve({
              results: [document('scan.pdf')],
              more: false,
              cancelled: false,
              elapsedMs: 1,
            });
        }),
    );
    const { input } = await type('lease');
    await waitFor(() => expect(TauriAPI.contentSearch).toHaveBeenCalled());
    await screen.findByRole('option');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    arrive();
    await screen.findByText('scan.pdf');
    expect(screen.getAllByRole('option')[0].getAttribute('aria-selected')).toBe('true');
  });

  it('are shown alone, without reading the whole folder again', async () => {
    names([]);
    documents([document('scan.pdf')]);
    await type('lease');
    expect(await screen.findByText('scan.pdf')).toBeTruthy();
    expect(screen.queryByText(/No files matching/)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(grep).not.toHaveBeenCalled();
  });

  it('read the folder itself only after everything else found nothing', async () => {
    names([]);
    documents([]);
    await type('lease');
    await waitFor(() => expect(grep).toHaveBeenCalledWith('lease', '/docs', 500), {
      timeout: 2000,
    });
    expect(TauriAPI.contentSearch).toHaveBeenCalledTimes(1);
    expect(grep).toHaveBeenCalledTimes(1);
  });

  it('load a missing passage and never open a file on an absent disk', async () => {
    names([]);
    documents([
      document('slow.pdf', { excerpt: null }),
      document('away.pdf', { excerpt: null, offline: true }),
    ]);
    vi.mocked(TauriAPI.contentExcerpt).mockResolvedValue({
      text: 'late passage',
      marks: [[0, 4]],
      exact: false,
    });
    const { container } = await type('late');
    await waitFor(() => expect(container.querySelector('mark')?.textContent).toBe('late'));
    expect(TauriAPI.contentExcerpt).toHaveBeenCalledTimes(1);
    expect(TauriAPI.contentExcerpt).toHaveBeenCalledWith('/docs/sub/slow.pdf', 'late');
    fireEvent.doubleClick(screen.getByText('away.pdf'));
    expect(props.onFileOpen).not.toHaveBeenCalled();
  });

  it('are announced where nothing was found and they are switched off', async () => {
    vi.mocked(TauriAPI.getContentIndexSettings).mockResolvedValue({ enabled: false } as never);
    names([]);
    await type('lease');
    expect(await screen.findByText('offHint')).toBeTruthy();
    expect(TauriAPI.contentSearch).not.toHaveBeenCalled();
  });
});
