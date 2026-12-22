import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { highlightMatch, ResultRow } from '@/components/explorer/search-results/SearchResultItem';
import { toast } from '@/hooks/use-toast';
import type { LiveSearchResult } from '@/hooks/use-live-search';

vi.mock('@/hooks/use-toast', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-toast')>()),
  toast: vi.fn(),
}));

const renderHighlight = (text: string, query: string) => {
  const { container } = render(<div>{highlightMatch(text, query)}</div>);
  const root = container.firstElementChild as HTMLElement;
  const spans = Array.from(root.querySelectorAll('span'));
  const highlighted = spans
    .filter((span) => span.style.fontWeight === '700')
    .map((span) => span.textContent);
  return { root, spans, highlighted };
};

describe('highlightMatch', () => {
  it('returns plain text unchanged when query is empty, whitespace, or does not match', () => {
    expect(highlightMatch('Âu Lạc Grand', '')).toBe('Âu Lạc Grand');
    expect(highlightMatch('Âu Lạc Grand', '   \t\n  ')).toBe('Âu Lạc Grand');
    expect(highlightMatch('Âu Lạc Grand', '\u0301 \u0302')).toBe('Âu Lạc Grand');
    expect(highlightMatch('Âu Lạc Grand', 'xyz')).toBe('Âu Lạc Grand');

    const { root, spans } = renderHighlight('Âu Lạc Grand', 'xyz');
    expect(spans).toHaveLength(0);
    expect(root.textContent).toBe('Âu Lạc Grand');
  });

  it('highlights "au lac" in "Âu Lạc Grand" (NFC) and preserves exact textContent', () => {
    const input = 'Âu Lạc Grand';
    const { root, highlighted } = renderHighlight(input, 'au lac');
    expect(highlighted).toEqual(['Âu', 'Lạc']);
    expect(root.textContent).toBe(input);
  });

  it('highlights "au lac" in "Âu Lạc Grand" (NFD) and preserves exact textContent', () => {
    const input = 'A\u0302u La\u0323c Grand';
    const { root, highlighted } = renderHighlight(input, 'au lac');
    expect(highlighted).toEqual(['A\u0302u', 'La\u0323c']);
    expect(root.textContent).toBe(input);
  });

  it('keeps trailing combining marks attached inside the highlighted span', () => {
    const hopNfd = 'ho\u031B\u0323p';
    const { root, highlighted } = renderHighlight(hopNfd, 'ho');
    expect(highlighted).toEqual(['ho\u031B\u0323']);
    expect(root.textContent).toBe(hopNfd);
  });

  it('highlights đ and Đ matches', () => {
    const hopDong = renderHighlight('Hợp Đồng', 'hop dong');
    expect(hopDong.highlighted).toEqual(['Hợp', 'Đồng']);
    expect(hopDong.root.textContent).toBe('Hợp Đồng');

    const giaDinh = renderHighlight('Ảnh gia đình', 'dinh');
    expect(giaDinh.highlighted).toEqual(['đình']);
    expect(giaDinh.root.textContent).toBe('Ảnh gia đình');
  });

  it('highlights tokens given in reverse order', () => {
    const input = 'Âu Lạc Grand';
    const { root, highlighted } = renderHighlight(input, 'lac au');
    expect(highlighted).toEqual(['Âu', 'Lạc']);
    expect(root.textContent).toBe(input);
  });

  it('merges overlapping and touching tokens into a single highlighted span', () => {
    const overlapping = renderHighlight('foobar', 'foo oob');
    expect(overlapping.highlighted).toEqual(['foob']);
    expect(overlapping.root.textContent).toBe('foobar');

    const touching = renderHighlight('foobar', 'foo bar');
    expect(touching.highlighted).toEqual(['foobar']);
    expect(touching.root.textContent).toBe('foobar');
  });

  it('highlights regex special characters such as "a(b)" literally', () => {
    const input = 'notes a(b) [v1].txt';
    const { root, highlighted } = renderHighlight(input, 'a(b)');
    expect(highlighted).toEqual(['a(b)']);
    expect(root.textContent).toBe(input);
  });

  it('highlights accurately when emoji (surrogate pairs) precede the match', () => {
    const input = '😀 Âu Lạc';
    const { root, highlighted } = renderHighlight(input, 'au lac');
    expect(highlighted).toEqual(['Âu', 'Lạc']);
    expect(root.textContent).toBe(input);
  });

  it('highlights accurately after a multi-code-unit lowercase character', () => {
    const input = 'İabc';
    const { root, highlighted } = renderHighlight(input, 'abc');
    expect(highlighted).toEqual(['abc']);
    expect(root.textContent).toBe(input);
  });
});

