import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';

// Mock wouter (already mocked globally, but we override for fine-grained control)
const mockSetLocation = vi.fn();
vi.mock('wouter', async () => {
  const React = await import('react');
  return {
    useLocation: vi.fn(() => ['/settings', mockSetLocation]),
    Route: ({ children }: { children: React.ReactNode }) => children,
    Link: ({ children, href }: { children: React.ReactNode; href: string }) =>
      React.createElement('a', { href }, children),
  };
});

// Shared mock prop types for Radix UI
type MockProps = Record<string, unknown> & { children?: React.ReactNode };
type MockRef = React.Ref<HTMLElement>;

// Mock the radix-ui select so we can test theme/font-size interactions
vi.mock('@radix-ui/react-select', async () => {
  const React = await import('react');
  return {
    Root: ({ children, value }: MockProps) =>
      React.createElement('div', { 'data-testid': `select-root-${value}` }, children),
    Trigger: React.forwardRef(({ children, className, ...props }: MockProps, ref: MockRef) =>
      React.createElement('button', { ...props, ref, className }, children),
    ),
    Value: ({ children, placeholder }: MockProps) =>
      React.createElement('span', {}, children || (placeholder as string)),
    Content: ({ children }: MockProps) => React.createElement('div', {}, children),
    Item: React.forwardRef(({ children, value, ...props }: MockProps, ref: MockRef) =>
      React.createElement('option', { ...props, ref, value: value as string }, children),
    ),
    Icon: ({ children }: MockProps) => React.createElement('span', {}, children),
    Viewport: ({ children }: MockProps) => React.createElement('div', {}, children),
    ItemIndicator: ({ children }: MockProps) => React.createElement('span', {}, children),
    ItemText: ({ children }: MockProps) => React.createElement('span', {}, children),
    ScrollUpButton: React.forwardRef((props: MockProps, ref: MockRef) =>
      React.createElement('button', { ...props, ref }),
    ),
    ScrollDownButton: React.forwardRef((props: MockProps, ref: MockRef) =>
      React.createElement('button', { ...props, ref }),
    ),
    Portal: ({ children }: MockProps) => children,
    Group: ({ children }: MockProps) => React.createElement('div', {}, children),
    Label: ({ children }: MockProps) => React.createElement('span', {}, children),
    Separator: () => React.createElement('hr'),
  };
});

// Mock theme-registry
vi.mock('@/lib/theme-registry', () => ({
  useAllThemes: vi.fn(() => ({
    system: {
      name: 'System',
      primary: '#8f8f8f',
      bg: '#ffffff',
      surface: '#f7f7f7',
      text: '#1a1a1a',
    },
    light: {
      name: 'Light',
      primary: '#e5e5e5',
      bg: '#ffffff',
      surface: '#f7f7f7',
      text: '#1a1a1a',
    },
    dark: {
      name: 'Dark',
      primary: '#1f1f1f',
      bg: '#1f1f1f',
      surface: '#191919',
      text: '#ededed',
    },
    glass: {
      name: 'Xplorer Glass',
      primary: '#6366f1',
      bg: 'transparent',
      surface: 'rgba(255,255,255,0.06)',
      text: 'rgba(255,255,255,0.92)',
    },
    'tokyo-night': {
      name: 'Tokyo Night',
      primary: '#7aa2f7',
      bg: '#1a1b26',
      surface: '#24283b',
      text: '#c0caf5',
    },
    dracula: {
      name: 'Dracula',
      primary: '#bd93f9',
      bg: '#282a36',
      surface: '#44475a',
      text: '#f8f8f2',
    },
  })),
}));

// Mock agent-service
vi.mock('@/lib/agent-service', () => ({
  AgentService: {
    getSettings: vi.fn(() =>
      Promise.resolve({
        enabled: true,
        api_key: '',
        openai_api_key: '',
        model: 'claude-sonnet-4-6',
        max_turns: 25,
        auto_approve: false,
        thinking_enabled: false,
        thinking_budget: 10000,
      }),
    ),
    updateSettings: vi.fn(() => Promise.resolve()),
    getPermissions: vi.fn(() =>
      Promise.resolve({
        disabled_tools: [],
        auto_approve_tools: [],
        allowed_paths: [],
        blocked_paths: [],
        custom_blocked_commands: [],
        block_internet: true,
      }),
    ),
    updatePermissions: vi.fn(() => Promise.resolve()),
  },
}));

