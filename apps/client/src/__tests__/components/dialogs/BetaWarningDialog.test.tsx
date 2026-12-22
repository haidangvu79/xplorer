import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import BetaWarningDialog, {
  isBetaWarningDismissed,
  resetBetaWarning,
} from '@/components/dialogs/BetaWarningDialog';

const renderAndWait = () => {
  const view = render(<BetaWarningDialog />);
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  return view;
};

describe('BetaWarningDialog', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not open on first launch', () => {
    expect(isBetaWarningDismissed()).toBe(true);
    const { container } = renderAndWait();
    expect(container).toBeEmptyDOMElement();
  });

  it('opens once after Settings asks for it again', () => {
    resetBetaWarning();
    expect(isBetaWarningDismissed()).toBe(false);
    const { container, unmount } = renderAndWait();
    expect(container).not.toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(container).toBeEmptyDOMElement();
    expect(isBetaWarningDismissed()).toBe(true);

    unmount();
    expect(renderAndWait().container).toBeEmptyDOMElement();
  });
});
