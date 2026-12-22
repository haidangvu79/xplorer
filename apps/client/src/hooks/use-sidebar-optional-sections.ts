import { useState } from 'react';
import {
  SIDEBAR_OPTIONAL_SECTIONS_EVENT,
  loadSidebarOptionalSections,
  type SidebarOptionalSections,
} from '@/lib/ui-state';
import { useWindowEvent } from '@/hooks/use-window-event';

/** Whether the optional sidebar sections (Recent, Collections, Folder tree) are shown. */
export const useSidebarOptionalSections = (): SidebarOptionalSections => {
  const [sections, setSections] = useState<SidebarOptionalSections>(loadSidebarOptionalSections);

  useWindowEvent(SIDEBAR_OPTIONAL_SECTIONS_EVENT, () => {
    setSections(loadSidebarOptionalSections());
  });
  useWindowEvent('storage', () => {
    setSections(loadSidebarOptionalSections());
  });

  return sections;
};
