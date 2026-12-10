import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes } from 'react-router';
import { ArrowUpRight, CalendarDays, ChevronRight, LogOut, Mail, ScanLine, ShieldCheck, Ticket } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { supabase, authLinkError, authLinkType, listMyInvites, message } from '../lib/supabase';
import type { Profile } from '../types';
import { AppContext } from './context';
import { Dashboard } from '../features/Dashboard';
import { ImportWizard } from '../features/ImportWizard';
import { EventPage } from '../features/EventPage';
import { Invites } from '../features/Invites';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(!supabase);
  const [error, setError] = useState('');
  const [demo, setDemo] = useState(false);
  // Arriving from an invitation or password-reset email: a password must be chosen before continuing.
  const [passwordPrompt, setPasswordPrompt] = useState<'invite' | 'recovery' | null>(authLinkType === 'invite' || authLinkType === 'recovery' ? authLinkType : null);
  const [inviteCount, setInviteCount] = useState(0);
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const load = async (next: Session | null) => {
      if (!active) return;
      setSession(next); setProfile(null); setReady(false); setError('');
      if (next) {
        // Accounts need no profile row. One exists only for administrators and disabled accounts.
        const { data, error } = await supabase!.from('staff_profiles').select('role, active').eq('user_id', next.user.id).maybeSingle();
        if (!active) return;
        if (error) setError('Unable to load your account. ' + message(error));
        else if (data && !data.active) setError('This account has been disabled. Contact the administrator.');
        else setProfile({ user_id: next.user.id, email: next.user.email ?? '', admin: data?.role === 'organiser' });
      }
      if (active) setReady(true);
    };
    supabase.auth.getSession().then(({ data, error }) => {
      if (error && active) { setError(message(error)); setReady(true); }
      else void load(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') { if (active) setSession(next); return; }
      if (event === 'PASSWORD_RECOVERY' && active) setPasswordPrompt('recovery');
      // Schedule data access outside the auth callback lock.
      setTimeout(() => { void load(next); }, 0);
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);
  const userId = profile?.user_id;
  const refreshInvites = useCallback(async () => {
    if (!userId) { setInviteCount(0); return; }
    // The badge is a convenience; the Invitations page reports its own loading errors.
    try { setInviteCount((await listMyInvites()).length); } catch { /* keep the last known count */ }
  }, [userId]);
  useEffect(() => { void refreshInvites(); }, [refreshInvites]);
  const signOut = async () => {
    if (demo) { setDemo(false); return; }
    const result = await supabase!.auth.signOut();
    if (result.error) setError(message(result.error));
  };
  if (!ready) return <div className="loading-page">Opening your check-in desk…</div>;
  if (!demo && session && profile && passwordPrompt) return <SetPassword kind={passwordPrompt} email={profile.email} onDone={() => setPasswordPrompt(null)} onSignOut={signOut} />;
  if (!demo && (!session || !profile)) return <Auth error={error || (session || !authLinkError ? '' : `That email link didn’t work: ${authLinkError}. Request a new one below.`)} signedIn={!!session} onDemo={() => setDemo(true)} onSignOut={signOut} />;
  const current = demo ? { user_id: 'preview', email: '', admin: false } : profile!;
  return <AppContext.Provider value={{ profile: current, demo, inviteCount: demo ? 0 : inviteCount, refreshInvites }}>
    <div className="shell">
      <aside className="sidebar">
        <Link to="/" className="brand"><span className="brand-icon"><Ticket size={22} /></span>entrydesk<span className="brand-dot">.</span></Link>
        <div className="workspace-label">YOUR WORKSPACE</div>
        <NavLink to="/" className={() => `nav-item${window.location.pathname.startsWith('/invites') ? '' : ' active'}`}><CalendarDays size={19} /> Events <ChevronRight size={16} /></NavLink>
        {!demo && <NavLink to="/invites" className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}><Mail size={19} /> Invitations {inviteCount > 0 ? <span className="nav-badge" aria-label={`${inviteCount} pending`}>{inviteCount}</span> : <ChevronRight size={16} />}</NavLink>}
        <div className="sidebar-note"><ShieldCheck size={23}/><strong>A smoother welcome.</strong><p>Every guest accounted for.<br/>Every check-in confirmed.</p></div>
        <div className="sidebar-user"><span className="avatar">{demo ? 'P' : session?.user.email?.charAt(0).toUpperCase()}</span><div><strong>{demo ? 'Preview workspace' : session?.user.email}</strong><small>{demo ? 'Sample data' : current.admin ? 'Administrator' : 'Signed in'}</small></div><button className="icon-button" onClick={signOut} aria-label="Sign out"><LogOut size={18}/></button></div>
      </aside>
      <div className="main-wrap">
        <header className="topbar"><span><span className="online-dot"/> {demo ? 'Preview workspace' : 'Connected workspace'}</span><span className="topbar-right">Event check-in, simplified <ScanLine size={17}/></span></header>
        {demo && <div className="demo-banner">Preview mode · Sample data only. Attendance changes are disabled until Supabase is connected.<button onClick={() => setDemo(false)}>Exit preview <ArrowUpRight size={14}/></button></div>}
        {error && <div className="alert error">{error}</div>}
        <main><Routes><Route path="/" element={<Dashboard/>}/><Route path="/events/new" element={<ImportWizard/>}/><Route path="/events/:eventId" element={<EventPage/>}/><Route path="/invites" element={demo ? <Navigate to="/" replace/> : <Invites/>}/><Route path="*" element={<Navigate to="/" replace/>}/></Routes></main>
        <footer>ENTRYDESK <span>Make a great first impression.</span></footer>
      </div>
    </div>
  </AppContext.Provider>;
}