// Mock vim-mode hooks
vi.mock('@/hooks/use-vim-mode', () => ({
  isVimModeEnabled: vi.fn(() => false),
  setVimModeSetting: vi.fn(),
  isVimLearningModeEnabled: vi.fn(() => false),
  setVimLearningModeSetting: vi.fn(),
}));

// Mock tour hooks
vi.mock('@/hooks/use-tour', () => ({
  startTour: vi.fn(),
  resetTourCompleted: vi.fn(),
}));

// Mock beta warning dialog
vi.mock('@/components/dialogs/BetaWarningDialog', () => ({
  resetBetaWarning: vi.fn(),
}));

// Mock heavy sub-components that are not the focus of this test
vi.mock('@/components/TokenizerSettings', () => ({
  default: () => <div data-testid="tokenizer-settings">Tokenizer Settings</div>,
}));

vi.mock('@/components/KeyboardShortcutsSettings', () => ({
  default: () => <div data-testid="keyboard-shortcuts-settings">Keyboard Shortcuts Settings</div>,
}));

vi.mock('@/components/settings/BackupRestoreSettings', () => ({
  default: () => <div data-testid="backup-restore-settings">Backup Restore Settings</div>,
}));

vi.mock('@/components/settings/AuditLogSettings', () => ({
  default: () => <div data-testid="audit-log-settings">Audit Log Settings</div>,
}));

vi.mock('@/components/settings/VersioningSettings', () => ({
  default: () => <div data-testid="versioning-settings">Versioning Settings</div>,
}));

vi.mock('@/components/settings/ContextMenuRulesCard', () => ({
  default: () => <div data-testid="context-menu-rules">Context Menu Rules</div>,
}));

import Settings from '@/pages/settings';
import { saveAdvancedFeatures } from '@/lib/ui-state';
import { applyFontSize } from '@/lib/utils';

/** Helper to click a sidebar tab by label text */
const clickSidebarTab = (label: string) => {
  // The sidebar is inside a <nav> element
  const nav = document.querySelector('nav')!;
  const navSection = within(nav);
  const tabButton = navSection.getByText(label).closest('button')!;
  fireEvent.click(tabButton);
};

/** AI, permissions and the other advanced tabs are hidden without this */
const turnOnAdvanced = () =>
  localStorage.setItem('xplorer:ui-state', JSON.stringify({ advancedFeatures: true }));

const tabNames = () =>
  [...document.querySelectorAll('nav button .text-sm')].map((el) => el.textContent);

