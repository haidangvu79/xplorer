import React, { useState, useEffect, useCallback } from 'react';
import {
  HardDrive,
  User,
  ChevronDown,
  ChevronRight,
  GripHorizontal,
  ArrowUpFromLine,
} from 'lucide-react';
import { TauriAPI } from '@/lib/tauri-api';
import { isWindows, ROOT_PATH } from '@/lib/constants';
import { useToast } from '@/hooks/use-toast';
import { useTranslation } from 'react-i18next';

interface Drive {
  letter: string;
  label: string;
  path: string;
  total_space: number;
  free_space: number;
}

interface SidebarDrivesProps {
  navigateToPath: (path: string) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  sectionHeight: number | undefined;
  onResizeStart: (sectionId: string, e: React.MouseEvent) => void;
}

const SidebarDrives = ({
  navigateToPath,
  collapsed,
  onToggleCollapsed,
  sectionHeight,
  onResizeStart,
}: SidebarDrivesProps) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [drives, setDrives] = useState<Drive[]>([]);
  const [homePath, setHomePath] = useState<string | null>(null);

  useEffect(() => {
    TauriAPI.listDrives()
      .then((list) => setDrives(list))
      .catch((error) => {
        console.error('Failed to load drives:', error);
        setDrives([
          {
            letter: isWindows ? 'C' : '',
            label: isWindows ? 'Local Disk' : 'Macintosh HD',
            path: ROOT_PATH,
            total_space: 0,
            free_space: 0,
          },
        ]);
      });

    if (!isWindows) {
      TauriAPI.getUserDirectories()
        .then((dirs) => setHomePath(dirs.home))
        .catch((error) => console.error('Failed to load user directories:', error));
    }
  }, []);

  const handleEjectVolume = useCallback(
    async (path: string, e: React.MouseEvent) => {
      e.stopPropagation();
      try {
        await TauriAPI.ejectVolume(path);
        toast({ title: t('drives.ejectSuccess') });
        const driveList = await TauriAPI.listDrives();
        setDrives(driveList);
      } catch (error) {
        toast({
          title: t('drives.ejectFailed'),
          description: String(error),
          variant: 'destructive',
        });
        console.error('Eject volume failed:', error);
      }
    },
    [t, toast],
  );

  return (
    <div
      className="border-b border-xp-border"
      role="region"
      aria-label={isWindows ? 'Drives' : 'Volumes'}
      data-sidebar-section="drives"
    >
      <button
        className="flex w-full items-center px-3 py-1.5 text-xs text-xp-text-muted transition-colors hover:bg-xp-surface-light/50"
        onClick={onToggleCollapsed}
        aria-expanded={!collapsed}
      >
        {collapsed ? (
          <ChevronRight className="mr-1 h-3 w-3 flex-shrink-0" />
        ) : (
          <ChevronDown className="mr-1 h-3 w-3 flex-shrink-0" />
        )}
        {t(isWindows ? 'sidebar.drives' : 'sidebar.volumes')}
      </button>
      {!collapsed && (
        <div
          className="space-y-1 overflow-y-auto px-3 pb-2"
          style={sectionHeight ? { maxHeight: sectionHeight } : undefined}
        >
          {drives.map((drive) => {
            const totalGB =
              drive.total_space > 0 ? Math.round(drive.total_space / (1024 * 1024 * 1024)) : 0;
            const freeGB =
              drive.free_space > 0 ? Math.round(drive.free_space / (1024 * 1024 * 1024)) : 0;
            const usedPct =
              drive.total_space > 0
                ? Math.round(((drive.total_space - drive.free_space) / drive.total_space) * 100)
                : 0;
            return (
              <div key={drive.path} className="group relative">
                <button
                  onClick={() => navigateToPath(drive.path)}
                  className="w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors hover:bg-xp-surface-light"
                  aria-label={t('navigation.navigateTo', {
                    name: drive.letter ? `${drive.letter}:` : drive.label,
                  })}
                >
                  <div className="flex items-center">
                    <HardDrive
                      size={16}
                      className="mr-2.5 flex-shrink-0 text-xp-text-muted"
                      aria-hidden="true"
                    />
                    <span className="flex-1 truncate text-xp-text">
                      {drive.letter ? `${drive.letter}:` : drive.label}
                    </span>
                    {totalGB > 0 && (
                      <span className="ml-2 flex-shrink-0 pr-5 text-xp-text-muted">
                        {freeGB} GB free
                      </span>
                    )}
                  </div>
                  {totalGB > 0 && (
                    <div className="ml-[25px] mt-1 h-1 overflow-hidden rounded-full bg-xp-border">
                      <div
                        className={`h-full rounded-full transition-all ${usedPct > 90 ? 'bg-xp-red' : 'bg-xp-blue'}`}
                        style={{ width: `${usedPct}%` }}
                      />
                    </div>
                  )}
                </button>
                {/* Eject button — only shown for non-root/removable volumes */}
                {drive.path !== '/' && drive.path !== 'C:\\' && (
                  <button
                    className="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-xp-text-muted opacity-0 transition-opacity hover:bg-xp-surface-light hover:text-xp-text group-hover:opacity-100"
                    onClick={(e) => handleEjectVolume(drive.path, e)}
                    title={t('drives.eject')}
                    aria-label={t('drives.eject')}
                  >
                    <ArrowUpFromLine size={12} />
                  </button>
                )}
              </div>
            );
          })}
          {!isWindows && homePath && (
            <button
              onClick={() => navigateToPath(homePath)}
              className="flex w-full items-center rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-xp-surface-light"
            >
              <User size={16} className="mr-2.5 flex-shrink-0 text-xp-cyan" />{' '}
              {homePath.split('/').pop()}
            </button>
          )}
        </div>
      )}
      {/* Resize handle */}
      {!collapsed && (
        <div
          className="group flex h-2 cursor-row-resize items-center justify-center transition-colors hover:bg-xp-blue/30"
          onMouseDown={(e) => onResizeStart('drives', e)}
        >
          <GripHorizontal className="h-3 w-4 text-xp-text-muted/20 transition-colors group-hover:text-xp-text-muted/60" />
        </div>
      )}
    </div>
  );
};

export default SidebarDrives;
