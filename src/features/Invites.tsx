import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { CalendarDays, Check, Inbox, MapPin, X } from 'lucide-react';
import { useApp } from '../app/context';
import { acceptInvite, declineInvite, listMyInvites, message } from '../lib/supabase';
import { EmptyState, formatDate, useConfirm } from '../components/ui';
import type { Invite } from '../types';

/** Invitations to join another organiser's event as check-in staff. */
export function Invites() {
  const { profile, setInviteCount, refreshInvites } = useApp(); const navigate = useNavigate(); const confirm = useConfirm();
  const [invites, setInvites] = useState<Invite[]>([]); const [loading, setLoading] = useState(true);
  const [error, setError] = useState(''); const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    try { const list = await listMyInvites(); setInvites(list); setInviteCount(list.length); setError(''); }
    catch (e) { setError(message(e)); } finally { setLoading(false); }
  }, [setInviteCount]);
  useEffect(() => { void load(); }, [load]);
  // Pick up invitations that arrive while this page is open in a background tab.
  useEffect(() => {
    const reload = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', reload); window.addEventListener('focus', reload);
    return () => { document.removeEventListener('visibilitychange', reload); window.removeEventListener('focus', reload); };
  }, [load]);
  const respond = async (invite: Invite, accept: boolean) => {
    if (busy) return;
    if (!accept && !await confirm({ title: 'Decline invitation?', confirmLabel: 'Decline', danger: true,
      body: <>You won’t have access to <strong>{invite.event_name}</strong>. The organiser can invite you again later.</> })) return;
    setBusy(invite.id); setError('');
    try {
      if (accept) { const eventId = await acceptInvite(invite.id); void refreshInvites(); navigate(`/events/${eventId}`); return; }
      await declineInvite(invite.id);
      await Promise.all([load(), refreshInvites()]);
    } catch (e) { setError(message(e)); await load(); } finally { setBusy(''); }
  };
  return <>
    <header className="page-header"><div><h1>Invitations</h1><p className="muted">Organisers who’ve asked you to help with check-in.</p></div></header>
    {error && <div className="alert error" role="alert"><span>{error} <button className="link-button" onClick={() => { setLoading(true); void load(); }}>Try again</button></span></div>}
    {loading ? <div className="list-stack" aria-busy="true"><div className="panel skeleton invite-skeleton"/></div>
    : invites.length ? <div className="list-stack">{invites.map(invite => <section className="panel invite-card" key={invite.id}>
      <div className="invite-info">
        <h3>{invite.event_name}</h3>
        <p className="meta-line"><span><CalendarDays size={14}/>{formatDate(invite.event_date)}</span>{invite.venue && <span><MapPin size={14}/>{invite.venue}</span>}</p>
        <p className="muted small">{invite.invited_by_email ? <>From {invite.invited_by_email}. </> : null}You’ll be able to view the guest list and check guests in.</p>
      </div>
      <div className="invite-actions">
        <button className="button secondary" disabled={!!busy} onClick={() => void respond(invite, false)}><X size={16}/>Decline</button>
        <button className="button primary" disabled={!!busy} onClick={() => void respond(invite, true)}><Check size={16}/>{busy === invite.id ? 'Joining…' : 'Accept'}</button>
      </div>
    </section>)}</div>
    : <EmptyState icon={<Inbox size={26}/>} title="No pending invitations">Invitations sent to <strong>{profile.email}</strong> appear here. If you’re expecting one, check which address the organiser used.</EmptyState>}
  </>;
}
