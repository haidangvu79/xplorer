import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import TokenizerStatusPanel from '@/components/panels/TokenizerStatusPanel';
import { TauriAPI } from '@/lib/tauri-api';
import { saveAdvancedFeatures } from '@/lib/ui-state';

vi.mock('@/lib/tauri-api', () => ({
  TauriAPI: {
    getTokenizerStats: vi.fn(() =>
      Promise.resolve({ total_files: 3, total_tokens: 42, metadata_files: {} }),
    ),
    getTokenizerSettings: vi.fn(() =>
      Promise.resolve({ enabled: true, whitelisted_paths: ['/home/user'] }),
    ),
    isTokenizerIndexing: vi.fn(() => Promise.resolve(false)),
    getAIIndexStatus: vi.fn(() =>
      Promise.resolve({ enabled: true, total_indexed: 7, queue_length: 0, is_processing: false }),
    ),
  },
}));

vi.mock('@/lib/agent-service', () => ({
  AgentService: { getSettings: vi.fn(() => Promise.resolve({ has_api_key: false })) },
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const expectNoAI = () => {
  expect(screen.queryByText('aiVisionTitle')).not.toBeInTheDocument();
  for (const name of ['Ollama', 'Claude', 'OpenAI', 'indexImagesWithAI']) {
    expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  }
};

describe('TokenizerStatusPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    act(() => saveAdvancedFeatures(false));
  });

  it('shows content search without AI vision indexing while advanced features are off', async () => {
    render(<TokenizerStatusPanel />);

    expect(await screen.findByText('contentSearchTitle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'rebuildIndex' })).toBeInTheDocument();
    expectNoAI();
    expect(TauriAPI.getAIIndexStatus).not.toHaveBeenCalled();
  });

  it('shows AI vision indexing with advanced features on', async () => {
    saveAdvancedFeatures(true);
    render(<TokenizerStatusPanel />);

    expect(await screen.findByText('aiVisionTitle')).toBeInTheDocument();
    for (const name of ['Ollama', 'Claude', 'OpenAI']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(await screen.findByRole('button', { name: 'indexImagesWithAI' })).toBeInTheDocument();
    expect(TauriAPI.getAIIndexStatus).toHaveBeenCalled();
  });

  it('follows the switch while the panel is open', async () => {
    render(<TokenizerStatusPanel />);
    await screen.findByText('contentSearchTitle');

    await act(async () => saveAdvancedFeatures(true));
    expect(await screen.findByRole('button', { name: 'indexImagesWithAI' })).toBeInTheDocument();

    vi.mocked(TauriAPI.getAIIndexStatus).mockClear();
    await act(async () => saveAdvancedFeatures(false));
    expectNoAI();
    expect(TauriAPI.getAIIndexStatus).not.toHaveBeenCalled();
  });
});
