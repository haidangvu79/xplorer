import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useAdvancedFeatures, useAdvancedPanelGuard } from '@/hooks/use-advanced-features';
import { saveAdvancedFeatures } from '@/lib/ui-state';

const makeGuard = (overrides: { rightPanelTab?: string; bottomPanelTab?: string } = {}) => ({
  rightPanelTab: 'chat',
  setRightPanelTab: vi.fn(),
  setRightSidebarCollapsed: vi.fn(),
  bottomPanelTab: 'terminal',
  setBottomPanelTab: vi.fn(),
  setBottomPanelCollapsed: vi.fn(),
  ...overrides,
});

const expectClosed = (opts: ReturnType<typeof makeGuard>) => {
  expect(opts.setRightPanelTab).toHaveBeenCalledWith('preview');
  expect(opts.setRightSidebarCollapsed).toHaveBeenCalledWith(true);
  expect(opts.setBottomPanelTab).toHaveBeenCalledWith('activity-log');
  // Switching the bottom tab opens the panel, so it must be closed last
  expect(opts.setBottomPanelCollapsed).toHaveBeenLastCalledWith(true);
};

describe('useAdvancedFeatures', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('is off until saved as on, and follows changes', () => {
    const { result } = renderHook(() => useAdvancedFeatures());
    expect(result.current).toBe(false);

    act(() => saveAdvancedFeatures(true));
    expect(result.current).toBe(true);

    act(() => saveAdvancedFeatures(false));
    expect(result.current).toBe(false);
  });
});

describe('useAdvancedPanelGuard', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('closes advanced panels saved from an earlier session', () => {
    const opts = makeGuard();
    renderHook(() => useAdvancedPanelGuard(opts));
    expectClosed(opts);
  });

  it('treats extension panels and tabs as advanced', () => {
    const opts = makeGuard({ rightPanelTab: 'git-graph', bottomPanelTab: 'git' });
    renderHook(() => useAdvancedPanelGuard(opts));
    expectClosed(opts);
  });

  it('leaves basic panels alone', () => {
    const opts = makeGuard({ rightPanelTab: 'tokenizer', bottomPanelTab: 'properties' });
    renderHook(() => useAdvancedPanelGuard(opts));
    expect(opts.setRightPanelTab).not.toHaveBeenCalled();
    expect(opts.setRightSidebarCollapsed).not.toHaveBeenCalled();
    expect(opts.setBottomPanelTab).not.toHaveBeenCalled();
    expect(opts.setBottomPanelCollapsed).not.toHaveBeenCalled();
  });

  it('keeps advanced panels while the switch is on, and closes them when it is turned off', () => {
    saveAdvancedFeatures(true);
    const opts = makeGuard();
    renderHook(() => useAdvancedPanelGuard(opts));
    expect(opts.setRightPanelTab).not.toHaveBeenCalled();
    expect(opts.setBottomPanelTab).not.toHaveBeenCalled();

    act(() => saveAdvancedFeatures(false));
    expectClosed(opts);
  });
});
