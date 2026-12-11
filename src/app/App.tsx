import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router';
import { CalendarDays, LogOut, Mail, Settings as SettingsIcon } from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { supabase, authLinkError, authLinkType, listMyInvites, message } from '../lib/supabase';
import type { Profile } from '../types';
import { AppContext, useApp } from './context';
import { Auth, NotConfigured, SetPassword } from './Auth';
import { ConfirmProvider, ErrorBoundary, Logo, ThemeSwitch } from '../components/ui';
import { Dashboard } from '../features/Dashboard';
import { ImportWizard } from '../features/ImportWizard';
import { EventPage } from '../features/EventPage';
import { Invites } from '../features/Invites';
import { Settings } from '../features/Settings';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(!supabase);
  const [error, setError] = useState('');
  // Arriving from an invitation or password-reset email: a password must be chosen before continuing.
  const [passwordPrompt, setPasswordPrompt] = useState<'invite' | 'recovery' | null>(authLinkType === 'invite' || authLinkType === 'recovery' ? authLinkType : null);
  const [inviteCount, setInviteCount] = useState(0);
  const loadedUser = useRef<string | null>(null);
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const load = async (next: Session | null) => {
      if (!active) return;
      loadedUser.current = null;
      setSession(next); setProfile(null); setInviteCount(0); setReady(false); setError('');
      if (next) {
        // Accounts need no profile row. One exists only to disable an account.
        const { data, error } = await supabase!.from('staff_profiles').select('active').eq('user_id', next.user.id).maybeSingle();
        if (!active) return;
        if (error) setError('We couldn’t load your account. ' + message(error));
        else if (data && !data.active) setError('This account has been disabled.');
        else { loadedUser.current = next.user.id; setProfile({ user_id: next.user.id, email: next.user.email ?? '' }); }
      }
      if (active) setReady(true);
    };
    supabase.auth.getSession().then(({ data, error }) => {
      if (error && active) { setError(message(error)); setReady(true); }
      else void load(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      // Supabase announces the session again whenever the browser tab regains focus. For the account that is
      // already loaded, only the session changes: reloading would reset the page and lose what was typed.
      const sameUser = (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && !!next && next.user.id === loadedUser.current;
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED' || sameUser) { if (active) setSession(next); return; }
      if (event === 'PASSWORD_RECOVERY' && active) setPasswordPrompt('recovery');
      // Schedule data access outside the auth callback lock.
      setTimeout(() => { void load(next); }, 0);
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);
  const userId = profile?.user_id;
  const counting = useRef<Promise<void> | null>(null);
  const refreshInvites = useCallback(() => {
    if (!userId) return Promise.resolve();
    // Focus and visibility events arrive together: share one request between them.
    // The badge is a convenience; the Invitations page reports its own loading errors.
    counting.current ??= listMyInvites().then(list => setInviteCount(list.length), () => { /* keep the last known count */ })
      .finally(() => { counting.current = null; });
    return counting.current;
  }, [userId]);
  const signOut = useCallback(async () => {
    const result = await supabase!.auth.signOut();
    if (result.error) setError(message(result.error));
  }, []);

  if (!supabase) return <NotConfigured/>;
  if (!ready) return <div className="loading-page" role="status"><span className="spinner"/>Loading…</div>;
  if (session && profile && passwordPrompt) return <SetPassword kind={passwordPrompt} email={profile.email} onDone={() => setPasswordPrompt(null)} onSignOut={signOut}/>;
  if (!session || !profile) return <Auth signedIn={!!session} onSignOut={signOut}
    error={error || (session || !authLinkError ? '' : `That email link didn’t work: ${authLinkError}. Request a new one below.`)}/>;
  return <AppContext.Provider value={{ profile, inviteCount, setInviteCount, refreshInvites, signOut }}>
    <ConfirmProvider><Shell>
      <Routes>
        <Route path="/" element={<Dashboard/>}/>
        <Route path="/events/new" element={<ImportWizard/>}/>
        <Route path="/events/:eventId" element={<EventPage/>}/>
        <Route path="/invites" element={<Invites/>}/>
        <Route path="/settings" element={<Settings/>}/>
        <Route path="*" element={<Navigate to="/" replace/>}/>
      </Routes>
    </Shell></ConfirmProvider>
  </AppContext.Provider>;
}

function Shell({ children }: { children: React.ReactNode }) {
  const { profile, inviteCount, refreshInvites, signOut } = useApp();
  const { pathname } = useLocation();
  const section = pathname.startsWith('/invites') ? 'invites' : pathname.startsWith('/settings') ? 'settings' : 'events';
  // Each page starts at the top, as on a full page load.
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  // An invitation can arrive at any time, so recount on every page change and when the user comes back to the tab.
  // The Invitations page loads the list itself and reports the count.
  useEffect(() => { if (section !== 'invites') void refreshInvites(); }, [pathname, section, refreshInvites]);
  useEffect(() => {
    const recount = () => { if (document.visibilityState === 'visible') void refreshInvites(); };
    document.addEventListener('visibilitychange', recount); window.addEventListener('focus', recount);
    return () => { document.removeEventListener('visibilitychange', recount); window.removeEventListener('focus', recount); };
  }, [refreshInvites]);
  const nav = [
    { key: 'events', to: '/', label: 'Events', icon: <CalendarDays size={18}/> },
    { key: 'invites', to: '/invites', label: 'Invitations', icon: <Mail size={18}/>, badge: inviteCount },
    { key: 'settings', to: '/settings', label: 'Settings', icon: <SettingsIcon size={18}/> },
  ];
  return <div className="shell">
    <a className="skip-link" href="#main">Skip to content</a>
    <aside className="sidebar">
      <Link to="/" className="sidebar-logo" aria-label="Entrydesk home"><Logo/></Link>
      <nav className="sidebar-nav" aria-label="Main">
        {nav.map(item => <Link key={item.key} to={item.to} className={`nav-item${section === item.key ? ' active' : ''}`} aria-current={section === item.key ? 'page' : undefined}>
          {item.icon}<span>{item.label}</span>{!!item.badge && <span className="nav-badge" aria-label={`${item.badge} pending`}>{item.badge}</span>}
        </Link>)}
      </nav>
      <div className="sidebar-footer">
        <ThemeSwitch/>
        <div className="account-chip">
          <span className="avatar" aria-hidden="true">{profile.email.charAt(0).toUpperCase()}</span>
          <div><strong title={profile.email}>{profile.email}</strong></div>
          <button className="icon-button" onClick={() => void signOut()} aria-label="Sign out" title="Sign out"><LogOut size={17}/></button>
        </div>
      </div>
    </aside>
    <header className="mobile-header"><Link to="/" aria-label="Entrydesk home"><Logo/></Link><ThemeSwitch/></header>
    <main id="main" className="main"><ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary></main>
    <nav className="tab-bar" aria-label="Main">
      {nav.map(item => <Link key={item.key} to={item.to} className={section === item.key ? 'active' : ''} aria-current={section === item.key ? 'page' : undefined}>
        <span className="tab-icon">{item.icon}{!!item.badge && <span className="tab-badge" aria-label={`${item.badge} pending`}>{item.badge}</span>}</span>{item.label}
      </Link>)}
    </nav>
  </div>;
}
