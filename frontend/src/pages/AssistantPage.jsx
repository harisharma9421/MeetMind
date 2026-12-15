import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, FileText, LoaderCircle, MessageCircle, Plus, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { api, messageOf } from '../api';
import { useWorkspace } from '../context/WorkspaceContext';
import { dateLabel } from '../utils/format';
import { Button } from '../components/ui/Button';
import { Card, PageHeader } from '../components/ui/Card';
import { ErrorState } from '../components/ui/ErrorState';

export function AssistantPage() {
  const { activeWorkspaceId } = useWorkspace();
  const [conversations, setConversations] = useState([]);
  const [conversationId, setConversationId] = useState('');
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef(null);

  async function loadConversations() {
    try {
      const { data } = await api.get('/assistant/conversations');
      setConversations(data.conversations || []);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  useEffect(() => {
    setConversationId('');
    setMessages([]);
    loadConversations();
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, busy]);

  async function selectConversation(id) {
    setConversationId(id);
    setError('');
    try {
      const { data } = await api.get(`/assistant/conversations/${id}`);
      setMessages((data.messages || []).map((m) => ({ ...m, sources: m.sources || [] })));
    } catch (err) {
      setError(messageOf(err));
    }
  }

  function freshConversation() {
    setConversationId('');
    setMessages([]);
    setError('');
  }

  async function send(text = input) {
    const question = text.trim();
    if (!question || busy) return;
    setInput('');
    setError('');
    setMessages((old) => [...old, { id: `pending-${Date.now()}`, role: 'user', message: question }]);
    setBusy(true);
    try {
      const { data } = await api.post('/assistant/chat', {
        message: question,
        conversationId: conversationId || undefined,
      });
      setConversationId(data.conversationId);
      setMessages((data.messages || []).map((m) => ({ ...m, sources: m.sources || [] })));
      await loadConversations();
    } catch (err) {
      setMessages((old) => old.filter((m) => !String(m.id).startsWith('pending-')));
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  const suggestions = [
    'What did we decide in the last meeting?',
    'Show me pending action items',
    'Summarize the latest meeting',
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="MEETING INTELLIGENCE COPILOT"
        title="Ask your meetings anything."
        description="Answers are grounded in your meeting transcripts, summaries, and saved tasks."
        action={
          <Button variant="secondary" onClick={freshConversation}>
            <Plus size={15} /> New conversation
          </Button>
        }
      />

      <ErrorState error={error} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 h-[calc(100vh-240px)] min-h-[480px]">
        {/* Left History Rail */}
        <Card className="lg:col-span-3 p-3 flex flex-col min-h-0">
          <div className="flex items-center justify-between px-2 pb-2.5 border-b border-slate-100">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Recent chats</span>
            <button
              type="button"
              onClick={freshConversation}
              aria-label="New conversation"
              className="w-6 h-6 rounded-md bg-indigo-50 text-indigo-600 flex items-center justify-center hover:bg-indigo-100 cursor-pointer"
            >
              <Plus size={14} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto py-2 space-y-1">
            {conversations.length ? (
              conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => selectConversation(c.id)}
                  className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-left transition-colors cursor-pointer ${
                    conversationId === c.id
                      ? 'bg-indigo-50 text-indigo-700 font-semibold'
                      : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <MessageCircle size={14} className="shrink-0" />
                  <span className="truncate">{c.title}</span>
                </button>
              ))
            ) : (
              <p className="text-xs text-slate-400 px-2 py-4">Your conversations will appear here.</p>
            )}
          </div>
          <div className="pt-2.5 border-t border-slate-100 flex items-center gap-1.5 text-[11px] text-emerald-700 px-1">
            <ShieldCheck size={14} /> Scoped to authorized meetings
          </div>
        </Card>

        {/* Center Chat */}
        <Card className="lg:col-span-9 flex flex-col min-h-0 overflow-hidden">
          <div className="h-14 px-5 border-b border-slate-100 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Sparkles size={16} />
              </span>
              <div>
                <strong className="text-xs font-bold text-slate-900 block">MeetMind Assistant</strong>
                <span className="text-[11px] text-slate-500">Groq + ChromaDB RAG + PostgreSQL tools</span>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-semibold">
              <ShieldCheck size={12} /> Grounded answers
            </span>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length ? (
              <>
                {messages.map((m) => (
                  <div key={m.id} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                    {m.role === 'assistant' && (
                      <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 mt-0.5">
                        <Sparkles size={13} />
                      </span>
                    )}
                    <div className={`max-w-[82%] space-y-2`}>
                      <div
                        className={`rounded-2xl px-4 py-3 text-xs leading-relaxed whitespace-pre-wrap ${
                          m.role === 'user'
                            ? 'bg-indigo-600 text-white rounded-tr-xs'
                            : 'bg-slate-100 text-slate-800 rounded-tl-xs'
                        }`}
                      >
                        {m.message}
                      </div>
                      {m.role === 'assistant' && m.sources?.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mr-1">Sources</span>
                          {m.sources.map((src, idx) => (
                            <Link
                              key={idx}
                              to={`/meeting/${src.meetingId}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200 bg-white hover:border-indigo-300 text-[11px] text-slate-700 transition-colors"
                            >
                              <FileText size={11} className="text-indigo-600" />
                              <span>{src.title || src.meetingTitle} · {dateLabel(src.meetingDate, { month: 'short', day: 'numeric' })}</span>
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {busy && (
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <LoaderCircle size={15} className="animate-spin text-indigo-600" />
                    <span>Searching transcripts and generating grounded answer...</span>
                  </div>
                )}
              </>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto">
                <span className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mb-4">
                  <Sparkles size={22} />
                </span>
                <h2 className="text-base font-bold text-slate-900">Your meeting memory, on demand.</h2>
                <p className="text-xs text-slate-500 mt-1.5 mb-5 leading-relaxed">
                  Ask a question and MeetMind searches your saved transcripts, summaries, and tasks with source links.
                </p>
                <div className="w-full space-y-2">
                  {suggestions.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => send(s)}
                      className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:border-indigo-300 hover:bg-indigo-50/40 text-xs text-slate-700 transition-colors cursor-pointer"
                    >
                      <span>{s}</span>
                      <ArrowRight size={14} className="text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
            className="p-3 border-t border-slate-100 bg-white flex items-center gap-2"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about decisions, tasks, or discussions..."
              maxLength={2000}
              disabled={busy}
              className="flex-1 h-10 px-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
            <Button type="submit" disabled={busy || !input.trim()} aria-label="Send message">
              {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Send size={15} />}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
