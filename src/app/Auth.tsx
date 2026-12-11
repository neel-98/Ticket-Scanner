import { useState } from 'react';
import { ArrowRight, Check, Mail, ScanLine, Users } from 'lucide-react';
import { supabase, message } from '../lib/supabase';
import { Logo, ThemeSwitch } from '../components/ui';

function AuthLayout({ children }: { children: React.ReactNode }) {
  return <div className="auth-page">
    <aside className="auth-aside">
      <Logo/>
      <div>
        <h1>Check-in for events, from any phone.</h1>
        <ul className="auth-features">
          <li><span><Users size={18}/></span><div><strong>Bring your guest list</strong><p>Import from Excel or CSV and keep using the QR codes you already sent.</p></div></li>
          <li><span><ScanLine size={18}/></span><div><strong>Scan at the door</strong><p>Every check-in is confirmed by the server, so a ticket can only be used once.</p></div></li>
          <li><span><Mail size={18}/></span><div><strong>Invite your team</strong><p>Add door staff by email. They see your event and nothing else.</p></div></li>
        </ul>
      </div>
      <small>© {new Date().getFullYear()} Entrydesk</small>
    </aside>
    <main className="auth-main">
      <div className="auth-top"><span className="auth-mobile-logo"><Logo/></span><ThemeSwitch/></div>
      <div className="auth-card">{children}</div>
    </main>
  </div>;
}

type Mode = 'signin' | 'signup' | 'reset';
export function Auth({ error: outerError, signedIn, onSignOut }: { error: string; signedIn: boolean; onSignOut: () => void }) {
  // Invitation links carry the invited address, so the right account gets created.
  const [invitedEmail] = useState(() => new URLSearchParams(window.location.search).get('email')?.trim() ?? '');
  const [mode, setMode] = useState<Mode>(invitedEmail ? 'signup' : 'signin');
  const [email, setEmail] = useState(invitedEmail); const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const signup = mode === 'signup'; const reset = mode === 'reset';
  const switchMode = (next: Mode) => { setMode(next); setError(''); setNotice(''); setPassword(''); setConfirm(''); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setNotice('');
    if (signup && password !== confirm) { setError('The passwords don’t match.'); return; }
    setBusy(true);
    try {
      if (reset) {
        const { error } = await supabase!.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/` });
        if (error) throw error;
        // Same message whether or not the address has an account.
        switchMode('signin'); setNotice(`If ${email} has an account, we’ve sent it a link to reset the password.`);
        return;
      }
      if (!signup) {
        const { error } = await supabase!.auth.signInWithPassword({ email, password });
        if (error) throw error;
        return;
      }
      const { data, error } = await supabase!.auth.signUp({ email, password, options: { emailRedirectTo: `${window.location.origin}/invites` } });
      if (error) throw error;
      // With email confirmation on, Supabase answers an already-registered address with a user that has no identities.
      if (data.user && data.user.identities?.length === 0) { switchMode('signin'); setNotice('That email already has an account. Sign in instead.'); }
      else if (!data.session) { switchMode('signin'); setNotice(`Check your inbox. We sent a confirmation link to ${email}. Open it, then sign in here.`); }
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  const heading = signup ? 'Create your account' : reset ? 'Reset your password' : 'Sign in';
  const intro = signup ? 'Free to start. Create events or join a team that invited you.' : reset ? 'Enter your email and we’ll send you a reset link.' : 'Welcome back. Sign in to continue.';
  return <AuthLayout>
    <h2>{heading}</h2>
    <p className="muted">{intro}</p>
    {invitedEmail && !signedIn && <div className="alert info"><span>You’ve been invited to help with check-in. {signup ? 'Create an account' : 'Sign in'} with <strong>{invitedEmail}</strong> to accept.</span></div>}
    {notice && <div className="alert success" role="status">{notice}</div>}
    {(error || outerError) && <div className="alert error" role="alert">{error || outerError}</div>}
    {signedIn ? <button className="button secondary full" onClick={onSignOut}>Sign out and try again</button>
      : <form onSubmit={submit} className="form-stack">
        <label className="field"><span>Email</span><input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" autoFocus={!invitedEmail}/></label>
        {!reset && <label className="field"><span className="field-row">Password{mode === 'signin' && <button type="button" className="link-button" onClick={() => switchMode('reset')}>Forgot password?</button>}</span>
          <input type="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)} autoFocus={!!invitedEmail}/>
          {signup && <small>At least 8 characters.</small>}</label>}
        {signup && <label className="field"><span>Confirm password</span><input type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)}/></label>}
        <button className="button primary full" disabled={busy}>{busy ? <><span className="spinner small"/>{signup ? 'Creating account…' : reset ? 'Sending…' : 'Signing in…'}</> : <>{signup ? 'Create account' : reset ? 'Send reset link' : 'Sign in'}<ArrowRight size={17}/></>}</button>
      </form>}
    {!signedIn && <p className="auth-switch">{mode === 'signin' ? 'New to Entrydesk?' : signup ? 'Already have an account?' : 'Remembered it?'} <button type="button" className="link-button" onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}>{mode === 'signin' ? 'Create an account' : 'Sign in'}</button></p>}
  </AuthLayout>;
}

/** Shown after opening an invitation or password-reset email, which signs the user in without a password. */
export function SetPassword({ kind, email, onDone, onSignOut }: { kind: 'invite' | 'recovery'; email: string; onDone: () => void; onSignOut: () => void }) {
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (password !== confirm) { setError('The passwords don’t match.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase!.auth.updateUser({ password });
      if (error) throw error;
      onDone();
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  return <AuthLayout>
    <h2>{kind === 'invite' ? 'Choose a password' : 'Choose a new password'}</h2>
    <p className="muted">{kind === 'invite' ? <>Your account for <strong>{email}</strong> is ready. Set a password so you can sign in next time.</> : <>Set a new password for <strong>{email}</strong>.</>}</p>
    {error && <div className="alert error" role="alert">{error}</div>}
    <form onSubmit={save} className="form-stack">
      <label className="field"><span>New password</span><input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} autoFocus/><small>At least 8 characters.</small></label>
      <label className="field"><span>Confirm password</span><input type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)}/></label>
      <button className="button primary full" disabled={busy}>{busy ? <><span className="spinner small"/>Saving…</> : <>Save and continue<Check size={17}/></>}</button>
    </form>
    <p className="auth-switch"><button type="button" className="link-button" onClick={onSignOut}>Sign out instead</button></p>
  </AuthLayout>;
}

/** Deployment is missing its Supabase settings. Only a developer or administrator should ever see this. */
export function NotConfigured() {
  return <AuthLayout>
    <h2>Setup required</h2>
    <p className="muted">This deployment isn’t connected to its database yet.</p>
    <div className="alert warning">Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> for the build, then redeploy. Locally, add them to <code>.env.local</code> and restart the dev server. See the README for details.</div>
  </AuthLayout>;
}
