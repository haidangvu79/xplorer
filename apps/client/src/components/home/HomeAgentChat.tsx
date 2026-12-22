import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AgentService, type AgentEvent, type AgentToolCall } from '@/lib/agent-service';
import MarkdownRenderer from '@/components/ui/MarkdownRenderer';
import { ROOT_PATH } from '@/lib/constants';

interface HomeAgentChatProps {
  currentPath?: string;
}

const SparklesIcon = ({ className = 'w-5 h-5' }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor">
    <path
      fillRule="evenodd"
      d="M9 4.5a.75.75 0 01.721.544l.813 2.846a3.75 3.75 0 002.576 2.576l2.846.813a.75.75 0 010 1.442l-2.846.813a3.75 3.75 0 00-2.576 2.576l-.813 2.846a.75.75 0 01-1.442 0l-.813-2.846a3.75 3.75 0 00-2.576-2.576l-2.846-.813a.75.75 0 010-1.442l2.846-.813A3.75 3.75 0 007.466 7.89l.813-2.846A.75.75 0 019 4.5zM18 1.5a.75.75 0 01.728.568l.258 1.036c.236.94.97 1.674 1.91 1.91l1.036.258a.75.75 0 010 1.456l-1.036.258c-.94.236-1.674.97-1.91 1.91l-.258 1.036a.75.75 0 01-1.456 0l-.258-1.036a2.625 2.625 0 00-1.91-1.91l-1.036-.258a.75.75 0 010-1.456l1.036-.258a2.625 2.625 0 001.91-1.91l.258-1.036A.75.75 0 0118 1.5zM16.5 15a.75.75 0 01.712.513l.394 1.183c.15.447.5.799.948.948l1.183.395a.75.75 0 010 1.422l-1.183.395c-.447.15-.799.5-.948.948l-.395 1.183a.75.75 0 01-1.422 0l-.395-1.183a1.5 1.5 0 00-.948-.948l-1.183-.395a.75.75 0 010-1.422l1.183-.395c.447-.15.799-.5.948-.948l.395-1.183A.75.75 0 0116.5 15z"
      clipRule="evenodd"
    />
  </svg>
);