describe('Settings Page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    document.documentElement.classList.remove('color-icons');
  });

  afterEach(() => {
    localStorage.clear();
  });

  describe('Page Layout', () => {
    it('renders the Settings heading', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('title');
      });
    });

    it('renders the subtitle text', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(screen.getByText('subtitle')).toBeInTheDocument();
      });
    });

    it('renders a back button with title', async () => {
      render(<Settings />);

      await waitFor(() => {
        const backBtn = screen.getByTitle('backToApp');
        expect(backBtn).toBeInTheDocument();
      });
    });

    it('navigates home when back button is clicked', async () => {
      render(<Settings />);

      await waitFor(() => {
        const backBtn = screen.getByTitle('backToApp');
        fireEvent.click(backBtn);
        expect(mockSetLocation).toHaveBeenCalledWith('/');
      });
    });
  });

  describe('Navigation Sidebar', () => {
    const BASIC = ['general', 'explorer', 'indexing', 'shortcuts', 'about'];
    const ADVANCED = ['contextMenu', 'ai', 'permissions', 'marketplace', 'audit', 'versioning'];

    it('shows only the five basic tabs by default', () => {
      render(<Settings />);
      expect(tabNames()).toEqual(BASIC);
    });

    it('adds the advanced tabs after the basic ones when advanced features are on', () => {
      turnOnAdvanced();
      render(<Settings />);
      expect(tabNames()).toEqual([...BASIC, ...ADVANCED]);
    });

    it('shows and hides the advanced tabs as soon as the switch changes', () => {
      render(<Settings />);
      const toggle = document.getElementById('advancedFeatures') as HTMLButtonElement;
      fireEvent.click(toggle);
      expect(tabNames()).toEqual([...BASIC, ...ADVANCED]);
      fireEvent.click(toggle);
      expect(tabNames()).toEqual(BASIC);
    });

    it('opens every tab at the top', () => {
      render(<Settings />);
      document.querySelector('main')!.scrollTop = 300;
      clickSidebarTab('explorer');
      expect(document.querySelector('main')!.scrollTop).toBe(0);
    });

    it('returns to General when the switch is turned off while an advanced tab is open', () => {
      turnOnAdvanced();
      render(<Settings />);
      clickSidebarTab('audit');
      expect(screen.getByTestId('audit-log-settings')).toBeInTheDocument();

      act(() => saveAdvancedFeatures(false));
      expect(screen.queryByTestId('audit-log-settings')).not.toBeInTheDocument();
      expect(
        within(document.querySelector('main')!).getByRole('heading', { level: 2 }),
      ).toHaveTextContent('general');
    });

    it('shows tab descriptions in the sidebar', async () => {
      render(<Settings />);

      const nav = document.querySelector('nav')!;
      const navSection = within(nav);

      await waitFor(() => {
        expect(navSection.getByText('generalDesc')).toBeInTheDocument();
        expect(navSection.getByText('explorerDesc')).toBeInTheDocument();
        expect(navSection.getByText('indexingDesc')).toBeInTheDocument();
      });
    });

    it('defaults to General tab as active', async () => {
      render(<Settings />);

      // The main content heading for the active tab
      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByRole('heading', { level: 2 })).toHaveTextContent('general');
      });
    });
  });

  describe('Tab Navigation', () => {
    it('switches to File Explorer tab when clicked', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('explorer');

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('defaultView')).toBeInTheDocument();
        expect(mainSection.getByText('showHidden')).toBeInTheDocument();
      });
    });

    it('shows file associations in the File Explorer tab', () => {
      render(<Settings />);
      clickSidebarTab('explorer');
      expect(screen.getByText('noPreferences')).toBeInTheDocument();
    });

    it('switches to AI Agent tab when clicked', async () => {
      turnOnAdvanced();
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('ai');

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('enableAgent')).toBeInTheDocument();
        expect(mainSection.getByText('autoApprove')).toBeInTheDocument();
      });
    });

    it('switches to Shortcuts tab when clicked', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('shortcuts');

      await waitFor(() => {
        expect(screen.getByText('vimMode')).toBeInTheDocument();
        expect(screen.getByTestId('keyboard-shortcuts-settings')).toBeInTheDocument();
      });
    });

    it('shows both searches in the Search tab, and the older engine only when advanced', async () => {
      render(<Settings />);
      clickSidebarTab('indexing');
      expect(await screen.findByRole('switch', { name: 'title' })).toBeInTheDocument();
      expect(screen.queryByTestId('tokenizer-settings')).not.toBeInTheDocument();

      act(() => saveAdvancedFeatures(true));
      expect(screen.getByTestId('tokenizer-settings')).toBeInTheDocument();
    });

    it('switches to Marketplace tab when clicked', async () => {
      turnOnAdvanced();
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('marketplace');

      await waitFor(() => {
        expect(screen.getByText('updatesSection')).toBeInTheDocument();
      });
    });

    it('switches to Context Menu tab when clicked', async () => {
      turnOnAdvanced();
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('contextMenu');

      await waitFor(() => {
        expect(screen.getByTestId('context-menu-rules')).toBeInTheDocument();
      });
    });

    it('switches to Audit Log tab and shows AuditLogSettings', async () => {
      turnOnAdvanced();
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('audit');

      await waitFor(() => {
        expect(screen.getByTestId('audit-log-settings')).toBeInTheDocument();
      });
    });

    it('switches to Versioning tab and shows VersioningSettings', async () => {
      turnOnAdvanced();
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('versioning');

      await waitFor(() => {
        expect(screen.getByTestId('versioning-settings')).toBeInTheDocument();
      });
    });
  });

  describe('General Tab - Settings Controls', () => {
    it('renders the Theme setting row', async () => {
      render(<Settings />);

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('theme')).toBeInTheDocument();
        expect(mainSection.getByText('themeDesc')).toBeInTheDocument();
        expect(mainSection.getByRole('radio', { name: 'System' })).toHaveAttribute(
          'aria-checked',
          'true',
        );
        expect(mainSection.getByRole('radio', { name: 'Light' })).toBeInTheDocument();
        expect(mainSection.getByRole('radio', { name: 'Dark' })).toBeInTheDocument();
        expect(mainSection.getByRole('radio', { name: 'Xplorer Glass' })).toBeInTheDocument();
        expect(mainSection.getByRole('radio', { name: 'Tokyo Night' })).toBeInTheDocument();
      });
    });

    it('switches theme and persists it to UI state', async () => {
      render(<Settings />);

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      const darkOption = await mainSection.findByRole('radio', { name: 'Dark' });
      fireEvent.click(darkOption);

      await waitFor(() => {
        expect(darkOption).toHaveAttribute('aria-checked', 'true');
        const saved = JSON.parse(localStorage.getItem('xplorer:ui-state') || '{}');
        expect(saved.theme).toBe('dark');
      });
    });

    it('renders Coloured file icons toggle on by default and toggles html.color-icons', async () => {
      render(<Settings />);

      await waitFor(() => {
        const iconToggle = document.getElementById('coloredFileIcons') as HTMLButtonElement;
        expect(iconToggle).toBeInTheDocument();
        expect(iconToggle.getAttribute('aria-checked')).toBe('true');
      });
      expect(document.documentElement.classList.contains('color-icons')).toBe(false);

      const iconToggle = document.getElementById('coloredFileIcons') as HTMLButtonElement;
      fireEvent.click(iconToggle);

      await waitFor(() => {
        expect(iconToggle.getAttribute('aria-checked')).toBe('false');
        expect(document.documentElement.classList.contains('color-icons')).toBe(false);
        const saved = JSON.parse(localStorage.getItem('xplorer:ui-state') || '{}');
        expect(saved.coloredFileIcons).toBe(false);
      });
    });

    it('renders the Advanced features switch off by default and saves it', async () => {
      render(<Settings />);

      await waitFor(() => {
        const advancedToggle = document.getElementById('advancedFeatures') as HTMLButtonElement;
        expect(advancedToggle).toBeInTheDocument();
        expect(advancedToggle.getAttribute('aria-checked')).toBe('false');
      });

      const advancedToggle = document.getElementById('advancedFeatures') as HTMLButtonElement;
      fireEvent.click(advancedToggle);

      await waitFor(() => {
        expect(advancedToggle.getAttribute('aria-checked')).toBe('true');
        const saved = JSON.parse(localStorage.getItem('xplorer:ui-state') || '{}');
        expect(saved.advancedFeatures).toBe(true);
      });

      fireEvent.click(advancedToggle);
      await waitFor(() => expect(advancedToggle.getAttribute('aria-checked')).toBe('false'));
    });

    it('renders the Font Size setting row', async () => {
      render(<Settings />);

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('fontSize')).toBeInTheDocument();
        expect(mainSection.getByText('fontSizeDesc')).toBeInTheDocument();
      });
    });

    it('renders Animations toggle with correct initial state', async () => {
      render(<Settings />);

      await waitFor(() => {
        const animToggle = document.getElementById('animations') as HTMLButtonElement;
        expect(animToggle).toBeInTheDocument();
        expect(animToggle.getAttribute('aria-checked')).toBe('true');
      });
    });

    it('renders the Sidebar Width setting', async () => {
      render(<Settings />);

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('sidebarWidth')).toBeInTheDocument();
      });
    });

    it('renders the Notifications toggle', async () => {
      render(<Settings />);

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('notifications')).toBeInTheDocument();
      });
    });

    it('renders the Auto Save toggle', async () => {
      render(<Settings />);

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('autoSave')).toBeInTheDocument();
      });
    });

    it('renders the Replay Tour button', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(screen.getByText('replayTour')).toBeInTheDocument();
      });
    });

    it('renders the Show Warning button for beta warning', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(screen.getByText('showWarning')).toBeInTheDocument();
      });
    });

    it('renders the Reset button', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(screen.getByText('resetAll')).toBeInTheDocument();
      });
    });

    it('resets the font size and accessibility options on screen, not only the saved values', async () => {
      document.documentElement.classList.add('high-contrast');
      render(<Settings />);
      fireEvent.click(await screen.findByText('resetAll'));
      expect(applyFontSize).toHaveBeenCalledWith('medium');
      expect(document.documentElement.classList.contains('high-contrast')).toBe(false);
    });
  });

  describe('General Tab - Toggle Interactions', () => {
    it('toggles Animations setting when clicked', async () => {
      render(<Settings />);

      await waitFor(() => {
        const animToggle = document.getElementById('animations') as HTMLButtonElement;
        expect(animToggle).toBeInTheDocument();
      });

      const animToggle = document.getElementById('animations') as HTMLButtonElement;
      // Initially true (checked)
      expect(animToggle.getAttribute('aria-checked')).toBe('true');

      // Click to toggle off
      fireEvent.click(animToggle);

      // After click: the component re-renders with the new value
      await waitFor(() => {
        const updatedToggle = document.getElementById('animations') as HTMLButtonElement;
        expect(updatedToggle.getAttribute('aria-checked')).toBe('false');
      });
    });

    it('toggles Notifications setting when clicked', async () => {
      render(<Settings />);

      await waitFor(() => {
        const notifToggle = document.getElementById('notifications') as HTMLButtonElement;
        expect(notifToggle).toBeInTheDocument();
      });

      const notifToggle = document.getElementById('notifications') as HTMLButtonElement;
      expect(notifToggle.getAttribute('aria-checked')).toBe('true');

      fireEvent.click(notifToggle);

      await waitFor(() => {
        const updatedToggle = document.getElementById('notifications') as HTMLButtonElement;
        expect(updatedToggle.getAttribute('aria-checked')).toBe('false');
      });
    });
  });

  describe('File Explorer Tab', () => {
    it('renders file explorer settings when that tab is active', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('explorer');

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('defaultView')).toBeInTheDocument();
        expect(mainSection.getByText('showHidden')).toBeInTheDocument();
        expect(mainSection.getByText('fileExtensions')).toBeInTheDocument();
        expect(mainSection.getByText('autoFolderSizes')).toBeInTheDocument();
        expect(mainSection.getByText('markdownPreview')).toBeInTheDocument();
      });
    });

    it('toggles Show Hidden Files', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('explorer');

      await waitFor(() => {
        const toggle = document.getElementById('hiddenFiles') as HTMLButtonElement;
        expect(toggle).toBeInTheDocument();
      });

      const toggle = document.getElementById('hiddenFiles') as HTMLButtonElement;
      expect(toggle.getAttribute('aria-checked')).toBe('false');

      fireEvent.click(toggle);

      await waitFor(() => {
        const updatedToggle = document.getElementById('hiddenFiles') as HTMLButtonElement;
        expect(updatedToggle.getAttribute('aria-checked')).toBe('true');
      });
    });

    it('renders the Show in sidebar switches off by default and saves them', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('explorer');

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('showInSidebar')).toBeInTheDocument();
      });

      const recentToggle = document.getElementById('sidebarRecent') as HTMLButtonElement;
      const collectionsToggle = document.getElementById('sidebarCollections') as HTMLButtonElement;
      const fileTreeToggle = document.getElementById('sidebarFileTree') as HTMLButtonElement;

      expect(recentToggle).toBeInTheDocument();
      expect(collectionsToggle).toBeInTheDocument();
      expect(fileTreeToggle).toBeInTheDocument();
      expect(recentToggle.getAttribute('aria-checked')).toBe('false');
      expect(collectionsToggle.getAttribute('aria-checked')).toBe('false');
      expect(fileTreeToggle.getAttribute('aria-checked')).toBe('false');

      fireEvent.click(recentToggle);
      await waitFor(() => {
        expect(recentToggle.getAttribute('aria-checked')).toBe('true');
        const saved = JSON.parse(localStorage.getItem('xplorer:ui-state') || '{}');
        expect(saved.sidebarOptionalSections).toEqual({
          recent: true,
          collections: false,
          fileTree: false,
        });
      });

      fireEvent.click(collectionsToggle);
      await waitFor(() => {
        expect(collectionsToggle.getAttribute('aria-checked')).toBe('true');
        const saved = JSON.parse(localStorage.getItem('xplorer:ui-state') || '{}');
        expect(saved.sidebarOptionalSections).toEqual({
          recent: true,
          collections: true,
          fileTree: false,
        });
      });

      fireEvent.click(fileTreeToggle);
      await waitFor(() => {
        expect(fileTreeToggle.getAttribute('aria-checked')).toBe('true');
        const saved = JSON.parse(localStorage.getItem('xplorer:ui-state') || '{}');
        expect(saved.sidebarOptionalSections).toEqual({
          recent: true,
          collections: true,
          fileTree: true,
        });
      });

      fireEvent.click(recentToggle);
      await waitFor(() => {
        expect(recentToggle.getAttribute('aria-checked')).toBe('false');
        const saved = JSON.parse(localStorage.getItem('xplorer:ui-state') || '{}');
        expect(saved.sidebarOptionalSections).toEqual({
          recent: false,
          collections: true,
          fileTree: true,
        });
      });
    });
  });

  describe('General Tab - Accessibility and Backup', () => {
    it('renders accessibility settings', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('reduceMotion')).toBeInTheDocument();
        expect(mainSection.getByText('enhancedFocus')).toBeInTheDocument();
      });
    });

    it('renders backup and restore', () => {
      render(<Settings />);
      expect(screen.getByTestId('backup-restore-settings')).toBeInTheDocument();
    });

    it('toggles Reduce Motion setting', async () => {
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      await waitFor(() => {
        const toggle = document.getElementById('reducedMotion') as HTMLButtonElement;
        expect(toggle).toBeInTheDocument();
      });

      const toggle = document.getElementById('reducedMotion') as HTMLButtonElement;
      expect(toggle.getAttribute('aria-checked')).toBe('false');

      fireEvent.click(toggle);

      await waitFor(() => {
        const updatedToggle = document.getElementById('reducedMotion') as HTMLButtonElement;
        expect(updatedToggle.getAttribute('aria-checked')).toBe('true');
      });
    });
  });

  describe('Permissions Tab', () => {
    it('renders permissions settings with tool listings', async () => {
      turnOnAdvanced();
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('permissions');

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('blockInternet')).toBeInTheDocument();
        expect(mainSection.getByText('readTools')).toBeInTheDocument();
        expect(mainSection.getByText('writeTools')).toBeInTheDocument();
      });
    });

    it('lists individual read tools', async () => {
      turnOnAdvanced();
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('permissions');

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        expect(mainSection.getByText('readFile')).toBeInTheDocument();
        expect(mainSection.getByText('listDir')).toBeInTheDocument();
        expect(mainSection.getByText('searchFiles')).toBeInTheDocument();
      });
    });

    it('lists individual write tools', async () => {
      turnOnAdvanced();
      render(<Settings />);

      await waitFor(() => {
        expect(document.querySelector('nav')).toBeInTheDocument();
      });

      clickSidebarTab('permissions');

      const mainContent = document.querySelector('main')!;
      const mainSection = within(mainContent);

      await waitFor(() => {
        // Use getAllByText since some labels appear in both tool list and auto-approve list
        const writeFileElements = mainSection.getAllByText('writeFile');
        expect(writeFileElements.length).toBeGreaterThanOrEqual(1);

        const createDirElements = mainSection.getAllByText('createDir');
        expect(createDirElements.length).toBeGreaterThanOrEqual(1);

        expect(mainSection.getAllByText('rename').length).toBeGreaterThanOrEqual(1);
        expect(mainSection.getAllByText('executeCommand').length).toBeGreaterThanOrEqual(1);
      });
    });
  });

  describe('LocalStorage Persistence', () => {
    it('saves settings to localStorage when changed', async () => {
      render(<Settings />);

      await waitFor(() => {
        const animToggle = document.getElementById('animations') as HTMLButtonElement;
        expect(animToggle).toBeInTheDocument();
      });

      const animToggle = document.getElementById('animations') as HTMLButtonElement;
      fireEvent.click(animToggle);

      // Wait for useEffect to persist
      await waitFor(() => {
        const saved = JSON.parse(localStorage.getItem('xplorer:settings') || '{}');
        expect(saved.enableAnimations).toBe(false);
      });
    });

    it('loads saved settings from localStorage on mount', async () => {
      localStorage.setItem(
        'xplorer:settings',
        JSON.stringify({
          theme: 'tokyo-night',
          showHiddenFiles: true,
          enableMarkdownPreview: true,
          defaultView: 'list',
          enableAnimations: false,
          showFileExtensions: true,
          enableNotifications: false,
          autoSave: true,
          fontSize: 'large',
          sidebarWidth: 'wide',
          reducedMotion: false,
          enhancedFocus: false,
          autoCalculateFolderSizes: false,
        }),
      );

      render(<Settings />);

      await waitFor(() => {
        // Animations should be off because we set it to false
        const animToggle = document.getElementById('animations') as HTMLButtonElement;
        expect(animToggle.getAttribute('aria-checked')).toBe('false');

        // Notifications should be off
        const notifToggle = document.getElementById('notifications') as HTMLButtonElement;
        expect(notifToggle.getAttribute('aria-checked')).toBe('false');
      });
    });
  });
});
