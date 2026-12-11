import { useState } from 'react';
import { KeyRound, LogOut, Palette, UserRound } from 'lucide-react';
import { useApp } from '../app/context';
import { supabase, message } from '../lib/supabase';
import { themeOptions } from '../components/ui';
import { useTheme } from '../lib/theme';

export function Settings() {
  const { profile, signOut } = useApp();
  const { preference, setPreference } = useTheme();
  const [current, setCurrent] = useState(''); const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setNotice('');
    if (password !== confirm) { setError('The new passwords don’t match.'); return; }
    if (password === current) { setError('Choose a password different from your current one.'); return; }
    setBusy(true);
    try {
      // Confirm the current password first, so an unattended signed-in device can't be taken over.
      const check = await supabase!.auth.signInWithPassword({ email: profile.email, password: current });
      if (check.error) throw new Error('Your current password is incorrect.');
      const { error } = await supabase!.auth.updateUser({ password });
      if (error) throw error;
      setCurrent(''); setPassword(''); setConfirm(''); setNotice('Password updated.');
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  return <>
    <header className="page-header"><div><h1>Settings</h1><p className="muted">Manage your account and how Entrydesk looks.</p></div></header>
    <div className="settings-grid">
      <section className="panel">
        <h2 className="panel-title"><UserRound size={18}/>Account</h2>
        <dl className="detail-list"><div><dt>Email</dt><dd>{profile.email}</dd></div>{profile.admin && <div><dt>Role</dt><dd>Administrator · can see every event</dd></div>}</dl>
        <button className="button secondary" onClick={() => void signOut()}><LogOut size={16}/>Sign out</button>
      </section>
      <section className="panel">
        <h2 className="panel-title"><Palette size={18}/>Appearance</h2>
        <p className="muted small">System follows your device’s light or dark setting.</p>
        <div className="theme-cards" role="radiogroup" aria-label="Theme">
          {themeOptions.map(({ value, label, icon: Icon }) => <button key={value} type="button" role="radio" aria-checked={preference === value}
            className={`theme-card ${value}${preference === value ? ' selected' : ''}`} onClick={() => setPreference(value)}>
            <span className="theme-preview" aria-hidden="true"><span/><span/><span/></span><span className="theme-label"><Icon size={15}/>{label}</span>
          </button>)}
        </div>
      </section>
      <section className="panel">
        <h2 className="panel-title"><KeyRound size={18}/>Change password</h2>
        {notice && <div className="alert success" role="status">{notice}</div>}
        {error && <div className="alert error" role="alert">{error}</div>}
        <form className="form-stack" onSubmit={changePassword}>
          <label className="field"><span>Current password</span><input type="password" autoComplete="current-password" required value={current} onChange={e => setCurrent(e.target.value)}/></label>
          <label className="field"><span>New password</span><input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)}/><small>At least 8 characters.</small></label>
          <label className="field"><span>Confirm new password</span><input type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)}/></label>
          <div><button className="button primary" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button></div>
        </form>
      </section>
    </div>
  </>;
}
