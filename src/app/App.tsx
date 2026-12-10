import { useCallback, useEffect, useState } from 'react';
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
        if (error) setError('We couldn’t load your account. ' + message(error));
        else if (data && !data.active) setError('This account has been disabled. Contact your administrator.');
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
  const signOut = useCallback(async () => {
    const result = await supabase!.auth.signOut();
    if (result.error) setError(message(result.error));
  }, []);

  if (!supabase) return <NotConfigured/>;
  if (!ready) return <div className="loading-page" role="status"><span className="spinner"/>Loading…</div>;
  if (session && profile && passwordPrompt) return <SetPassword kind={passwordPrompt} email={profile.email} onDone={() => setPasswordPrompt(null)} onSignOut={signOut}/>;
  if (!session || !profile) return <Auth signedIn={!!session} onSignOut={signOut}
    error={error || (session || !authLinkError ? '' : `That email link didn’t work: ${authLinkError}. Request a new one below.`)}/>;
  return <AppContext.Provider value={{ profile, inviteCount, refreshInvites, signOut }}>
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
  const { profile, inviteCount, signOut } = useApp();
  const { pathname } = useLocation();
  const section = pathname.startsWith('/invites') ? 'invites' : pathname.startsWith('/settings') ? 'settings' : 'events';
  // Each page starts at the top, as on a full page load.
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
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
          <div><strong title={profile.email}>{profile.email}</strong>{profile.admin && <small>Administrator</small>}</div>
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
