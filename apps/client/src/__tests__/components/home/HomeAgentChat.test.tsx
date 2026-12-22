import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import HomeAgentChat from '@/components/home/HomeAgentChat';
import { AgentService, type AgentEvent } from '@/lib/agent-service';
import { ROOT_PATH } from '@/lib/constants';

vi.mock('@/lib/agent-service', () => ({
  AgentService: {
    startAgentChat: vi.fn(),
    respondToApproval: vi.fn(),
    cancelSession: vi.fn(),
  },
}));

describe('HomeAgentChat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(AgentService.startAgentChat).mockResolvedValue('session-1');
    vi.mocked(AgentService.respondToApproval).mockResolvedValue(undefined);
    vi.mocked(AgentService.cancelSession).mockResolvedValue(undefined);
  });

  it('renders empty state, input, and suggestion chips', () => {
    render(<HomeAgentChat currentPath="/Users/test" />);

    expect(screen.getByText('agentTitle')).toBeInTheDocument();
    expect(screen.getByText('agentDescription')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('askAnything')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'send' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'suggestionListRecent' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'suggestionOrganize' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'suggestionLargeFiles' })).toBeInTheDocument();
  });

  it('fills the input when clicking a suggestion chip', () => {
    render(<HomeAgentChat currentPath="/Users/test" />);

    fireEvent.click(screen.getByRole('button', { name: 'suggestionListRecent' }));

    expect(screen.getByPlaceholderText('askAnything')).toHaveValue('suggestionListRecent');
    expect(screen.getByRole('button', { name: 'send' })).toBeEnabled();
  });

  it('sends a message, streams output, and completes the response', async () => {
    let onEventCallback: ((event: AgentEvent) => void) | undefined;
    vi.mocked(AgentService.startAgentChat).mockImplementation(
      async (_messages, _currentPath, onEvent) => {
        onEventCallback = onEvent;
        return 'session-1';
      },
    );

    render(<HomeAgentChat currentPath="/Users/test" />);

    const input = screen.getByPlaceholderText('askAnything');
    fireEvent.change(input, { target: { value: 'List my files' } });
    fireEvent.click(screen.getByRole('button', { name: 'send' }));

    await waitFor(() => {
      expect(AgentService.startAgentChat).toHaveBeenCalledWith(
        [{ role: 'user', content: 'List my files' }],
        '/Users/test',
        expect.any(Function),
      );
    });

    expect(screen.getByText('List my files')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'stop' })).toBeInTheDocument();

    act(() => {
      onEventCallback?.({
        event_type: 'text_delta',
        session_id: 'session-1',
        text: 'Here are ',
        timestamp: Date.now(),
      });
      onEventCallback?.({
        event_type: 'text_delta',
        session_id: 'session-1',
        text: 'your files.',
        timestamp: Date.now(),
      });
    });

    expect(screen.getByText('Here are your files.')).toBeInTheDocument();

    act(() => {
      onEventCallback?.({
        event_type: 'complete',
        session_id: 'session-1',
        timestamp: Date.now(),
      });
    });

    expect(screen.getByText('Here are your files.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'send' })).toBeInTheDocument();
  });

  it('falls back to ROOT_PATH when currentPath is omitted', async () => {
    render(<HomeAgentChat />);

    const input = screen.getByPlaceholderText('askAnything');
    fireEvent.change(input, { target: { value: 'Hello' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(AgentService.startAgentChat).toHaveBeenCalledWith(
        [{ role: 'user', content: 'Hello' }],
        ROOT_PATH,
        expect.any(Function),
      );
    });
  });

  it('handles approval requests and session cancellation', async () => {
    let onEventCallback: ((event: AgentEvent) => void) | undefined;
    vi.mocked(AgentService.startAgentChat).mockImplementation(
      async (_messages, _currentPath, onEvent) => {
        onEventCallback = onEvent;
        return 'session-1';
      },
    );

    render(<HomeAgentChat currentPath="/Users/test" />);

    const input = screen.getByPlaceholderText('askAnything');
    fireEvent.change(input, { target: { value: 'Clean folder' } });
    fireEvent.click(screen.getByRole('button', { name: 'send' }));

    await waitFor(() => {
      expect(AgentService.startAgentChat).toHaveBeenCalled();
    });

    act(() => {
      onEventCallback?.({
        event_type: 'approval_request',
        session_id: 'session-1',
        tool_call: {
          id: 'tc-1',
          name: 'delete',
          input: { path: '/Users/test/old.tmp' },
          requires_approval: true,
          status: 'pending',
        },
        timestamp: Date.now(),
      });
    });

    expect(screen.getByText('/Users/test/old.tmp')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'thisTime' }));
    await waitFor(() => {
      expect(AgentService.respondToApproval).toHaveBeenCalledWith('tc-1', 'allow_once');
      expect(screen.queryByText('/Users/test/old.tmp')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'stop' }));
    expect(AgentService.cancelSession).toHaveBeenCalled();
  });
});
