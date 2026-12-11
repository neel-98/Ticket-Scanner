import { Component, createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Monitor, Moon, Sun, X } from 'lucide-react';
import { useTheme, type ThemePreference } from '../lib/theme';

export const themeOptions: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

/** Compact light / dark / system switch. */
export function ThemeSwitch({ className = '' }: { className?: string }) {
  const { preference, setPreference } = useTheme();
  return <div className={`theme-switch ${className}`} role="radiogroup" aria-label="Theme">
    {themeOptions.map(({ value, label, icon: Icon }) => <button key={value} type="button" role="radio" aria-checked={preference === value}
      title={`${label} theme`} aria-label={`${label} theme`} className={preference === value ? 'selected' : ''} onClick={() => setPreference(value)}><Icon size={15}/></button>)}
  </div>;
}

export function Logo() {
  return <span className="logo"><span className="logo-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6Z"/><path d="m9 12 2 2 4-4"/></svg></span>Entrydesk</span>;
}

/** Accessible dialog: closes on Escape and backdrop click (unless busy), and focuses its first control. */
export function Modal({ title, onClose, busy = false, children, className = '', description }: {
  title: ReactNode; onClose: () => void; busy?: boolean; children: ReactNode; className?: string; description?: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const close = useRef(onClose); close.current = onClose;
  const locked = useRef(busy); locked.current = busy;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // An explicitly marked control wins, so phones don't open the keyboard for an optional field.
    const target = ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? ref.current?.querySelector<HTMLElement>('input:not([disabled]), select, textarea') ?? ref.current;
    target?.focus();
    // A disabled control can't take focus; keep it inside the dialog regardless.
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !locked.current) close.current(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('modal-open'); previous?.focus?.(); };
  }, []);
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <section ref={ref} tabIndex={-1} className={`modal ${className}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <header className="modal-header"><h2 id="modal-title">{title}</h2><button className="icon-button" disabled={busy} aria-label="Close" onClick={onClose}><X size={18}/></button></header>
      {description && <div className="modal-description">{description}</div>}
      {children}
    </section>
  </div>;
}

interface ConfirmOptions { title: string; body: ReactNode; confirmLabel: string; danger?: boolean }
const ConfirmContext = createContext<(options: ConfirmOptions) => Promise<boolean>>(async () => false);
/** Promise-based replacement for window.confirm, styled like the rest of the app. */
export const useConfirm = () => useContext(ConfirmContext);
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>(resolve => setRequest({ ...options, resolve })), []);
  const finish = (ok: boolean) => { request?.resolve(ok); setRequest(null); };
  return <ConfirmContext.Provider value={confirm}>
    {children}
    {request && <Modal title={request.title} onClose={() => finish(false)} className="confirm-modal">
      <div className="modal-body">{request.body}</div>
      <div className="modal-actions"><button className="button secondary" onClick={() => finish(false)}>Cancel</button><button data-autofocus className={`button ${request.danger ? 'danger-solid' : 'primary'}`} onClick={() => finish(true)}>{request.confirmLabel}</button></div>
    </Modal>}
  </ConfirmContext.Provider>;
}

export function EmptyState({ icon, title, children, action }: { icon: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon">{icon}</span><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}

/** "Sat, 24 Oct 2026" for a date-only value, without timezone drift. */
export function formatDate(value: string, style: 'long' | 'short' = 'long') {
  return new Date(value + 'T12:00:00').toLocaleDateString(undefined, style === 'long'
    ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Keeps one broken screen from blanking the whole app, and offers a way back. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(error); }
  componentDidUpdate(previous: { resetKey?: string }) {
    // Navigating elsewhere clears the error.
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <EmptyState icon={<AlertTriangle size={26}/>} title="Something went wrong"
      action={<button className="button secondary" onClick={() => window.location.reload()}>Reload page</button>}>
      This page hit an unexpected error. Reloading usually fixes it. If it keeps happening, let your administrator know.
    </EmptyState>;
  }
}
