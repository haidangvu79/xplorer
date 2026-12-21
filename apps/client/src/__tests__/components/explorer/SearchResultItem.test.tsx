import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { highlightMatch, ResultRow } from '@/components/explorer/search-results/SearchResultItem';
import type { LiveSearchResult } from '@/hooks/use-live-search';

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
});