describe('ResultRow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const makeItem = (overrides: Partial<LiveSearchResult> = {}): LiveSearchResult => ({
    file: {
      name: 'report.pdf',
      path: '/Volumes/Backup/report.pdf',
      size: 2048,
      is_dir: false,
      modified: 1700000000,
      file_type: 'pdf',
      is_readonly: false,
    },
    relevance: 2,
    parentDir: '/Volumes/Backup',
    relativePath: 'report.pdf',
    ...overrides,
  });

  it('renders folded highlights with exact original filename textContent', () => {
    const name = 'A\u0302u La\u0323c Grand.pdf';
    const item: LiveSearchResult = {
      file: {
        name,
        path: `/Users/test/${name}`,
        size: 2048,
        is_dir: false,
        modified: 1700000000,
        file_type: 'pdf',
        is_readonly: false,
      },
      relevance: 2,
      parentDir: '/Users/test',
      relativePath: name,
    };

    const { container } = render(
      <ResultRow item={item} query="au lac" onNavigate={vi.fn()} onDoubleClick={vi.fn()} />,
    );

    const nameSpan = container.querySelector(
      '[role="option"] > span:nth-of-type(2)',
    ) as HTMLElement;
    expect(nameSpan.textContent).toBe(name);

    const highlighted = Array.from(nameSpan.querySelectorAll('span'))
      .filter((span) => span.style.fontWeight === '700')
      .map((span) => span.textContent);
    expect(highlighted).toEqual(['A\u0302u', 'La\u0323c']);
  });

  it('sets stable id, aria-selected, and active --xp-* styling distinct from hover', () => {
    const item = makeItem();
    const { rerender } = render(
      <ResultRow
        item={item}
        query="report"
        id="opt-1"
        isActive={false}
        onNavigate={vi.fn()}
        onDoubleClick={vi.fn()}
      />,
    );

    const option = screen.getByRole('option');
    expect(option).toHaveAttribute('id', 'opt-1');
    expect(option).toHaveAttribute('aria-selected', 'false');
    expect(option.className).toContain('hover:bg-xp-surface-light');
    expect(option.style.boxShadow).toBe('');

    rerender(
      <ResultRow
        item={item}
        query="report"
        id="opt-1"
        isActive={true}
        onNavigate={vi.fn()}
        onDoubleClick={vi.fn()}
      />,
    );

    expect(option).toHaveAttribute('aria-selected', 'true');
    expect(option.className).not.toContain('hover:bg-xp-surface-light');
    expect(option.style.boxShadow).toContain('var(--xp-blue)');
  });

  it('marks on click, navigates on click, opens on double click, and prevents mousedown focus steal', () => {
    const item = makeItem();
    const onActivate = vi.fn();
    const onNavigate = vi.fn();
    const onDoubleClick = vi.fn();

    render(
      <ResultRow
        item={item}
        query=""
        onActivate={onActivate}
        onNavigate={onNavigate}
        onDoubleClick={onDoubleClick}
      />,
    );

    const option = screen.getByRole('option');
    const mouseDownNotCancelled = fireEvent.mouseDown(option);
    expect(mouseDownNotCancelled).toBe(false);

    fireEvent.click(option);
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith(item.parentDir, item.file);

    fireEvent.doubleClick(option);
    expect(onDoubleClick).toHaveBeenCalledWith(item.file);
    expect(toast).not.toHaveBeenCalled();
  });

  it('dims offline rows, renders the offline badge, and shows a toast instead of navigating/opening', () => {
    const offlineItem = makeItem({ offline: true });
    const onActivate = vi.fn();
    const onNavigate = vi.fn();
    const onDoubleClick = vi.fn();

    render(
      <ResultRow
        item={offlineItem}
        query=""
        onActivate={onActivate}
        onNavigate={onNavigate}
        onDoubleClick={onDoubleClick}
      />,
    );

    const option = screen.getByRole('option');
    expect(Number(option.style.opacity)).toBeLessThan(1);
    expect(screen.getByText('offline')).toBeInTheDocument();

    fireEvent.click(option);
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'offlineToastTitle',
        description: 'offlineToastDescription',
      }),
    );

    vi.mocked(toast).mockClear();
    fireEvent.doubleClick(option);
    expect(onDoubleClick).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'offlineToastTitle',
        description: 'offlineToastDescription',
      }),
    );
  });

  it('does not dim online rows or show an offline badge', () => {
    render(
      <ResultRow
        item={makeItem({ offline: false })}
        query=""
        onNavigate={vi.fn()}
        onDoubleClick={vi.fn()}
      />,
    );

    const option = screen.getByRole('option');
    expect(option.style.opacity).toBe('1');
    expect(screen.queryByText('offline')).not.toBeInTheDocument();
  });
});
