import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, CalendarDays, CalendarPlus, Mail, MapPin, Plus, Search, Users } from 'lucide-react';
import { useApp } from '../app/context';
import { listEvents, message } from '../lib/supabase';
import { EmptyState, formatDate } from '../components/ui';
import type { EventRecord } from '../types';

type Tab = 'upcoming' | 'past' | 'archived' | 'all';
const tabs: [Tab, string][] = [['upcoming', 'Upcoming'], ['past', 'Past'], ['archived', 'Archived'], ['all', 'All']];

export function Dashboard() {
  const { inviteCount } = useApp();
  const [events, setEvents] = useState<EventRecord[]>([]); const [error, setError] = useState('');
  const [loading, setLoading] = useState(true); const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('upcoming'); const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    listEvents().then(data => { if (active) { setEvents(data); setError(''); } })
      .catch(e => { if (active) setError(message(e)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);
  const today = new Date().toLocaleDateString('en-CA');
  const inTab = (e: EventRecord, t: Tab) => t === 'all' || (t === 'archived' ? !!e.archived_at
    : !e.archived_at && (t === 'upcoming' ? e.event_date >= today : e.event_date < today));
  const counts = Object.fromEntries(tabs.map(([t]) => [t, events.filter(e => inTab(e, t)).length])) as Record<Tab, number>;
  const filtered = events.filter(e => inTab(e, tab) && [e.name, e.venue ?? ''].some(s => s.toLowerCase().includes(query.trim().toLowerCase())))
    // Upcoming events read soonest first; everything else most recent first, as the server returns them.
    .sort((a, b) => tab === 'upcoming' ? a.event_date.localeCompare(b.event_date) : 0);
  const active = events.filter(e => !e.archived_at);
  const total = active.reduce((n, e) => n + Number(e.attendee_count), 0);
  const checked = active.reduce((n, e) => n + Number(e.checked_in_count), 0);
  return <>
    <header className="page-header">
      <div><h1>Events</h1><p className="muted">Events you organise and events you’re helping with.</p></div>
      <Link className="button primary" to="/events/new"><Plus size={17}/>New event</Link>
    </header>
    {inviteCount > 0 && <Link to="/invites" className="callout"><Mail size={19}/><span><strong>{inviteCount === 1 ? 'You have a pending invitation' : `You have ${inviteCount} pending invitations`}</strong>Accept to start checking guests in.</span><ArrowRight size={17}/></Link>}
    {error && <div className="alert error" role="alert"><span>{error} <button className="link-button" onClick={() => { setLoading(true); setReload(n => n + 1); }}>Try again</button></span></div>}
    {loading ? <div className="event-grid" aria-busy="true" aria-label="Loading events">{[0, 1, 2].map(i => <div key={i} className="event-card skeleton"/>)}</div>
    : !events.length && !error ? <EmptyState icon={<CalendarPlus size={26}/>} title="Create your first event"
        action={<Link className="button primary" to="/events/new"><Plus size={17}/>New event</Link>}>
        Add the event details, import your guest list from Excel or CSV, then invite your door team. Events you’re invited to will also appear here.
      </EmptyState>
    : <>
      <div className="stat-row">
        <Stat label="Active events" value={active.length}/>
        <Stat label="Guests" value={total}/>
        <Stat label="Checked in" value={checked} detail={total ? `${Math.round(checked / total * 100)}%` : undefined}/>
      </div>
      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="Filter events">{tabs.map(([t, label]) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'selected' : ''} onClick={() => setTab(t)}>{label}<span className="segmented-count">{counts[t]}</span></button>)}</div>
        <label className="search"><Search size={16}/><input type="search" aria-label="Search events" placeholder="Search events" value={query} onChange={e => setQuery(e.target.value)}/></label>
      </div>
      {filtered.length ? <div className="event-grid">{filtered.map(event => <EventCard key={event.id} event={event} today={today}/>)}</div>
        : <EmptyState icon={<CalendarDays size={26}/>} title={query ? 'No matching events' : `No ${tab === 'all' ? '' : tab + ' '}events`}>{query ? 'Try a different search.' : tab === 'upcoming' ? 'Past and archived events are in the other tabs.' : undefined}</EmptyState>}
    </>}
  </>;
}

function Stat({ label, value, detail }: { label: string; value: number; detail?: string }) {
  return <div className="stat"><span>{label}</span><strong>{value.toLocaleString()}{detail && <small>{detail}</small>}</strong></div>;
}

function EventCard({ event, today }: { event: EventRecord; today: string }) {
  const date = new Date(event.event_date + 'T12:00:00');
  const total = Number(event.attendee_count); const checked = Number(event.checked_in_count);
  const percent = total ? Math.round(checked / total * 100) : 0;
  const status = event.archived_at ? ['Archived', 'neutral'] : event.event_date === today ? ['Today', 'live'] : event.event_date < today ? ['Past', 'neutral'] : ['Upcoming', 'info'];
  return <Link to={`/events/${event.id}`} className="event-card">
    <div className="event-card-top">
      <span className="date-tile" aria-hidden="true"><small>{date.toLocaleDateString(undefined, { month: 'short' })}</small><strong>{date.getDate()}</strong></span>
      <div className="event-card-title"><h3>{event.name}</h3><p>{formatDate(event.event_date)}</p></div>
    </div>
    <p className="event-card-meta"><MapPin size={14}/>{event.venue || 'No venue'}</p>
    <div className="badges"><span className={`badge ${status[1]}`}>{status[0]}</span>{!event.can_manage && <span className="badge accent">Check-in staff</span>}</div>
    <div className="event-card-progress">
      <div className="progress-label"><span><Users size={14}/>{checked.toLocaleString()} of {total.toLocaleString()} checked in</span><strong>{percent}%</strong></div>
      <div className="progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Checked in"><span style={{ width: `${percent}%` }}/></div>
    </div>
  </Link>;
}
