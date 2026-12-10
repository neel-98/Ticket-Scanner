import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Archive, ArchiveRestore, ArrowLeft, Check, Copy, Download, Mail, MapPin, Printer, RefreshCw, ScanLine, Search, Send, Trash2, Undo2, UserMinus, Users, X } from 'lucide-react';
import { useApp } from '../app/context';
import { client, checkIn, getAttendees, inviteLink, inviteStaff, listEventTeam, listEvents, message, removeStaff, revokeInvite } from '../lib/supabase';
import { downloadCsv, formatTime, printList } from '../lib/exports';
import { admissionToIso } from '../lib/timezone';
import { demoAttendees, demoEvents } from '../lib/demo';
import type { Attendee, EventRecord, TeamMember } from '../types';
const Scanner = lazy(() => import('./Scanner').then(module => ({ default: module.Scanner })));

export function EventPage() {
  const { eventId } = useParams(); const { demo, profile } = useApp(); const navigate = useNavigate();
  const [event, setEvent] = useState<EventRecord | null>(null); const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const [query, setQuery] = useState(''); const [filter, setFilter] = useState('all'); const [page, setPage] = useState(0);
  const [scanner, setScanner] = useState(false); const [selected, setSelected] = useState<Attendee | null>(null);
  const [undo, setUndo] = useState(false); const [admissionTime, setAdmissionTime] = useState(''); const [busy, setBusy] = useState(false);
  const [team, setTeam] = useState<TeamMember[]>([]); const [inviteEmail, setInviteEmail] = useState(''); const [teamNotice, setTeamNotice] = useState(''); const [teamOpen, setTeamOpen] = useState(true);
  const [ticketProgress, setTicketProgress] = useState<string | null>(null);
  const pending = useRef<{ id: string; attendee: string; undo: boolean; time: string | null; version: number } | null>(null);
  const refresh = useCallback(async () => {
    if (!eventId) return;
    try {
      const [events, rows] = await Promise.all([demo ? Promise.resolve(demoEvents) : listEvents(), demo ? Promise.resolve(demoAttendees.map(a => ({ ...a, event_id: eventId }))) : getAttendees(eventId)]);
      const current = events.find(e => e.id === eventId);
      if (!current) throw new Error('Event not found or access denied.');
      setEvent(current); setAttendees(rows); setError('');
      setTeam(!demo && current.can_manage ? await listEventTeam(eventId) : []);
    } catch (e) { setError(message(e)); } finally { setLoading(false); }
  }, [eventId, demo]);
  useEffect(() => { setEvent(null); setLoading(true); void refresh(); }, [refresh]);
  // Organiser powers are per event: its creator (or an administrator) manages it; invited staff only check in.
  const organiser = !!event?.can_manage;
  const creator = event?.created_by === profile.user_id;
  const changeAttendance = async () => {
    if (!selected || !event || demo || busy) return;
    setBusy(true); setNotice('');
    try {
      if (!pending.current) pending.current = { id: crypto.randomUUID(), attendee: selected.id, undo, time: admissionTime ? admissionToIso(admissionTime, event.timezone) : null, version: selected.version };
      const request = pending.current;
      if (request.undo) {
        const { error } = await client().rpc('undo_check_in', { p_attendee_id: request.attendee, p_expected_version: request.version, p_request_id: request.id });
        if (error) throw error;
        setNotice(`Check-in undone for ${selected.name}.`);
      } else {
        const outcome = await checkIn(event.id, selected.ticket_code, request.id, 'manual', request.time);
        setNotice(outcome.status === 'checked_in' ? `Check-in confirmed for ${outcome.name}.` : outcome.status === 'already_checked_in' ? `${outcome.name} was already checked in at ${formatTime(outcome.checked_in_at, event.timezone)}. Nothing was overwritten.` : 'Ticket not found.');
      }
      setSelected(null); pending.current = null; await refresh();
    } catch (e) { setError('Unable to confirm attendance change. ' + message(e) + ' Retry the same request to confirm its saved outcome.'); }
    finally { setBusy(false); }
  };
  const openAttendance = (a: Attendee, isUndo: boolean) => { setSelected(a); setUndo(isUndo); setAdmissionTime(''); pending.current = null; setError(''); };
  const manageEvent = async (action: 'archive' | 'unarchive' | 'delete') => {
    if (!event || demo || busy || !creator) return;
    const confirmation = action === 'delete'
      ? `Permanently delete “${event.name}”? This will delete its guest list, staff assignments, and all check-in history. This cannot be undone.`
      : action === 'archive'
        ? `Archive “${event.name}”? It will become read-only. You can unarchive it later.`
        : `Unarchive “${event.name}”? Check-ins and staff assignments will be enabled again.`;
    if (!window.confirm(confirmation)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const { error } = await client().rpc(`${action}_event`, { p_event_id: event.id });
      if (error) throw error;
      if (action === 'delete') { navigate('/', { replace: true }); return; }
      setNotice(action === 'archive' ? 'Event archived. It is now read-only.' : 'Event unarchived. Check-ins are enabled again.');
      await refresh();
    }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const changeTeam = async (action: () => Promise<unknown>, done: string | (() => string)) => {
    if (!event || busy) return;
    setBusy(true); setError(''); setTeamNotice('');
    try { await action(); setTeamNotice(typeof done === 'string' ? done : done()); setTeam(await listEventTeam(event.id)); }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const sendInvite = (email: string) => {
    if (!event) return;
    let outcome: Awaited<ReturnType<typeof inviteStaff>> | undefined;
    void changeTeam(async () => { outcome = await inviteStaff(event.id, email); setInviteEmail(''); },
      () => outcome?.emailed ? `Invitation emailed to ${email}. It’s waiting for them when they sign in.`
        : `Invitation saved for ${email}, but the email was not sent${outcome?.reason ? ` (${outcome.reason})` : ''}. Share the link below with them instead.`);
  };
  const invite = (e: React.FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim().toLowerCase();
    if (email) sendInvite(email);
  };
  const copyLink = async (email: string) => {
    try { await navigator.clipboard.writeText(inviteLink(email)); setTeamNotice(`Invitation link for ${email} copied.`); }
    catch { setTeamNotice(`Copy this link for ${email}: ${inviteLink(email)}`); }
  };
  const mailto = (email: string) => event ? `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Help with check-in at ${event.name}`)}&body=${encodeURIComponent(`Hi,\n\nI’d like you to help check guests in at ${event.name} on ${event.event_date}.\n\nOpen this link, then create an account (or sign in) with this email address to accept:\n${inviteLink(email)}\n\nThanks!`)}` : '#';
  const staff = team.filter(t => t.kind === 'staff'); const invites = team.filter(t => t.kind === 'invite');
  const exportTickets = async () => {
    if (!event || ticketProgress !== null) return;
    setTicketProgress('Preparing tickets…'); setError(''); setNotice('');
    try {
      const { downloadTickets, ticketFolderName } = await import('../lib/tickets');
      await downloadTickets(event, attendees, (completed, total) => setTicketProgress(completed === total ? 'Packaging tickets…' : `Generating ${completed} / ${total}…`));
      setNotice(`Downloaded ${attendees.length} QR tickets. Extract the ZIP and upload its ${ticketFolderName(event)} folder to OneDrive to attach tickets in Power Automate.`);
    } catch (e) { setError('Unable to download QR tickets. ' + message(e)); }
    finally { setTicketProgress(null); }
  };
  if (loading) return <div className="empty">Opening event…</div>;
  if (!event) return <><Link className="back-link" to="/">← All events</Link><div className="alert error">{error}<button onClick={() => void refresh()}>Retry</button></div></>;
  const filtered = attendees.filter(a => [a.name, a.ticket_code, a.email ?? ''].some(s => s.toLowerCase().includes(query.toLowerCase())) && (filter === 'all' || (filter === 'arrived' ? !!a.checked_in_at : !a.checked_in_at)));
  const rows = filtered.slice(page * 50, (page + 1) * 50);
  return <><Link className="back-link" to="/"><ArrowLeft size={16}/> All events</Link><div className="page-heading"><div><span className="eyebrow">{event.archived_at ? 'ARCHIVED · READ ONLY' : 'YOUR CHECK-IN DESK'}</span><h1>{event.name}<span className="green">.</span></h1><p className="muted event-meta">{event.event_date} · {event.timezone} <MapPin size={15}/>{event.venue || 'No venue specified'}</p></div><button className="button primary" disabled={!!event.archived_at} onClick={() => setScanner(true)}><ScanLine size={18}/> Start scanner</button></div>{error && <div className="alert error" role="alert">{error}</div>}{notice && <div className="alert success" role="status">{notice}</div>}
    <div className="event-summary"><div><Users size={21}/><strong>{event.attendee_count}</strong><span>Registered guests</span></div><div><Check size={21}/><strong>{event.checked_in_count}</strong><span>Checked in</span></div><div><strong>{Number(event.attendee_count) - Number(event.checked_in_count)}</strong><span>Still to arrive</span></div></div>
    {organiser && <div className="info-note"><Download size={20}/><div><button className="button secondary" disabled={ticketProgress !== null || !attendees.length} onClick={() => void exportTickets()}>{ticketProgress ?? 'Download QR tickets (ZIP)'}</button><p className="small muted" role="status">Generates PNGs for all guests locally using their exact ticket codes. Includes a OneDrive file-path CSV for Power Automate. No external QR service is used.</p></div></div>}
    {organiser && <div className="event-actions"><button className="button secondary" onClick={() => downloadCsv(event, attendees)}><Download size={16}/> Export attendance</button><button className="button secondary" onClick={() => { try { printList(event, attendees); } catch (e) { setError(message(e)); } }}><Printer size={16}/> Print backup list</button>{creator && <><button className="button secondary" disabled={demo || busy} onClick={() => void manageEvent(event.archived_at ? 'unarchive' : 'archive')}>{event.archived_at ? <ArchiveRestore size={16}/> : <Archive size={16}/>} {event.archived_at ? 'Unarchive event' : 'Archive event'}</button><button className="button danger" disabled={demo || busy} onClick={() => void manageEvent('delete')}><Trash2 size={16}/> Delete event</button></>}</div>}
    <section className="panel attendee-panel"><div className="section-heading"><h2>Guest list <span className="count-pill">{attendees.length}</span></h2><button className="icon-button" aria-label="Refresh attendance" onClick={() => void refresh()}><RefreshCw size={18}/></button></div><div className="toolbar"><div className="tabs">{[['all', 'All guests'], ['arrived', 'Checked in'], ['waiting', 'Not arrived']].map(([value, label]) => <button className={filter === value ? 'selected' : ''} key={value} onClick={() => { setFilter(value); setPage(0); }}>{label}</button>)}</div><div className="search-field"><Search size={17}/><input aria-label="Search attendees" placeholder="Name, email or ticket code…" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }}/></div></div><div className="table-scroll"><table><thead><tr><th>Guest</th><th>Ticket code</th><th>Status</th><th>Check-in time</th><th>Action</th></tr></thead><tbody>{rows.map(a => <tr key={a.id}><td><strong>{a.name}</strong><small className="table-email">{a.email || 'No email'}</small></td><td className="mono">{a.ticket_code}</td><td><span className={`status-pill ${a.checked_in_at ? 'arrived' : ''}`}>{a.checked_in_at ? 'Checked in' : 'Not arrived'}</span></td><td>{formatTime(a.checked_in_at, event.timezone)}{a.checkin_method && <small className="table-email">{a.checkin_method === 'qr' ? 'QR scan' : 'Manual admission'}</small>}</td><td>{a.checked_in_at ? organiser && <button className="text-button" disabled={demo || !!event.archived_at} onClick={() => openAttendance(a, true)}><Undo2 size={14}/>Undo</button> : <button className="text-button" disabled={demo || !!event.archived_at} onClick={() => openAttendance(a, false)}>Check in</button>}</td></tr>)}</tbody></table>{!rows.length && <div className="empty">No guests match this search.</div>}</div><div className="pagination"><span>{filtered.length} guests · {event.timezone}</span><button disabled={page === 0} onClick={() => setPage(n => n - 1)}>Previous</button><span>Page {page + 1}</span><button disabled={(page + 1) * 50 >= filtered.length} onClick={() => setPage(n => n + 1)}>Next</button></div></section>
    {organiser && <><div className="info-note"><Printer size={20}/><span><strong>Keep a paper backup at the entrance.</strong> Record admission times during an outage, then use manual check-in with the observed time before resuming scanning. Exports are snapshots.</span></div><details className="panel staff-panel" open={teamOpen} onToggle={e => setTeamOpen(e.currentTarget.open)}><summary>Check-in staff <span className="count-pill">{staff.length}</span>{invites.length > 0 && <span className="count-pill pending">{invites.length} invited</span>}</summary>
      <p className="muted small">Invite people by email. They get a link, accept after signing in (new people choose a password first), and can then see the guest list and check guests in. Only you can undo check-ins, export, or manage this event.</p>
      {demo ? <p className="muted">Staff invitations become available when Supabase is connected.</p> : <>
        <form className="invite-form" onSubmit={invite}><label>Email address<input type="email" required maxLength={320} value={inviteEmail} disabled={busy || !!event.archived_at} onChange={e => setInviteEmail(e.target.value)} placeholder="colleague@example.com"/></label><button className="button primary" disabled={busy || !!event.archived_at || !inviteEmail.trim()}><Send size={16}/> Invite</button></form>
        {event.archived_at && <p className="muted small">Unarchive this event to change its staff.</p>}
        {teamNotice && <div className="alert success" role="status">{teamNotice}</div>}
        {invites.length > 0 && <><h3 className="team-heading">Waiting to accept</h3><ul className="team-list">{invites.map(i => <li key={i.id}><span className="team-email">{i.email}</span><span className="team-actions"><button type="button" className="text-button" disabled={busy || !!event.archived_at} onClick={() => sendInvite(i.email)}><Send size={14}/>Resend</button><button type="button" className="text-button" onClick={() => void copyLink(i.email)}><Copy size={14}/>Copy link</button><a className="text-button" href={mailto(i.email)}><Mail size={14}/>Write email</a><button type="button" className="text-button danger" disabled={busy} onClick={() => void changeTeam(() => revokeInvite(i.id), `Invitation for ${i.email} revoked.`)}><X size={14}/>Revoke</button></span></li>)}</ul></>}
        <h3 className="team-heading">On the team</h3>
        {staff.length ? <ul className="team-list">{staff.map(s => <li key={s.id}><span className="team-email">{s.email}</span><span className="team-actions"><button type="button" className="text-button danger" disabled={busy || !!event.archived_at} onClick={() => { if (window.confirm(`Remove ${s.email} from this event? They will lose access immediately.`)) void changeTeam(() => removeStaff(event.id, s.id), `${s.email} removed from this event.`); }}><UserMinus size={14}/>Remove</button></span></li>)}</ul> : <p className="muted">No one has joined yet. You can always check guests in yourself.</p>}
      </>}
    </details></>}
    {scanner && <Suspense fallback={<div className="alert">Opening scanner…</div>}><Scanner event={event} demo={demo} onClose={() => setScanner(false)} onSaved={() => void refresh()}/></Suspense>}
    {selected && <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="attendance-title"><div className="modal-heading"><h2 id="attendance-title">{undo ? 'Undo check-in?' : 'Manual check-in'}</h2><button className="icon-button" disabled={busy} aria-label="Close confirmation" onClick={() => setSelected(null)}><X/></button></div><p><strong>{selected.name}</strong> · <span className="mono">{selected.ticket_code}</span></p>{undo ? <p className="muted">This clears the current check-in and records who undid it. If attendance has changed, the undo will be rejected.</p> : <><p className="muted">Confirm admission using the same duplicate-safe check-in process.</p>{organiser && <label>Observed admission time <span className="muted">(optional, for paper reconciliation)</span><input type="datetime-local" value={admissionTime} disabled={busy || !!pending.current} onChange={e => setAdmissionTime(e.target.value)}/><small>Interpreted in {event.timezone}. Leave blank to check in now.</small></label>}</>}{error && <div className="alert error" role="alert">{error}</div>}<button className="button primary full" disabled={busy} onClick={() => void changeAttendance()}>{busy ? 'Confirming…' : pending.current ? 'Retry same request' : undo ? 'Confirm undo' : 'Confirm check-in'}</button></section></div>}
  </>;
}
