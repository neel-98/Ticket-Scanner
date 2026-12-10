import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowLeft, CalendarDays, Check, Mail, MapPin, X } from 'lucide-react';
import { useApp } from '../app/context';
import { acceptInvite, declineInvite, listMyInvites, message } from '../lib/supabase';
import type { Invite } from '../types';

/** Invitations to join another organiser's event as check-in staff. */
export function Invites() {
  const { profile, refreshInvites } = useApp(); const navigate = useNavigate();
  const [invites, setInvites] = useState<Invite[]>([]); const [loading, setLoading] = useState(true);
  const [error, setError] = useState(''); const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    try { setInvites(await listMyInvites()); setError(''); }
    catch (e) { setError(message(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const respond = async (invite: Invite, accept: boolean) => {
    if (busy) return;
    if (!accept && !window.confirm(`Decline the invitation to “${invite.event_name}”? The organiser would need to invite you again.`)) return;
    setBusy(invite.id); setError('');
    try {
      if (accept) { const eventId = await acceptInvite(invite.id); void refreshInvites(); navigate(`/events/${eventId}`); return; }
      await declineInvite(invite.id);
      await Promise.all([load(), refreshInvites()]);
    } catch (e) { setError(message(e)); await load(); } finally { setBusy(''); }
  };
  return <>
    <Link className="back-link" to="/"><ArrowLeft size={16}/> All events</Link>
    <div className="page-heading"><div><span className="eyebrow">JOIN THE TEAM</span><h1>Invitations<span className="green">.</span></h1><p className="muted">Events where an organiser has asked you to help with check-in.</p></div></div>
    {error && <div className="alert error" role="alert">{error} <button onClick={() => { setLoading(true); void load(); }}>Retry</button></div>}
    {loading ? <div className="empty">Checking for invitations…</div> : invites.length ? <div className="invite-list">{invites.map(invite => <section className="panel invite-card" key={invite.id}>
      <div>
        <h3>{invite.event_name}</h3>
        <p><CalendarDays size={14}/>{new Date(invite.event_date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}<MapPin size={14}/>{invite.venue || 'Venue to be confirmed'}</p>
        <p className="muted small">{invite.invited_by_email ? `Invited by ${invite.invited_by_email}` : 'Invited by the organiser'} · You’ll be able to see the guest list and check guests in.</p>
      </div>
      <div className="invite-actions">
        <button className="button primary" disabled={!!busy} onClick={() => void respond(invite, true)}><Check size={16}/> {busy === invite.id ? 'Joining…' : 'Accept'}</button>
        <button className="button secondary" disabled={!!busy} onClick={() => void respond(invite, false)}><X size={16}/> Decline</button>
      </div>
    </section>)}</div> : <div className="empty"><Mail size={35}/><h3>No invitations waiting</h3><p>Invitations sent to <strong>{profile.email}</strong> appear here. If you expected one, ask the organiser which email address they invited.</p></div>}
  </>;
}