const HomeAgentChat = ({ currentPath }: HomeAgentChatProps) => {
  const { t } = useTranslation();
  const [aiInput, setAiInput] = useState('');
  const [aiMessages, setAiMessages] = useState<
    Array<{ role: 'user' | 'assistant'; content: string }>
  >([]);
  const [aiStreaming, setAiStreaming] = useState('');
  const [aiRunning, setAiRunning] = useState(false);
  const [aiToolCalls, setAiToolCalls] = useState<
    Array<{ id: string; name: string; status: string }>
  >([]);
  const [aiPendingApprovals, setAiPendingApprovals] = useState<AgentToolCall[]>([]);
  const aiScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (aiScrollRef.current && (aiMessages.length > 0 || aiStreaming || aiToolCalls.length > 0)) {
      aiScrollRef.current.scrollTop = aiScrollRef.current.scrollHeight;
    }
  }, [aiMessages, aiStreaming, aiToolCalls]);

  const handleAiSend = async () => {
    const msg = aiInput.trim();
    if (!msg || aiRunning) return;
    setAiInput('');

    const userMsg = { role: 'user' as const, content: msg };
    setAiMessages((prev) => [...prev, userMsg]);
    setAiRunning(true);
    setAiStreaming('');
    setAiToolCalls([]);
    setAiPendingApprovals([]);

    let streamBuf = '';
    const conversationForApi = [...aiMessages, userMsg].map((m) => ({
      role: m.role,
      content: m.content,
    }));

    try {
      await AgentService.startAgentChat(
        conversationForApi,
        currentPath || ROOT_PATH,
        (event: AgentEvent) => {
          switch (event.event_type) {
            case 'text':
            case 'text_delta':
              if (event.text) {
                streamBuf += event.text;
                setAiStreaming(streamBuf);
              }
              break;
            case 'tool_call':
              if (event.tool_call) {
                const tc = event.tool_call;
                setAiToolCalls((prev) => [
                  ...prev,
                  {
                    id: tc.id,
                    name: tc.name,
                    status: tc.status,
                  },
                ]);
              }
              break;
            case 'approval_request':
              if (event.tool_call) {
                const tc = event.tool_call;
                setAiPendingApprovals((prev) => [...prev, tc]);
              }
              break;
            case 'tool_result':
              if (event.tool_call) {
                const tc = event.tool_call;
                setAiToolCalls((prev) =>
                  prev.map((item) => (item.id === tc.id ? { ...item, status: tc.status } : item)),
                );
                setAiPendingApprovals((prev) => prev.filter((item) => item.id !== tc.id));
              }
              break;
            case 'complete': {
              const finalText = streamBuf || event.text || '';
              if (finalText) {
                setAiMessages((prev) => [...prev, { role: 'assistant', content: finalText }]);
              }
              setAiStreaming('');
              streamBuf = '';
              setAiRunning(false);
              setAiToolCalls([]);
              break;
            }
            case 'error':
              if (streamBuf) {
                setAiMessages((prev) => [...prev, { role: 'assistant', content: streamBuf }]);
              }
              setAiMessages((prev) => [
                ...prev,
                { role: 'assistant', content: `Error: ${event.text || 'Unknown error'}` },
              ]);
              setAiStreaming('');
              setAiRunning(false);
              break;
          }
        },
      );
    } catch (err) {
      setAiMessages((prev) => [
        ...prev,
        { role: 'assistant', content: `Failed to start agent: ${err}` },
      ]);
      setAiRunning(false);
    }
  };

  const handleApproval = async (toolCallId: string, response: string) => {
    try {
      await AgentService.respondToApproval(toolCallId, response);
      setAiPendingApprovals((prev) => prev.filter((tc) => tc.id !== toolCallId));
    } catch (err) {
      console.error('Approval failed:', err);
    }
  };

  return (
    <div className="mt-2 flex flex-col">
      <div className="flex flex-col overflow-hidden rounded-xl border border-xp-border bg-xp-surface/50">
        {/* Chat messages area */}
        <div ref={aiScrollRef} className="max-h-64 overflow-y-auto px-5 pb-2 pt-3">
          {aiMessages.length === 0 && !aiStreaming && (
            <div className="flex items-center gap-3 py-2">
              <div
                className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-xp-surface-light"
                style={{ color: 'var(--xp-icon, var(--xp-text-secondary))' }}
              >
                <SparklesIcon className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm text-xp-text">{t('home.agentTitle')}</p>
                <p className="text-xs text-xp-text-muted">{t('home.agentDescription')}</p>
              </div>
            </div>
          )}

          <div className="space-y-3">
            {aiMessages.map((msg, i) => (
              <div
                // eslint-disable-next-line react/no-array-index-key
                key={i}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-sm ${
                    msg.role === 'user' ? 'bg-xp-selected text-xp-text' : 'bg-xp-bg/60 text-xp-text'
                  }`}
                >
                  {msg.role === 'user' ? (
                    <span>{msg.content}</span>
                  ) : (
                    <MarkdownRenderer content={msg.content} />
                  )}
                </div>
              </div>
            ))}

            {/* Streaming response */}
            {aiStreaming && (
              <div className="flex justify-start">
                <div className="max-w-[85%] rounded-lg bg-xp-bg/60 px-3.5 py-2.5 text-sm text-xp-text">
                  <MarkdownRenderer content={aiStreaming} />
                </div>
              </div>
            )}

            {/* Tool calls */}
            {aiToolCalls.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {aiToolCalls.map((tc) => {
                  let dotClass = 'animate-pulse bg-xp-text-muted';
                  if (tc.status === 'completed') {
                    dotClass = 'bg-xp-green';
                  } else if (tc.status === 'error' || tc.status === 'denied') {
                    dotClass = 'bg-xp-red';
                  }
                  return (
                    <span
                      key={tc.id}
                      className="inline-flex items-center gap-1.5 rounded-md border border-xp-border bg-xp-bg/60 px-2.5 py-1 text-xs text-xp-text-muted"
                    >
                      <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${dotClass}`} />
                      {tc.name}
                    </span>
                  );
                })}
              </div>
            )}

            {/* Approval requests */}
            {aiPendingApprovals.map((tc) => {
              let approvalDetail: string;
              if (tc.name === 'execute_command') {
                approvalDetail = String(tc.input?.command || '');
              } else if (tc.name === 'write_file' || tc.name === 'delete') {
                approvalDetail = String(tc.input?.path || '');
              } else {
                approvalDetail = JSON.stringify(tc.input).slice(0, 80);
              }
              return (
                <div
                  key={tc.id}
                  className="rounded-lg border border-xp-yellow/40 bg-xp-yellow/10 p-3"
                >
                  <p className="mb-1.5 text-xs font-medium text-xp-yellow">
                    {t('home.approve')}: {tc.name}
                  </p>
                  <p className="mb-2 truncate font-mono text-xs text-xp-text-muted">
                    {approvalDetail}
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleApproval(tc.id, 'allow_once')}
                      className="rounded border border-xp-green/40 bg-xp-green/15 px-3 py-1 text-xs font-medium text-xp-green transition-colors hover:bg-xp-green/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
                    >
                      {t('home.thisTime')}
                    </button>
                    <button
                      onClick={() => handleApproval(tc.id, 'allow_always')}
                      className="rounded bg-xp-fill px-3 py-1 text-xs font-medium text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
                    >
                      {t('home.always')}
                    </button>
                    <button
                      onClick={() => handleApproval(tc.id, 'deny_always')}
                      className="rounded border border-xp-border bg-xp-surface px-3 py-1 text-xs text-xp-text transition-colors hover:bg-xp-surface-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
                    >
                      {t('home.never')}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Input area - pinned at bottom */}
        <div className="flex-shrink-0 border-t border-xp-border p-4">
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <input
                type="text"
                value={aiInput}
                onChange={(e) => setAiInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleAiSend();
                  }
                }}
                placeholder={t('home.askAnything')}
                disabled={aiRunning}
                className="w-full rounded-lg border border-xp-border bg-xp-field py-2.5 pl-4 pr-20 text-sm text-xp-text placeholder-xp-text-muted transition-colors focus:border-xp-focus focus:outline-none focus:ring-1 focus:ring-xp-focus disabled:opacity-50"
              />
              <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
                {aiRunning ? (
                  <button
                    onClick={() => AgentService.cancelSession()}
                    className="rounded-md bg-xp-error/20 px-2.5 py-1 text-xs text-xp-error transition-colors hover:bg-xp-error/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
                  >
                    {t('home.stop')}
                  </button>
                ) : (
                  <button
                    onClick={handleAiSend}
                    disabled={!aiInput.trim()}
                    className="rounded-md bg-xp-fill px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-xp-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus disabled:opacity-30"
                  >
                    {t('home.send')}
                  </button>
                )}
              </div>
            </div>
          </div>
          {aiMessages.length === 0 && (
            <div className="mt-2.5 flex gap-2">
              {[
                t('home.suggestionListRecent'),
                t('home.suggestionOrganize'),
                t('home.suggestionLargeFiles'),
              ].map((suggestion) => (
                <button
                  key={suggestion}
                  onClick={() => {
                    setAiInput(suggestion);
                  }}
                  className="rounded-md border border-xp-border bg-xp-surface px-2.5 py-1 text-xs text-xp-text-secondary transition-colors hover:border-xp-border-light hover:bg-xp-surface-light hover:text-xp-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-xp-focus"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default HomeAgentChat;
