import { useTranslation } from 'react-i18next';
import type { FileEntry, FolderSizeInfo } from '@/lib/tauri-api';
import { formatListDate, getFileDate, getFileKind, type DateField } from '@/lib/utils';

interface ListCellsProps {
  file: FileEntry;
  dateField: DateField;
  formatFileSize: (bytes: number) => string;
  formatFolderSize: (folderSizeInfo: FolderSizeInfo | null, isCalculating?: boolean) => string;
  getFolderSize: (path: string) => FolderSizeInfo | null;
  isCalculatingSize: (path: string) => boolean;
  onCalculateFolderSize?: (path: string) => void;
}

/** What a list says about a file, right of its name. */
export const ListCells = ({
  file,
  dateField,
  formatFileSize,
  formatFolderSize,
  getFolderSize,
  isCalculatingSize,
  onCalculateFolderSize,
}: ListCellsProps) => {
  const { t } = useTranslation();
  const kind = getFileKind(file);

  const renderSize = () => {
    if (!file.is_dir) return formatFileSize(file.size);
    const known = getFolderSize(file.path);
    const calculating = isCalculatingSize(file.path);
    if (calculating) return formatFolderSize(known, true);
    if (known) {
      return <span title={formatFolderSize(known)}>{formatFileSize(known.total_size)}</span>;
    }
    return (
      <button
        type="button"
        tabIndex={-1}
        className="hover:text-xp-text"
        title={t('explorer.details.calculateTitle')}
        aria-label={t('explorer.details.calculateTitle')}
        onClick={(e) => {
          e.stopPropagation();
          onCalculateFolderSize?.(file.path);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        --
      </button>
    );
  };

  return (
    <>
      <span className="truncate text-right text-xs tabular-nums text-xp-text-muted">
        {renderSize()}
      </span>
      <span
        className="file-list-kind truncate text-xs text-xp-text-muted first-letter:uppercase"
        title={kind}
      >
        {kind}
      </span>
      <span className="file-list-date truncate text-xs tabular-nums text-xp-text-muted">
        {formatListDate(getFileDate(file, dateField))}
      </span>
    </>
  );
};
