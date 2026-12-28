import { Component, lazy, ReactNode, Suspense, useRef, useState } from 'react';
import { GitBranch } from 'lucide-react';
import './assistant-bot.css';

const Chat = lazy(() => import('./AssistantChat'));

// A missing lazy chunk after a frontend deploy must not unmount the dashboard.
class ChatBoundary extends Component<{ children: ReactNode; open: boolean; close: () => void }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.open) return null;
    return (
      <div role="alert" className="fixed bottom-5 right-5 z-30 max-w-[85vw] rounded-xl bg-[#0d3824] p-4 text-sm text-white">
        Chat couldn’t load. Refresh the page to try again.
        <button className="ml-3 underline" onClick={this.props.close}>Dismiss</button>
      </div>
    );
  }
}

export function Bot() {
  return (
    <span className="gt-robot" aria-hidden="true">
      <span className="gt-shadow" />
      <span className="gt-hover">
        <span className="gt-body"><GitBranch strokeWidth={3} /></span>
        <span className="gt-head">
          <span className="gt-antenna" />
          <span className="gt-visor"><span className="gt-eyes" /><span className="gt-smile" /></span>
        </span>
      </span>
    </span>
  );
}

export function Assistant({ studentId, onSelect }: { studentId: number | null; onSelect: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
  }
  return (
    <aside aria-label="GitTrack assistant">
      <button ref={launcher} type="button" className="gt-launcher group" hidden={open}
        aria-label="Open GitTrack assistant" aria-expanded={open} aria-haspopup="dialog"
        onClick={() => { setOpen(true); setVisited(true); }}>
        <span className="absolute right-full top-1/2 mr-2 -translate-y-1/2 whitespace-nowrap rounded-xl bg-[#0d3824] px-3 py-2 text-sm font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 pointer-events-none">
          Ask GitTrack
        </span>
        <Bot />
      </button>
      {visited && (
        <ChatBoundary open={open} close={close}>
          <Suspense fallback={open && <button onClick={close} className="fixed bottom-5 right-5 z-30 rounded-xl bg-[#0d3824] px-4 py-3 text-white">Opening chat…</button>}>
            <Chat open={open} onClose={close} studentId={studentId} onSelect={id => { close(); onSelect(id); }} />
          </Suspense>
        </ChatBoundary>
      )}
    </aside>
  );
}
