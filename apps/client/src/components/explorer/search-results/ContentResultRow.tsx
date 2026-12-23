import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TauriAPI, type ContentExcerpt, type ContentResult } from '@/lib/tauri-api';
import type { LiveSearchResult } from '@/hooks/use-live-search';
import { getFileIcon } from '@/lib/utils';
import { highlightMatch } from './SearchResultItem';

/** One line with the name and two with the passage */
export const CONTENT_ROW_HEIGHT = 66;

const Excerpt = ({ excerpt }: { excerpt: ContentExcerpt }) => {
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (const [start, end] of excerpt.marks) {
    nodes.push(excerpt.text.slice(cursor, start));
    nodes.push(
      <mark key={start} className="bg-transparent font-bold text-xp-text underline">
        {excerpt.text.slice(start, end)}
      </mark>,
    );
    cursor = end;
  }
  nodes.push(excerpt.text.slice(cursor));
  return <>{nodes}</>;
};

interface ContentResultRowProps {
  item: LiveSearchResult;
  result: ContentResult;
  query: string;
  id?: string;
  isActive: boolean;
  onActivate: () => void;
  /** Both tell the user themselves when the disk is not connected */
  onNavigate: (item: LiveSearchResult) => void;
  onOpen: (item: LiveSearchResult) => void;
}

/** A file whose text matches, with the matching passage. */
export const ContentResultRow = ({
  item,
  result,
  query,
  id,
  isActive,
  onActivate,
  onNavigate,
  onOpen,
}: ContentResultRowProps) => {
  const { t } = useTranslation();
  // Passages that took too long come later, for the rows on screen only
  const [late, setLate] = useState<ContentExcerpt | null>(null);
  const missing = result.excerpt === null && !result.offline;
  useEffect(() => {
    setLate(null);
    if (!missing) return undefined;
    let outdated = false;
    TauriAPI.contentExcerpt(result.path, query)
      .then((excerpt) => {
        if (!outdated) setLate(excerpt);
      })
      .catch((err) => console.warn('Failed to load the passage:', err));
    return () => {
      outdated = true;
    };
  }, [missing, result.path, query]);

  const excerpt = result.excerpt ?? late;
  const folder = item.parentDir.split(/[/\\]/).pop();
  return (
    <div
      id={id}
      role="option"
      aria-selected={isActive}
      title={result.path}
      className={`h-full cursor-pointer overflow-hidden rounded px-2 py-1 text-xp-text ${
        isActive ? 'bg-xp-selected' : 'hover:bg-xp-surface-light'
      } ${result.offline ? 'opacity-55' : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onActivate();
        onNavigate(item);
      }}
      onDoubleClick={() => onOpen(item)}
    >
      <div
        className="flex items-center gap-1.5"
        style={{ fontSize: '0.875rem', lineHeight: '22px' }}
      >
        <span className="flex shrink-0 items-center text-base">{getFileIcon(item.file)}</span>
        <span className="min-w-0 truncate">{highlightMatch(result.name, query)}</span>
        <span
          className="ml-auto min-w-0 max-w-[40%] shrink-0 truncate pl-2 text-xp-text-muted"
          style={{ fontSize: '0.75rem' }}
        >
          {result.offline ? t('search.results.offline') : folder}
        </span>
      </div>
      <div
        className="line-clamp-2 break-words text-xp-text-muted"
        style={{ fontSize: '0.75rem', lineHeight: '17px' }}
      >
        {excerpt ? <Excerpt excerpt={excerpt} /> : result.path}
      </div>
    </div>
  );
};

export const ContentHeader = ({ count, more }: { count: number; more: boolean }) => {
  const { t } = useTranslation();
  return (
    <div
      className="flex h-full items-end justify-between border-t border-xp-border px-2 pb-1 text-xp-text-muted"
      style={{ fontSize: '0.8125rem' }}
    >
      <span>{t('search.content.title')}</span>
      <span>{`${count}${more ? '+' : ''}`}</span>
    </div>
  );
};
