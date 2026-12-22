import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import HomePage from '@/pages/HomePage';
import { TauriAPI, type RecentFile } from '@/lib/tauri-api';
import { saveAdvancedFeatures } from '@/lib/ui-state';
import { isWindows, ROOT_PATH } from '@/lib/constants';

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    getUserDirectories: vi.fn(),
    getRecentFolders: vi.fn(),
    getRecentFiles: vi.fn(),
    fileExists: vi.fn(),
    readDirectory: vi.fn(),
    getSystemInfo: vi.fn(),
    addToRecentFolders: vi.fn(),
    clearRecentFiles: vi.fn(),
    removeRecentFile: vi.fn(),
  },
}));

vi.mock('@/lib/agent-service', () => ({
  AgentService: {
    startAgentChat: vi.fn(),
    respondToApproval: vi.fn(),
    cancelSession: vi.fn(),
  },
}));

const mockUserDirs = {
  home: '/Users/test',
  documents: '/Users/test/Documents',
  downloads: '/Users/test/Downloads',
  desktop: '/Users/test/Desktop',
  pictures: '/Users/test/Pictures',
  videos: '/Users/test/Videos',
  music: '/Users/test/Music',
};

const makeRecentFile = (overrides: Partial<RecentFile> = {}): RecentFile => ({
  path: '/Users/test/Documents/report.pdf',
  name: 'report.pdf',
  accessed_at: Date.now() - 10_000,
  file_type: 'pdf',
  size: 2048,
  ...overrides,
});

