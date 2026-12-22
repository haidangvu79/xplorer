import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import TopBar from '@/components/explorer/TopBar';
import { PaneSlots, TopBarSlot, TopBarSlotsProvider } from '@/contexts/TopBarSlotsContext';

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    isMaximized: vi.fn(() => Promise.resolve(false)),
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
    startDragging: vi.fn(),
    onResized: vi.fn(() => Promise.resolve(() => {})),
  }),
}));

vi.mock('@/lib/constants', () => ({
  ROOT_PATH: 'C:\\',
  isWindows: true,
  PATH_SEPARATOR: '\\',
}));

describe('TopBar', () => {
  const mockProps = {
    leftSidebarCollapsed: false,
    setLeftSidebarCollapsed: vi.fn(),
    currentPath: 'C:\\Users\\Test',
    navigateUp: vi.fn(),
    refetch: vi.fn(),
    navigateBackInHistory: vi.fn(),
    navigateForwardInHistory: vi.fn(),
    canNavigateBackInHistory: vi.fn(() => true),
    canNavigateForwardInHistory: vi.fn(() => false),
    onAddTab: vi.fn(),
    onSplitRight: vi.fn(),
    onSplitDown: vi.fn(),
    onToggleRightPanel: vi.fn(),
    onOpenPanel: vi.fn(),
    onToggleBottomPanel: vi.fn(),
  };

  const renderBar = (props = {}, panes: React.ReactNode = null) =>
    render(
      <TopBarSlotsProvider>
        <TopBar {...mockProps} {...props} />
        {panes}
      </TopBarSlotsProvider>,
    );
  const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'more' }));
  const menuItem = (name: string) => screen.getByRole('menuitem', { name });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Basic Rendering', () => {
    it('renders the sidebar toggle button', () => {
      renderBar();
      expect(screen.getByRole('button', { name: 'toggleSidebar' })).toBeInTheDocument();
    });
  });

  describe('Sidebar Toggle', () => {
    it('calls setLeftSidebarCollapsed when toggle button is clicked', () => {
      renderBar();
      fireEvent.click(screen.getByRole('button', { name: 'toggleSidebar' }));
      expect(mockProps.setLeftSidebarCollapsed).toHaveBeenCalledWith(true);
    });
  });

  describe('Navigation Controls', () => {
    it('renders history navigation buttons', () => {
      renderBar();
      expect(screen.getByTitle('goBack')).toBeInTheDocument();
      expect(screen.getByTitle('goForward')).toBeInTheDocument();
    });

    it('enables/disables history buttons correctly', () => {
      renderBar();
      expect(screen.getByTitle('goBack')).not.toBeDisabled();
      expect(screen.getByTitle('goForward')).toBeDisabled();
    });

    it('calls navigateBackInHistory when back button is clicked', () => {
      renderBar();
      fireEvent.click(screen.getByTitle('goBack'));
      expect(mockProps.navigateBackInHistory).toHaveBeenCalled();
    });
  });

  describe('More menu', () => {
    it.each([
      ['goUp', 'navigateUp'],
      ['refresh', 'refetch'],
      ['newTab', 'onAddTab'],
      ['splitRight', 'onSplitRight'],
      ['splitDown', 'onSplitDown'],
    ] as const)('%s calls %s and closes the menu', (label, handler) => {
      renderBar();
      openMenu();
      fireEvent.click(menuItem(label));
      expect(mockProps[handler]).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });

    it('disables going up at the root', () => {
      renderBar({ currentPath: 'C:\\' });
      openMenu();
      expect(menuItem('goUp')).toBeDisabled();
    });

    it.each([
      ['preview', 'preview'],
      ['contentSearch', 'tokenizer'],
      ['chat', 'chat'],
      ['agents', 'agent-manager'],
      ['performance', 'performance'],
      ['extensions', 'extensions'],
      ['marketplace', 'marketplace'],
    ])('opens the %s panel', (label, id) => {
      renderBar();
      openMenu();
      fireEvent.click(menuItem('title'));
      fireEvent.click(menuItem(label));
      expect(mockProps.onOpenPanel).toHaveBeenCalledWith(id);
    });

    it('shows whether the bottom panel is open', () => {
      renderBar({ bottomPanelOpen: true });
      openMenu();
      const item = screen.getByRole('menuitemcheckbox', { name: 'bottomPanel' });
      expect(item).toBeChecked();
      fireEvent.click(item);
      expect(mockProps.onToggleBottomPanel).toHaveBeenCalled();
    });

    it('closes on Escape and on a click outside', () => {
      renderBar();
      openMenu();
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      openMenu();
      fireEvent.mouseDown(document.body);
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    });
  });

  it('toggles the side panel', () => {
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'togglePreview' }));
    expect(mockProps.onToggleRightPanel).toHaveBeenCalled();
  });

  it('shows the address of the active pane only', () => {
    renderBar(
      { 'data-tour': 'top-bar' },
      <>
        <PaneSlots isActive={false}>
          <TopBarSlot name="address">left</TopBarSlot>
        </PaneSlots>
        <PaneSlots isActive>
          <TopBarSlot name="address">right</TopBarSlot>
        </PaneSlots>
      </>,
    );
    expect(document.querySelector('[data-tour="top-bar"]')).toHaveTextContent('right');
    expect(screen.queryByText('left')).not.toBeInTheDocument();
  });

  describe('Edge Cases', () => {
    it('handles missing optional props', () => {
      const minimalProps = {
        leftSidebarCollapsed: false,
        setLeftSidebarCollapsed: vi.fn(),
        currentPath: 'C:\\',
      };
      expect(() => render(<TopBar {...minimalProps} />)).not.toThrow();
    });
  });
});