function Auth({ error: outerError, signedIn, onDemo, onSignOut }: { error: string; signedIn: boolean; onDemo: () => void; onSignOut: () => void }) {
  // Invitation links carry the invited address, so the right account gets created.
  const [invitedEmail] = useState(() => new URLSearchParams(window.location.search).get('email')?.trim() ?? '');
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset'>(invitedEmail ? 'signup' : 'signin');
  const [email, setEmail] = useState(invitedEmail); const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const signup = mode === 'signup'; const reset = mode === 'reset';
  const switchMode = (next: 'signin' | 'signup' | 'reset') => { setMode(next); setError(''); setNotice(''); setPassword(''); setConfirm(''); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setNotice('');
    if (signup && password !== confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      if (reset) {
        const { error } = await supabase!.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/` });
        if (error) throw error;
        // Same message whether or not the address has an account.
        switchMode('signin'); setNotice(`If ${email} has an account, a password reset link is on its way. Open it to choose a new password.`);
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
      else if (!data.session) { switchMode('signin'); setNotice(`Almost there. We sent a confirmation link to ${email}. Open it, then sign in here.`); }
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  return <div className="login-page">
    <section className="login-story"><div className="brand"><span className="brand-icon"><Ticket/></span>entrydesk.</div><div><span className="eyebrow">WELCOME THEM WELL</span><h1>Great events start<br/>at the door.</h1><p>A calm, reliable check-in desk.<br/>For your guests. For your team.</p><div className="story-ticket"><ScanLine size={50}/><div><strong>One scan. A warm welcome.</strong><small>Simple event check-in, from any phone.</small></div></div></div><small>BUILT FOR THE PEOPLE BEHIND THE EVENT</small></section>
    <section className="login-form">
      <span className="eyebrow">YOUR CHECK-IN DESK</span>
      <h2>{signup ? 'Create your account.' : reset ? 'Reset your password.' : 'Welcome back.'}</h2>
      <p className="muted">{signup ? 'Run your own events, or join a team that invited you.' : reset ? 'Enter your email and we’ll send you a link to choose a new password.' : 'Sign in to manage your events and welcome your guests.'}</p>
      {invitedEmail && !signedIn && <div className="alert success">You’ve been invited to help with check-in. {signup ? 'Create an account' : 'Sign in'} with <strong>{invitedEmail}</strong> to see the invitation.</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}
      {(error || outerError) && <div className="alert error" role="alert">{error || outerError}</div>}
      {!supabase ? <div className="setup-box"><strong>Your workspace is ready to connect.</strong><p>Add the Supabase project URL and publishable key to <code>.env.local</code>, then restart the app. See README.md for setup.</p></div>
        : signedIn ? <button className="button" onClick={onSignOut}>Sign out and try again</button>
        : <form onSubmit={submit}>
          <label>Email address<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@organisation.com"/></label>
          {!reset && <label>Password<input type="password" autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 8 : undefined} value={password} onChange={e => setPassword(e.target.value)}/>{signup && <small>At least 8 characters.</small>}</label>}
          {signup && <label>Confirm password<input type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)}/></label>}
          <button className="button primary full" disabled={busy}>{busy ? (signup ? 'Creating account…' : reset ? 'Sending link…' : 'Signing in…') : signup ? 'Create account' : reset ? 'Send reset link' : 'Sign in'} <ArrowUpRight size={18}/></button>
          {mode === 'signin' && <p className="small muted auth-switch"><button type="button" className="link-button" onClick={() => switchMode('reset')}>Forgot your password?</button></p>}
          <p className="small muted auth-switch">{mode === 'signin' ? 'New to Entrydesk?' : signup ? 'Already have an account?' : 'Remembered it?'} <button type="button" className="link-button" onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}>{mode === 'signin' ? 'Create an account' : 'Sign in'}</button></p>
        </form>}
      <button className="button secondary full" onClick={onDemo}>Explore the app preview <ChevronRight size={18}/></button>
      <div className="login-security"><ShieldCheck size={16}/> Your events stay private to you and the staff you invite.</div>
    </section>
  </div>;
}

/** Shown after opening an invitation or password-reset email, which signs the user in without a password. */
function SetPassword({ kind, email, onDone, onSignOut }: { kind: 'invite' | 'recovery'; email: string; onDone: () => void; onSignOut: () => void }) {
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      const { error } = await supabase!.auth.updateUser({ password });
      if (error) throw error;
      onDone();
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  };
  return <div className="login-page">
    <section className="login-story"><div className="brand"><span className="brand-icon"><Ticket/></span>entrydesk.</div><div><span className="eyebrow">WELCOME THEM WELL</span><h1>Great events start<br/>at the door.</h1><p>A calm, reliable check-in desk.<br/>For your guests. For your team.</p></div><small>BUILT FOR THE PEOPLE BEHIND THE EVENT</small></section>
    <section className="login-form">
      <span className="eyebrow">{kind === 'invite' ? 'YOU’RE INVITED' : 'ALMOST DONE'}</span>
      <h2>{kind === 'invite' ? 'Choose a password.' : 'Choose a new password.'}</h2>
      <p className="muted">{kind === 'invite' ? <>Your account for <strong>{email}</strong> is ready. Set a password so you can sign in again, then accept your invitation.</> : <>Set a new password for <strong>{email}</strong>.</>}</p>
      {error && <div className="alert error" role="alert">{error}</div>}
      <form onSubmit={save}>
        <label>New password<input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)}/><small>At least 8 characters.</small></label>
        <label>Confirm password<input type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)}/></label>
        <button className="button primary full" disabled={busy}>{busy ? 'Saving…' : 'Save password and continue'} <ArrowUpRight size={18}/></button>
      </form>
      <p className="small muted auth-switch"><button type="button" className="link-button" onClick={onSignOut}>Sign out instead</button></p>
    </section>
  </div>;
}