describe('HomePage', () => {
  const onNavigate = vi.fn();
  const setTheme = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    saveAdvancedFeatures(false);
    vi.mocked(TauriAPI.getUserDirectories).mockResolvedValue(mockUserDirs);
    vi.mocked(TauriAPI.getRecentFolders).mockResolvedValue([]);
    vi.mocked(TauriAPI.getRecentFiles).mockResolvedValue([]);
    vi.mocked(TauriAPI.fileExists).mockResolvedValue(true);
    vi.mocked(TauriAPI.readDirectory).mockResolvedValue([]);
    vi.mocked(TauriAPI.getSystemInfo).mockResolvedValue({
      os: 'macos',
      arch: 'aarch64',
      version: '15.0',
      hostname: 'test-host',
    });
    vi.mocked(TauriAPI.addToRecentFolders).mockResolvedValue(undefined);
    vi.mocked(TauriAPI.clearRecentFiles).mockResolvedValue(undefined);
    vi.mocked(TauriAPI.removeRecentFile).mockResolvedValue(undefined);
  });

  afterEach(() => {
    saveAdvancedFeatures(false);
    localStorage.clear();
  });

  it('renders Places heading and tiles, and navigates when a tile is clicked', async () => {
    render(<HomePage onNavigate={onNavigate} theme="system" setTheme={setTheme} />);

    expect(screen.getByRole('heading', { level: 2, name: 'quickAccess' })).toBeInTheDocument();

    const documentsBtn = await screen.findByRole('button', { name: 'documents' });
    expect(screen.getByRole('button', { name: 'downloads' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'desktop' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'pictures' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'videos' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'music' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'trash' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: isWindows ? 'C:' : 'macintoshHD' }),
    ).toBeInTheDocument();

    fireEvent.click(documentsBtn);
    await waitFor(() => {
      expect(TauriAPI.addToRecentFolders).toHaveBeenCalledWith(mockUserDirs.documents);
      expect(onNavigate).toHaveBeenCalledWith(mockUserDirs.documents);
    });

    fireEvent.click(screen.getByRole('button', { name: 'trash' }));
    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith('xplorer://trash');
    });

    fireEvent.click(screen.getByRole('button', { name: isWindows ? 'C:' : 'macintoshHD' }));
    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith(ROOT_PATH);
    });
  });

  it('renders no greeting and no clock', async () => {
    render(<HomePage onNavigate={onNavigate} theme="system" setTheme={setTheme} />);
    await screen.findByRole('button', { name: 'documents' });

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByText('goodMorning')).not.toBeInTheDocument();
    expect(screen.queryByText('goodAfternoon')).not.toBeInTheDocument();
    expect(screen.queryByText('goodEvening')).not.toBeInTheDocument();
  });

  it('hides AI chat when advanced features are off', async () => {
    render(<HomePage onNavigate={onNavigate} theme="system" setTheme={setTheme} />);
    await screen.findByRole('button', { name: 'documents' });

    expect(screen.queryByPlaceholderText('askAnything')).not.toBeInTheDocument();
    expect(screen.queryByText('agentTitle')).not.toBeInTheDocument();
  });

  it('shows AI chat when advanced features are on and hides it when turned off', async () => {
    saveAdvancedFeatures(true);

    render(<HomePage onNavigate={onNavigate} theme="system" setTheme={setTheme} />);
    await screen.findByRole('button', { name: 'documents' });

    expect(screen.getByPlaceholderText('askAnything')).toBeInTheDocument();
    expect(screen.getByText('agentTitle')).toBeInTheDocument();

    act(() => saveAdvancedFeatures(false));
    expect(screen.queryByPlaceholderText('askAnything')).not.toBeInTheDocument();
  });

  it('hides the Recent section when there are no recent folders or files', async () => {
    render(<HomePage onNavigate={onNavigate} theme="system" setTheme={setTheme} />);
    await screen.findByRole('button', { name: 'documents' });

    await waitFor(() => {
      expect(TauriAPI.getRecentFolders).toHaveBeenCalled();
      expect(TauriAPI.getRecentFiles).toHaveBeenCalledWith(12);
    });

    expect(screen.queryByRole('heading', { level: 2, name: 'recent' })).not.toBeInTheDocument();
  });

  it('shows the Recent section when there are recent folders', async () => {
    vi.mocked(TauriAPI.getRecentFolders).mockResolvedValue(['/Users/test/Projects']);

    render(<HomePage onNavigate={onNavigate} theme="system" setTheme={setTheme} />);

    expect(await screen.findByRole('heading', { level: 2, name: 'recent' })).toBeInTheDocument();
    const chip = screen.getByRole('button', { name: 'Projects' });
    expect(chip).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'clearAll' })).not.toBeInTheDocument();

    fireEvent.click(chip);
    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith('/Users/test/Projects');
    });
  });

  it('shows the Recent section with recent files and supports remove and clear all', async () => {
    const fileA = makeRecentFile({
      path: '/Users/test/Documents/report.pdf',
      name: 'report.pdf',
    });
    const fileB = makeRecentFile({
      path: '/Users/test/Downloads/notes.txt',
      name: 'notes.txt',
    });
    vi.mocked(TauriAPI.getRecentFiles).mockResolvedValue([fileA, fileB]);

    render(<HomePage onNavigate={onNavigate} theme="system" setTheme={setTheme} />);

    expect(await screen.findByRole('heading', { level: 2, name: 'recent' })).toBeInTheDocument();
    expect(screen.getByText('report.pdf')).toBeInTheDocument();
    expect(screen.getByText('notes.txt')).toBeInTheDocument();

    // Clicking a file navigates to its parent directory
    fireEvent.click(screen.getByText('report.pdf'));
    await waitFor(() => {
      expect(onNavigate).toHaveBeenCalledWith('/Users/test/Documents');
    });

    // Removing a single recent file
    const removeButtons = screen.getAllByTitle('removeFromRecent');
    fireEvent.click(removeButtons[0]);
    await waitFor(() => {
      expect(TauriAPI.removeRecentFile).toHaveBeenCalledWith(fileA.path);
      expect(screen.queryByText('report.pdf')).not.toBeInTheDocument();
    });

    // Clearing all recent files hides the Recent section when no recent folders exist
    fireEvent.click(screen.getByRole('button', { name: 'clearAll' }));
    await waitFor(() => {
      expect(TauriAPI.clearRecentFiles).toHaveBeenCalled();
      expect(screen.queryByRole('heading', { level: 2, name: 'recent' })).not.toBeInTheDocument();
    });
  });
});
