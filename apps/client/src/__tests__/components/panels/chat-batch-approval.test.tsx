import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import { BatchActionCard } from '@/components/panels/ChatActionCards';
import { useChatActions } from '@/components/panels/use-chat-actions';
import type { PendingFileAction } from '@/components/panels/chat-file-actions';
import type { RuntimeChatMessage } from '@/components/panels/ChatMessageBubble';

const api = vi.hoisted(() => ({
  createDirRecursive: vi.fn(() => Promise.resolve()),
  executeCommand: vi.fn(() => Promise.resolve({ stdout: '', stderr: '', exit_code: 0 })),
}));
vi.mock('@/lib/tauri-api', () => ({ TauriAPI: api }));

const folder = (id: string): PendingFileAction => ({
  id,
  action: { action: 'create_directory', path: `/work/${id}` },
  status: 'pending',
});
const command: PendingFileAction = {
  id: 'cmd',
  action: { action: 'run_command', path: '/work', command: 'rm -rf build' },
  status: 'pending',
};

const setup = () => {
  let messages: RuntimeChatMessage[] = [
    { role: 'assistant', content: '', fileActions: [folder('a'), { ...command }, folder('b')] },
  ];
  const messagesRef = {
    get current() {
      return messages;
    },
  };
  const setMessages = (next: React.SetStateAction<RuntimeChatMessage[]>) => {
    messages = typeof next === 'function' ? next(messages) : next;
  };
  const { result } = renderHook(() => useChatActions(messagesRef, setMessages, vi.fn()));
  const statuses = () => messages[0].fileActions?.map((a) => a.status);
  return { actions: result.current, statuses };
};

describe('approving several AI actions at once', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it.each(['handleBatchAllowAll', 'handleBatchAlwaysAllow'] as const)(
    '%s runs the file actions but leaves commands waiting',
    async (handler) => {
      const { actions, statuses } = setup();
      await act(() => actions[handler](0));
      expect(statuses()).toEqual(['success', 'pending', 'success']);
      expect(api.executeCommand).not.toHaveBeenCalled();
    },
  );

  it('still runs a command that is approved on its own', async () => {
    const { actions, statuses } = setup();
    await act(() => actions.handleExecuteAction(0, 'cmd'));
    expect(api.executeCommand).toHaveBeenCalledWith('rm -rf build', '/work');
    expect(statuses()).toEqual(['pending', 'success', 'pending']);
  });

  it('rejects everything, commands included', () => {
    const { actions, statuses } = setup();
    act(() => actions.handleBatchRejectAll(0));
    expect(statuses()).toEqual(['rejected', 'rejected', 'rejected']);
  });

  it('does not list commands in the batch card', () => {
    const handlers = { onAllowAll: vi.fn(), onRejectAll: vi.fn(), onAlwaysAllow: vi.fn() };
    const { container, rerender } = render(
      <BatchActionCard actions={[folder('a'), command, folder('b')]} {...handlers} />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText('Run command')).toBeNull();

    rerender(<BatchActionCard actions={[command]} {...handlers} />);
    expect(container.innerHTML).toBe('');
  });
});
