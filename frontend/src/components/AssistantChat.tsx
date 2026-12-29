import { FormEvent, useEffect, useRef, useState } from 'react';
import { ArrowUp, ArrowUpRight, ChartNoAxesCombined, ChevronDown, Clock3, FolderGit2,
  GitPullRequest, LoaderCircle, RotateCcw, Square, TrendingUp, Users, X } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { Bot } from './Assistant';
import { StudentComparison } from './StudentComparison';

type ChatProps = {
  open: boolean;
  onClose: () => void;
  studentId: number | null;
  onSelect: (id: number) => void;
};
type Turn = {
  question: string;
  response?: Awaited<ReturnType<typeof api.ask>>;
  error?: string;
  profile: number | null;
};

const classQuestions = [
  { icon: ChartNoAxesCombined, text: 'Summarize the last 7 days' },
  { icon: FolderGit2, text: 'List open PRs this week' },
  { icon: GitPullRequest, text: 'Who has the most merged PRs this month?' },
  { icon: Clock3, text: 'Who opened no PRs in 14 days?' },
  { icon: TrendingUp, text: 'Who improved most in 7 days?' },
];
const profileQuestions = [
  { icon: Users, text: 'Summarize this student' },
  { icon: FolderGit2, text: 'Show this student’s top repositories' },
  { icon: GitPullRequest, text: 'List this student’s PRs today' },
  { icon: Clock3, text: 'When was this student last synced?' },
];

