import { describe, it, expect, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSidebarOptionalSections } from '@/hooks/use-sidebar-optional-sections';
import { saveSidebarOptionalSections } from '@/lib/ui-state';

describe('useSidebarOptionalSections', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('defaults all optional sections to off and follows saves', () => {
    const { result } = renderHook(() => useSidebarOptionalSections());
    expect(result.current).toEqual({ recent: false, collections: false, fileTree: false });

    act(() => saveSidebarOptionalSections({ recent: true, collections: false, fileTree: false }));
    expect(result.current).toEqual({ recent: true, collections: false, fileTree: false });

    act(() => saveSidebarOptionalSections({ recent: true, collections: true, fileTree: true }));
    expect(result.current).toEqual({ recent: true, collections: true, fileTree: true });

    act(() => saveSidebarOptionalSections({ recent: false, collections: false, fileTree: false }));
    expect(result.current).toEqual({ recent: false, collections: false, fileTree: false });
  });

  it('reads previously saved optional sections on mount', () => {
    saveSidebarOptionalSections({ recent: false, collections: true, fileTree: false });
    const { result } = renderHook(() => useSidebarOptionalSections());
    expect(result.current).toEqual({ recent: false, collections: true, fileTree: false });
  });
});
