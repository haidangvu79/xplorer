import React, { useState, useEffect, useCallback } from 'react';
import { FolderClosed, File } from 'lucide-react';
import { TauriAPI, BookmarkEntry, FileEntry } from '@/lib/tauri-api';
import { getFolderColorHex } from '@/lib/folder-colors';
import { useWindowEvent } from '@/hooks/use-window-event';

interface BookmarkRowsProps {
  currentPath: string;
  navigateToPath: (path: string) => void;
  handleFileRightClick?: (file: FileEntry, event: React.MouseEvent) => void;
}

export const BookmarkRows = ({
  currentPath,
  navigateToPath,
  handleFileRightClick,
}: BookmarkRowsProps) => {
  const [bookmarks, setBookmarks] = useState<BookmarkEntry[]>([]);

  const loadBookmarks = useCallback(() => {
    TauriAPI.getBookmarks()
      .then((items) => setBookmarks(items))
      .catch((error) => console.error('Failed to load bookmarks:', error));
  }, []);

  useEffect(() => {
    loadBookmarks();
  }, [loadBookmarks]);

  useWindowEvent('bookmarks-changed', loadBookmarks);

  // Re-render when folder colors change
  const [_folderColorVersion, setFolderColorVersion] = useState(0);
  useWindowEvent('folder-colors-changed', () => setFolderColorVersion((v) => v + 1));

  const handleRemoveBookmark = async (path: string, event: React.MouseEvent) => {
    event.stopPropagation();
    try {
      await TauriAPI.removeBookmark(path);
      setBookmarks((prev) => prev.filter((b) => b.path !== path));
    } catch (error) {
      console.error('Failed to remove bookmark:', error);
    }
  };

  if (bookmarks.length === 0) return null;

  return (
    <>
      {bookmarks.map((bookmark) => {
        const bookmarkColor = bookmark.is_dir ? getFolderColorHex(bookmark.path) : null;
        const isActive = currentPath === bookmark.path;
        return (
          <div
            key={bookmark.path}
            className={`group flex w-full cursor-pointer items-center rounded-md px-2 py-1.5 text-sm transition-colors ${
              isActive ? 'bg-xp-selected text-xp-text' : 'text-xp-text hover:bg-xp-surface-light'
            }`}
            onClick={() => navigateToPath(bookmark.path)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (handleFileRightClick) {
                const syntheticFile: FileEntry = {
                  name: bookmark.name,
                  path: bookmark.path,
                  size: 0,
                  modified: 0,
                  is_dir: bookmark.is_dir,
                  file_type: bookmark.is_dir ? 'folder' : bookmark.name.split('.').pop() || '',
                  is_readonly: false,
                };
                handleFileRightClick(syntheticFile, e);
              }
            }}
            title={bookmark.path}
          >
            {bookmarkColor && (
              <span
                style={{
                  display: 'inline-block',
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  backgroundColor: bookmarkColor,
                  flexShrink: 0,
                  marginRight: 4,
                }}
                aria-hidden="true"
              />
            )}
            {bookmark.is_dir ? (
              <FolderClosed
                size={16}
                className="mr-2.5 flex-shrink-0"
                style={{ color: bookmarkColor ?? 'var(--xp-icon, var(--xp-text-secondary))' }}
                aria-hidden="true"
              />
            ) : (
              <File
                size={16}
                className="mr-2.5 flex-shrink-0"
                style={{ color: 'var(--xp-icon, var(--xp-text-secondary))' }}
                aria-hidden="true"
              />
            )}
            <span className="flex-1 truncate">{bookmark.name}</span>
            <button
              onClick={(e) => handleRemoveBookmark(bookmark.path, e)}
              className="ml-2 flex-shrink-0 text-xp-text-muted opacity-0 transition-opacity hover:text-xp-red group-hover:opacity-100"
              title="Remove bookmark"
              aria-label={`Remove bookmark for ${bookmark.name}`}
            >
              <span aria-hidden="true">×</span>
            </button>
          </div>
        );
      })}
    </>
  );
};

export default BookmarkRows;
