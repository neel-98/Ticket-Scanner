import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, FileSpreadsheet, Upload } from 'lucide-react';
import { importEvent, message } from '../lib/supabase';
import { formatDate } from '../components/ui';
import { readSpreadsheet, suggestMapping, validateSheet, type Mapping, type Sheet } from '../lib/parsing';

export function ImportWizard() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [details, setDetails] = useState({ name: '', event_date: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, venue: '' });
  const [sheets, setSheets] = useState<Sheet[]>([]); const [sheetIndex, setSheetIndex] = useState(0);
  const [filename, setFilename] = useState(''); const [mapping, setMapping] = useState<Mapping>({ ticket: -1, name: -1, first: -1, last: -1, email: -1 });
  const requestId = useRef<string | null>(null);
  const sheet = sheets[sheetIndex];
  const validation = useMemo(() => sheet ? validateSheet(sheet, mapping) : null, [sheet, mapping]);
  const changeDetails = (field: keyof typeof details, value: string) => { requestId.current = null; setDetails(d => ({ ...d, [field]: value })); };
  const upload = async (file?: File) => {
    if (!file) return;
    setBusy(true); setError(''); requestId.current = null; setSheets([]);
    try { const parsed = await readSpreadsheet(file); if (!parsed.length) throw new Error('No worksheets found.'); setSheets(parsed); setSheetIndex(0); setMapping(suggestMapping(parsed[0].headers)); setFilename(file.name); }
    catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!validation || validation.errors.length) return;
    setBusy(true); setError(''); requestId.current ??= crypto.randomUUID();
    try { const id = await importEvent(details, validation.attendees, requestId.current); navigate(`/events/${id}`); }
    catch (e) { setError(message(e) + ' You can try again safely; the event won’t be created twice.'); } finally { setBusy(false); }
  };
  const steps = ['Details', 'Guest list', 'Columns', 'Review'];
  const fieldLabels = [['ticket', 'Ticket code', 'The exact text inside each QR code.'], ['name', 'Full name', ''], ['first', 'First name', 'Only if there’s no full-name column.'], ['last', 'Last name', 'Only if there’s no full-name column.'], ['email', 'Email', 'Optional.']] as const;
  return <>
    <Link className="back-link" to="/"><ArrowLeft size={16}/>Events</Link>
    <header className="page-header"><div><h1>New event</h1><p className="muted">Add the details, then import the guest list you sent tickets to.</p></div></header>
    <ol className="stepper" aria-label="Steps">{steps.map((label, i) => <li key={label} className={step === i ? 'current' : step > i ? 'done' : ''} aria-current={step === i ? 'step' : undefined}><span>{step > i ? <Check size={14}/> : i + 1}</span>{label}</li>)}</ol>
    <section className="panel wizard">
      {error && <div className="alert error" role="alert">{error}</div>}
      {step === 0 && <form className="form-stack" onSubmit={e => { e.preventDefault(); try { new Intl.DateTimeFormat(undefined, { timeZone: details.timezone }); setError(''); setStep(1); } catch { setError('Choose a valid timezone.'); } }}>
        <h2>Event details</h2>
        <label className="field"><span>Event name</span><input required maxLength={200} value={details.name} onChange={e => changeDetails('name', e.target.value)} placeholder="Annual Gala 2026" autoFocus/></label>
        <div className="form-grid">
          <label className="field"><span>Date</span><input type="date" required value={details.event_date} onChange={e => changeDetails('event_date', e.target.value)}/></label>
          <label className="field"><span>Timezone</span>{timezones.length ? <select required value={details.timezone} onChange={e => changeDetails('timezone', e.target.value)}>{(timezones.includes(details.timezone) ? timezones : [details.timezone, ...timezones]).map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</select>
            : <input required value={details.timezone} onChange={e => changeDetails('timezone', e.target.value)} placeholder="America/Regina"/>}<small>Check-in times are shown in this timezone.</small></label>
        </div>
        <label className="field"><span>Venue <span className="muted">(optional)</span></span><input maxLength={300} value={details.venue} onChange={e => changeDetails('venue', e.target.value)} placeholder="Venue name or address"/></label>
        <div className="wizard-actions"><span/><button className="button primary">Continue<ArrowRight size={16}/></button></div>
      </form>}
      {step === 1 && <>
        <h2>Guest list</h2>
        <p className="muted">A CSV or Excel (.xlsx) file with one row per guest and headings in the first row. Up to 5 MB and 5,000 guests.</p>
        <label className={`dropzone${busy ? ' busy' : ''}`}><Upload size={28}/><strong>{busy ? 'Reading file…' : filename || 'Choose a file'}</strong><span>{filename ? 'Choose another file to replace it.' : 'Your file is read in this browser. Only the mapped columns are saved.'}</span><input type="file" accept=".csv,.xlsx" disabled={busy} onChange={e => void upload(e.target.files?.[0])}/></label>
        {sheets.length > 1 && <label className="field"><span>Worksheet</span><select value={sheetIndex} onChange={e => { const index = +e.target.value; setSheetIndex(index); setMapping(suggestMapping(sheets[index].headers)); requestId.current = null; }}>{sheets.map((s, i) => <option key={i} value={i}>{s.name} ({s.rows.length} rows)</option>)}</select></label>}
        <div className="alert info"><FileSpreadsheet size={17}/><span>Ticket codes must be the exact text inside each guest’s QR code. In Excel, format that column as Text so leading zeros are kept.</span></div>
        <div className="wizard-actions"><button className="button secondary" onClick={() => setStep(0)}>Back</button><button className="button primary" disabled={!sheets.length || busy} onClick={() => setStep(2)}>Continue<ArrowRight size={16}/></button></div>
      </>}
      {step === 2 && sheet && <>
        <h2>Match columns</h2>
        <p className="muted">Tell us which columns hold each detail. We’ve guessed where we could.</p>
        <div className="mapping-grid">{fieldLabels.map(([field, label, hint]) => <label key={field} className="field"><span>{label}{field === 'ticket' && <span className="required"> *</span>}</span>
          <select value={mapping[field]} onChange={e => { setMapping(m => ({ ...m, [field]: +e.target.value })); requestId.current = null; }}><option value={-1}>{field === 'email' ? 'Don’t import' : 'Not used'}</option>{sheet.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</select>{hint && <small>{hint}</small>}</label>)}</div>
        <div className="wizard-actions"><button className="button secondary" onClick={() => setStep(1)}>Back</button><button className="button primary" onClick={() => setStep(3)}>Review<ArrowRight size={16}/></button></div>
      </>}
      {step === 3 && validation && <>
        <h2>Review</h2>
        <dl className="review-summary"><div><dt>Event</dt><dd>{details.name}</dd></div><div><dt>Date</dt><dd>{details.event_date ? formatDate(details.event_date) : '—'}</dd></div><div><dt>Guests</dt><dd>{validation.attendees.length.toLocaleString()}</dd></div><div><dt>Emails</dt><dd>{mapping.email < 0 ? 'Not imported' : 'Imported'}</dd></div></dl>
        {validation.skipped > 0 && <p className="muted small">{validation.skipped} empty rows were skipped.</p>}
        {validation.errors.length > 0 && <div className="alert error"><div><strong>Fix {validation.errors.length === 1 ? 'this issue' : `these ${validation.errors.length} issues`} in your file, then upload it again</strong><ul>{validation.errors.slice(0, 30).map((e, i) => <li key={i}>{e}</li>)}</ul>{validation.errors.length > 30 && <p>And {validation.errors.length - 30} more.</p>}</div></div>}
        {validation.warnings.length > 0 && <div className="alert warning"><AlertTriangle size={17}/><div><strong>Check these ticket codes</strong><ul>{validation.warnings.slice(0, 10).map((w, i) => <li key={i}>{w}</li>)}</ul></div></div>}
        {validation.attendees.length > 0 && <div className="table-wrap"><table className="preview-table"><thead><tr><th>Ticket code</th><th>Name</th><th>Email</th></tr></thead><tbody>{validation.attendees.slice(0, 10).map((a, i) => <tr key={i}><td className="mono">{a.ticket_code}</td><td>{a.name}</td><td>{a.email || <span className="muted">—</span>}</td></tr>)}</tbody></table></div>}
        {validation.attendees.length > 10 && <p className="muted small">Showing the first 10 of {validation.attendees.length.toLocaleString()} guests.</p>}
        <div className="wizard-actions"><button className="button secondary" disabled={busy} onClick={() => setStep(2)}>Back</button><button className="button primary" disabled={busy || validation.errors.length > 0} onClick={() => void save()}>{busy ? 'Creating…' : 'Create event'}<Check size={16}/></button></div>
      </>}
    </section>
  </>;
}

const timezones: string[] = (() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return []; } })();
