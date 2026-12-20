import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  ExternalLink,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  User,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type {
  AgentLogItem,
  ChatMessageItem,
  ChatSessionItem,
  StructuredAssistantData,
} from '../types/platform.ts';
import { formatTimestamp } from '../utils/formatters.ts';
import { GrowthLineChart, PnlBarChart } from './Charts.tsx';

const SUGGESTED_QUESTIONS = [
  'How much have we invested?',
  "What is today's profit?",
  'Show our TCS investment.',
  'Which stock generated the highest profit?',
  'Which stocks are currently making losses?',
  "Summarize today's financial news.",
  'Show news related to our investments.',
  'How has our portfolio performed this month?',
  "Compare this month's performance with last month.",
  'Generate a company investment report.',
];

export function AssistantModule({ baseCurrency }: { baseCurrency: string }) {
  const [sessions, setSessions] = useState<ChatSessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [statusLine, setStatusLine] = useState('');
  const [streamingText, setStreamingText] = useState('');
  const [showLogs, setShowLogs] = useState(false);
  const [agentLogs, setAgentLogs] = useState<AgentLogItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadSessions = async () => {
    try {
      const res = await authFetch('/api/ai/sessions');
      if (res.ok) {
        const data = (await res.json()) as { sessions: ChatSessionItem[] };
        setSessions(data.sessions ?? []);
      }
    } catch {
      // Ignore
    }
  };

  const loadAgentLogs = async () => {
    try {
      const res = await authFetch('/api/ai/logs');
      if (res.ok) {
        const data = (await res.json()) as { logs: AgentLogItem[] };
        setAgentLogs(data.logs ?? []);
      }
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    loadSessions();
  }, []);

  useEffect(() => {
    if (showLogs) loadAgentLogs();
  }, [showLogs]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText]);

  const openSession = async (sessionId: number) => {
    setActiveSessionId(sessionId);
    setError(null);
    try {
      const res = await authFetch(`/api/ai/sessions/${sessionId}`);
      if (res.ok) {
        const data = (await res.json()) as { messages: ChatMessageItem[] };
        setMessages(data.messages ?? []);
      }
    } catch {
      setError('Failed to load conversation history.');
    }
  };

  const startNewConversation = () => {
    setActiveSessionId(null);
    setMessages([]);
    setStreamingText('');
    setStatusLine('');
    setError(null);
  };

  const sendMessage = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || streaming) return;

    setInput('');
    setError(null);
    setStreaming(true);
    setStreamingText('');
    setStatusLine('Coordinator Agent initializing...');

    const optimisticUser: ChatMessageItem = {
      id: Date.now(),
      sessionId: activeSessionId ?? 0,
      role: 'user',
      content: trimmed,
      structuredData: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    let accumulated = '';
    let latestStructured: StructuredAssistantData | null = null;
    let resolvedSessionId = activeSessionId;

    try {
      const res = await authFetch('/api/ai/chat/stream', {
        method: 'POST',
        body: JSON.stringify({
          message: trimmed,
          sessionId: activeSessionId ?? undefined,
        }),
      });

      if (!res.ok || !res.body) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'AI Assistant request failed.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const parts = buffer.split('\n\n');
        buffer = parts.pop() ?? '';

        for (const chunk of parts) {
          const eventMatch = chunk.match(/^event:\s*(.+)$/m);
          const dataMatch = chunk.match(/^data:\s*(.+)$/m);
          if (!eventMatch || !dataMatch) continue;

          const eventType = eventMatch[1].trim();
          const payload = JSON.parse(dataMatch[1]) as Record<string, unknown>;

          if (eventType === 'status' && typeof payload.status === 'string') {
            setStatusLine(payload.status);
          } else if (eventType === 'delta' && typeof payload.text === 'string') {
            accumulated += payload.text;
            setStreamingText(accumulated);
          } else if (eventType === 'structured') {
            if (typeof payload.sessionId === 'number') {
              resolvedSessionId = payload.sessionId;
              setActiveSessionId(payload.sessionId);
            }
            latestStructured = (payload.structuredData as StructuredAssistantData) ?? null;
          } else if (eventType === 'error' && typeof payload.error === 'string') {
            throw new Error(payload.error);
          }
        }
      }

      const assistantMsg: ChatMessageItem = {
        id: Date.now() + 1,
        sessionId: resolvedSessionId ?? 0,
        role: 'assistant',
        content: accumulated || 'Completed analysis.',
        structuredData: latestStructured,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
      setStreamingText('');
      setStatusLine('');
      await loadSessions();
      if (showLogs) await loadAgentLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Orchestrator.');
      setStreamingText('');
      setStatusLine('');
    } finally {
      setStreaming(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:h-[calc(100vh-140px)]">
      {/* Conversation History Sidebar */}
      <aside className="lg:col-span-3 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 p-4 space-y-3">
          <button
            type="button"
            onClick={startNewConversation}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
          >
            <MessageSquarePlus className="h-4 w-4" />
            <span>New Conversation</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
              showLogs
                ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>{showLogs ? 'Back to Chat' : 'Agent Tool Logs'}</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-2">
          {sessions.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-400">
              No saved conversations yet.
            </div>
          ) : (
            sessions.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setShowLogs(false);
                  openSession(s.id);
                }}
                className={`w-full rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  activeSessionId === s.id && !showLogs
                    ? 'bg-indigo-50 text-indigo-900'
                    : 'hover:bg-slate-50 text-slate-700'
                }`}
              >
                <div className="truncate text-xs font-medium">{s.title}</div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  {formatTimestamp(s.updatedAt)}
                </div>
              </button>
            ))
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-[11px] text-slate-500 flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
          <span>Read-only tools · Grounded in live DB</span>
        </div>
      </aside>

      {/* Main Chat / Agent Logs Viewport */}
      <section className="lg:col-span-9 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
        {showLogs ? (
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Multi-Agent Tool Execution Log
              </h2>
              <p className="text-xs text-slate-500">
                Audited Coordinator routing and validated read-only MCP tool invocations
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2.5 font-medium">Timestamp</th>
                    <th className="pb-2.5 font-medium">Agent</th>
                    <th className="pb-2.5 font-medium">Tool</th>
                    <th className="pb-2.5 font-medium">Status</th>
                    <th className="pb-2.5 font-medium text-right">Latency</th>
                    <th className="pb-2.5 font-medium">Intent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {agentLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 font-mono-num text-slate-500">
                        {formatTimestamp(log.createdAt)}
                      </td>
                      <td className="py-2.5 font-medium text-indigo-700">{log.routedAgent}</td>
                      <td className="py-2.5 font-mono-num text-slate-800">{log.toolName}</td>
                      <td
                        className={`py-2.5 font-semibold ${
                          log.status === 'SUCCESS'
                            ? 'text-emerald-600'
                            : log.status === 'BLOCKED'
                              ? 'text-amber-700'
                              : 'text-red-600'
                        }`}
                      >
                        {log.status}
                      </td>
                      <td className="py-2.5 text-right font-mono-num text-slate-600">
                        {log.latencyMs}ms
                      </td>
                      <td className="py-2.5 text-slate-500 max-w-[240px] truncate">
                        {log.coordinatorIntent}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <>
            {/* Messages Feed */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {messages.length === 0 && !streaming && (
                <div className="mx-auto max-w-2xl py-6 space-y-6">
                  <div className="space-y-2">
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      Multi-Agent Financial Intelligence Assistant
                    </h2>
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Ask questions about company holdings, daily/monthly P&amp;L, stock
                      performance, or financial news. The Coordinator Agent routes queries to
                      specialist Portfolio, News, Market Analysis, and Performance agents using
                      verified backend tools.
                    </p>
                  </div>

                  <div>
                    <div className="mb-2.5 text-xs font-semibold text-slate-700">
                      Suggested Executive Queries
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {SUGGESTED_QUESTIONS.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => sendMessage(q)}
                          className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/40 hover:text-indigo-700 transition-colors cursor-pointer"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div key={msg.id} className="space-y-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                        msg.role === 'user'
                          ? 'bg-slate-900 text-white'
                          : 'bg-indigo-50 text-indigo-600 border border-indigo-100'
                      }`}
                    >
                      {msg.role === 'user' ? (
                        <User className="h-4 w-4" />
                      ) : (
                        <Bot className="h-4 w-4" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-slate-900">
                          {msg.role === 'user' ? 'You' : 'Coordinator Agent'}
                        </span>
                        {msg.structuredData?.agentsUsed &&
                          msg.structuredData.agentsUsed.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-indigo-600">
                                {msg.structuredData.agentsUsed.join(' · ')}
                              </span>
                            </>
                          )}
                      </div>

                      <div className="whitespace-pre-wrap text-sm text-slate-800 leading-relaxed">
                        {msg.content}
                      </div>

                      {/* Embedded Financial Tables */}
                      {msg.structuredData?.tables?.map((tbl, tIdx) => (
                        <div
                          key={tIdx}
                          className="rounded-lg border border-slate-200 overflow-hidden"
                        >
                          <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-800">
                            {tbl.title}
                          </div>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="border-b border-slate-200 text-slate-500">
                                  {tbl.columns.map((c) => (
                                    <th key={c} className="px-3 py-2 font-medium">
                                      {c}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {tbl.rows.map((row, rIdx) => (
                                  <tr key={rIdx}>
                                    {row.map((cell, cIdx) => (
                                      <td
                                        key={cIdx}
                                        className="px-3 py-2 font-mono-num text-slate-800"
                                      >
                                        {String(cell)}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ))}

                      {/* Embedded Charts */}
                      {msg.structuredData?.charts?.map((chart, cIdx) => (
                        <div key={cIdx} className="rounded-lg border border-slate-200 p-4">
                          <div className="mb-2 text-xs font-semibold text-slate-800">
                            {chart.title}
                          </div>
                          {chart.type === 'line' ? (
                            <GrowthLineChart
                              height={180}
                              currency={baseCurrency}
                              data={chart.data.map((d) => ({
                                date: d.label,
                                marketValue: d.value,
                                investedAmount: d.secondary ?? d.value,
                              }))}
                            />
                          ) : (
                            <PnlBarChart
                              height={180}
                              currency={baseCurrency}
                              data={chart.data.map((d) => ({
                                label: d.label,
                                value: d.value,
                              }))}
                            />
                          )}
                        </div>
                      ))}

                      {/* Verified News Citations */}
                      {msg.structuredData?.sources && msg.structuredData.sources.length > 0 && (
                        <div className="border-t border-slate-100 pt-2 space-y-1">
                          <div className="text-[11px] font-semibold text-slate-500">
                            Verified Sources
                          </div>
                          {msg.structuredData.sources.map((src, sIdx) => (
                            <a
                              key={sIdx}
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center gap-1.5 text-xs text-indigo-600 hover:text-indigo-700"
                            >
                              <ExternalLink className="h-3 w-3 shrink-0" />
                              <span className="truncate">
                                {src.sourceName}: {src.title}
                              </span>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {/* Active Streaming Indicator */}
              {streaming && (
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100">
                    <Bot className="h-4 w-4" />
                  </div>
                  <div className="flex-1 space-y-2">
                    <div className="text-xs font-medium text-indigo-600">
                      {statusLine || 'Executing agent workflow...'}
                    </div>
                    {streamingText && (
                      <div className="whitespace-pre-wrap text-sm text-slate-800 leading-relaxed">
                        {streamingText}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(input);
              }}
              className="border-t border-slate-200 bg-slate-50/60 p-4"
            >
              <div className="flex items-center gap-2.5">
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  disabled={streaming}
                  placeholder="Ask about portfolio value, TCS position, daily P&L, or generate an executive report..."
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={streaming || !input.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>Ask AI</span>
                </button>
              </div>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