export default function AssistantChat({ open, onClose, studentId, onSelect }: ChatProps) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [more, setMore] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | null>(null);
  const last = turns.at(-1);
  const expanded = turns.some(turn => turn.response?.comparison);
  const busy = !!last && !last.error && !last.response;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (open && window.innerWidth > 600) input.current?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    const area = log.current;
    if (!open || !area) return;
    const report = area.querySelector('[role="log"] > :last-child');
    if (!turns.length) {
      area.scrollTop = 0;
    } else if (report && !more && report.clientHeight > area.clientHeight - 32) {
      area.scrollTop += report.getBoundingClientRect().top - area.getBoundingClientRect().top - 11;
    } else {
      area.scrollTop = area.scrollHeight;
    }
  }, [turns, open, more]);

  function clear() {
    active.current?.abort();
    active.current = null;
    setTurns([]);
    setMore(false);
    setDraft('');
    input.current?.focus();
  }

  async function ask(question: string) {
    if (!question || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const turn: Turn = { question, profile: studentId };
    const previous = last?.response && last.profile === studentId ? last.question : undefined;
    setTurns(history => [...history.slice(-19), turn]);
    setMore(false);
    const timer = window.setTimeout(() => controller.abort(), 30000);
    let result: Turn;
    try {
      const response = await api.ask(question, studentId, previous, controller.signal);
      result = { ...turn, response };
    } catch (err) {
      const error = controller.signal.aborted ? 'Request stopped. You can try again.'
        : err instanceof ApiError && err.status === 404 ? 'Deploy the updated GitTrack backend to enable chat.'
        : err instanceof ApiError && [429, 502, 503, 504].includes(err.status) ? err.message
        : 'Couldn’t reach the assistant. Please try again.';
      result = { ...turn, error };
    } finally {
      window.clearTimeout(timer);
    }
    if (active.current !== controller) return;
    active.current = null;
    setTurns(history => [...history.slice(0, -1), result]);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    void ask(draft.trim());
    setDraft('');
  }

  if (!open) return null;
  return (
    <section role="dialog" aria-label="Ask GitTrack" onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
      className="fixed bottom-3 right-3 z-[45] flex flex-col overflow-hidden rounded-2xl border border-[#d4e1d7] bg-white text-[#112e22] shadow-[0_16px_60px_-12px_rgba(6,43,32,.3)] sm:bottom-6 sm:right-6"
      style={{ height: expanded ? 'min(860px, calc(100dvh - 48px))' : 'min(612px, calc(100dvh - 48px))',
        width: expanded ? 'min(690px, calc(100vw - 24px))' : 'min(400px, calc(100vw - 24px))' }}>
      <header className="flex items-center gap-3 bg-[#092e20] px-4 py-3 text-white">
        <div className="[&_.gt-robot]:text-[43px]"><Bot /></div>
        <div className="flex-1">
          <h2 className="text-base font-bold tracking-tight">Ask GitTrack</h2>
          <p className="text-xs text-[#b6d8c9]">{studentId ? 'Student profile' : 'Class overview'}</p>
        </div>
        {turns.length > 0 && (
          <button className="rounded-full p-2 hover:bg-white/10" onClick={clear} aria-label="Clear chat" title="Clear chat">
            <RotateCcw size={17} />
          </button>
        )}
        <button className="rounded-full p-2 hover:bg-white/10" onClick={onClose} aria-label="Close chat"><X size={21} /></button>
      </header>

      <div ref={log} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-5">
        {!turns.length && (
          <div className="mb-5">
            <h3 className="text-lg font-bold tracking-tight">Ask about your class</h3>
            <p className="mt-1 text-sm leading-relaxed text-[#52685c]">Use a name or @username. Try <strong>Alex Lee PRs today</strong> or <strong>Alex vs Sam last 7 days</strong>.</p>
          </div>
        )}
        <div role="log" aria-label="Conversation" aria-live="polite" className="space-y-5 text-sm leading-relaxed">
          {turns.map(({ question, response, error }, i) => (
            <div key={i} className="space-y-3 [overflow-wrap:anywhere]">
              <div className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-sm bg-[#10442f] px-4 py-2.5 text-white">{question}</div>
              {response?.comparison ? (
                <StudentComparison data={response.comparison} title={response.answer} onSelect={onSelect} />
              ) : response ? (
                <div>
                  <p className="whitespace-pre-line">{response.answer}</p>
                  {response.choices && (
                    <div className="mt-2 grid gap-1.5">
                      {response.choices.map(choice => (
                        <button key={choice.username} disabled={busy} onClick={() => void ask(choice.question)}
                          className="flex flex-wrap justify-between gap-x-2 rounded-lg border border-[#dce6de] px-3 py-2 text-left hover:bg-[#edf8ef] disabled:opacity-60">
                          <span className="font-medium">{choice.label}</span>
                          <span className="text-[#09623d]">@{choice.username}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {response.rows.length > 0 && (
                    <div className="mt-3 divide-y divide-[#e5ede5] rounded-2xl border border-[#dce6de] bg-white">
                      {response.rows.map((row, index) => (
                        <div key={index} className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-2.5">
                          {row.student_id ? (
                            <button onClick={() => onSelect(row.student_id!)} className="inline-flex max-w-full items-center gap-1 text-left font-semibold text-[#09623d] hover:underline">
                              {row.label} <ArrowUpRight size={14} className="shrink-0" />
                            </button>
                          ) : row.repo && row.number && /^[\w-]+\/[\w.-]+$/.test(row.repo) ? (
                            <a href={`https://github.com/${row.repo}/pull/${row.number}`} target="_blank" rel="noopener noreferrer"
                              className="max-w-full font-semibold text-[#09623d] hover:underline">
                              {row.label} <ArrowUpRight size={14} className="inline" />
                            </a>
                          ) : <span className="font-semibold">{row.label}</span>}
                          <span className="text-xs leading-5 text-[#52685c] tabular-nums">{row.value}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : error ? (
                <div role="alert" className="text-red-800">{error} <button onClick={() => setDraft(question)} className="font-semibold underline">Edit question</button></div>
              ) : <p role="status" className="flex items-center gap-2 text-[#52685c]"><LoaderCircle size={16} className="motion-safe:animate-spin" /> Checking your question…</p>}
            </div>
          ))}
        </div>
        {(!turns.length || more) && (
          <div className="space-y-2">
            <h4 className="pt-2 text-xs font-semibold text-[#52685c]">Quick questions</h4>
            {(studentId ? profileQuestions : classQuestions).map(({ icon: Icon, text }) => (
              <button key={text} onClick={() => void ask(text)}
                className="flex w-full items-center gap-2.5 rounded-xl border border-[#dfe8dd] bg-white px-3 py-3 text-left text-[13px] font-medium transition-colors hover:border-[#8abea4] hover:bg-[#edf8ef]">
                <Icon size={17} className="shrink-0 text-[#14764c]" />
                <span className="flex-1">{text}</span><ArrowUpRight size={15} className="text-[#678877]" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-[#e3e9df] bg-white px-4 pb-3 pt-3">
        {!!turns.length && !busy && (
          <button onClick={() => setMore(!more)} aria-expanded={more} className="mb-2 flex items-center gap-1 text-xs font-semibold text-[#146240]">
            Quick questions <ChevronDown size={14} className={more ? 'rotate-180' : ''} />
          </button>
        )}
        <form onSubmit={submit} className="flex items-center rounded-2xl border border-[#b9cfc1] bg-white p-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-[#239765]/30">
          <input ref={input} aria-label="Ask a question" maxLength={500} autoComplete="off" value={draft}
            onChange={e => setDraft(e.target.value)} placeholder="Ask about GitTrack…"
            className="min-w-0 flex-1 bg-transparent text-base focus-visible:outline-none placeholder:text-[#748379] sm:text-sm" />
          {busy ? (
            <button type="button" aria-label="Stop request" onClick={() => active.current?.abort()} className="rounded-xl bg-[#0d3824] p-2.5 text-white">
              <Square size={17} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" aria-label="Send question" disabled={!draft.trim()} className="rounded-xl bg-[#0d3824] p-2 text-white disabled:bg-[#dfebe2] disabled:text-[#587663]">
              <ArrowUp size={21} />
            </button>
          )}
        </form>
        <p className="mt-2 px-1 text-[11px] leading-4 text-[#5b6c62]">An external service may process your last two questions. Omit private details.</p>
      </div>
    </section>
  );
}
