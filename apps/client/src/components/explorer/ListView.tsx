import React from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { FileEntry } from '@/lib/tauri-api';
import type { DateField, FileGroup, SortField } from '@/lib/utils';

export const LIST_HEADER_HEIGHT = 30;
const ROW_HEIGHT = 28;
const GROUP_ROW_HEIGHT = 40;

export type ListRow =
  | { type: 'group'; name: string }
  /** `striped`: every other row of a group, to follow a line across the columns */
  | { type: 'file'; file: FileEntry; striped: boolean };

export const toListRows = (files: FileEntry[], groups?: FileGroup[] | null): ListRow[] => {
  const toRow = (file: FileEntry, index: number): ListRow => ({
    type: 'file',
    file,
    striped: index % 2 === 1,
  });
  if (!groups || groups.length === 0) return files.map(toRow);
  return groups.flatMap((g): ListRow[] => [
    { type: 'group', name: g.group },
    ...g.files.map(toRow),
  ]);
};

export const getListRowHeight = (row: ListRow | undefined): number =>
  row?.type === 'group' ? GROUP_ROW_HEIGHT : ROW_HEIGHT;

export const getListRowKey = (row: ListRow): string =>
  row.type === 'group' ? `group:${row.name}` : row.file.path;

export interface ListSort {
  sortBy: SortField;
  sortOrder: 'asc' | 'desc';
  /** Sort by this column, or turn the order around if it already is */
  onSort: (field: SortField) => void;
}

interface ListHeaderProps {
  dateField: DateField;
  sort?: ListSort;
}

/** Names of the columns; a click sorts by one. Stays in view while scrolling. */
export const ListHeader = ({ dateField, sort }: ListHeaderProps) => {
  const { t } = useTranslation();
  const columns: { field: SortField; label: string; className?: string }[] = [
    { field: 'name', label: t('explorer.details.nameCol') },
    { field: 'size', label: t('explorer.details.sizeCol'), className: 'justify-end' },
    { field: 'type', label: t('explorer.details.typeCol'), className: 'file-list-kind' },
    {
      field: dateField === 'added' ? 'dateAdded' : 'dateModified',
      label: t(`explorer.details.${dateField}Col`),
      className: 'file-list-date',
    },
  ];
  return (
    <div
      className="file-list-row sticky top-0 z-20 border-x border-b border-x-transparent border-b-xp-border bg-xp-bg px-2 backdrop-blur-xl"
      style={{ height: LIST_HEADER_HEIGHT }}
    >
      {columns.map(({ field, label, className = '' }) => {
        const active = sort?.sortBy === field;
        const Arrow = sort?.sortOrder === 'desc' ? ChevronDown : ChevronUp;
        return (
          <button
            key={field}
            type="button"
            aria-pressed={active}
            onClick={() => sort?.onSort(field)}
            className={`flex min-w-0 items-center gap-1 text-xs transition-colors hover:text-xp-text ${
              active ? 'font-semibold text-xp-text' : 'text-xp-text-muted'
            } ${className}`}
          >
            <span className="truncate">{label}</span>
            {active && <Arrow size={12} className="shrink-0" />}
          </button>
        );
      })}
    </div>
  );
};

interface ListRowViewProps {
  row: ListRow;
  renderFile: (file: FileEntry) => React.ReactNode;
}

export const ListRowView = ({ row, renderFile }: ListRowViewProps) => {
  if (row.type === 'group') {
    return (
      <div
        role="presentation"
        className="flex items-end px-2 pb-1.5 text-xs font-semibold text-xp-text-muted"
        style={{ height: GROUP_ROW_HEIGHT }}
      >
        {row.name}
      </div>
    );
  }
  return (
    <div
      role="presentation"
      className={row.striped ? 'file-list-stripe' : undefined}
      style={{ height: ROW_HEIGHT }}
    >
      {renderFile(row.file)}
    </div>
  );
};
