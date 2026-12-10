import { useEffect, useRef, useState } from 'react';
import { BrowserQRCodeReader, type IScannerControls } from '@zxing/browser';
import { AlertTriangle, Camera, CameraOff, CheckCircle2, Keyboard, RefreshCw, ScanLine, XCircle } from 'lucide-react';
import { checkIn, message } from '../lib/supabase';
import { formatTime } from '../lib/exports';
import { cameraConstraints, createQrReader } from '../lib/qr';
import type { CheckInResult, EventRecord } from '../types';
import { Modal } from '../components/ui';

export function Scanner({ event, onClose, onSaved }: { event: EventRecord; onClose: () => void; onSaved: () => void }) {
  const video = useRef<HTMLVideoElement>(null); const controls = useRef<IScannerControls | null>(null);
  const locked = useRef(false); const generation = useRef(0); const mounted = useRef(true);
  const request = useRef<{ code: string; id: string; method: 'qr' | 'manual' } | null>(null);
  const [running, setRunning] = useState(false); const [starting, setStarting] = useState(false);
  const [code, setCode] = useState(''); const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckInResult | null>(null); const [error, setError] = useState('');
  const [cameraError, setCameraError] = useState(''); const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const nextButton = useRef<HTMLButtonElement>(null); const codeInput = useRef<HTMLInputElement>(null);
  const stop = () => {
    generation.current++; controls.current?.stop(); controls.current = null;
    const stream = video.current?.srcObject;
    if (stream instanceof MediaStream) stream.getTracks().forEach(track => track.stop());
    setRunning(false); setStarting(false);
  };
  useEffect(() => {
    mounted.current = true;
    const lifecycle = generation;
    return () => {
      mounted.current = false; lifecycle.current++; controls.current?.stop();
      // ZXing controls own the stream and stop its tracks.
    };
  }, []);
  const submit = async (ticket: string, method: 'qr' | 'manual', retry = false) => {
    if ((!retry && locked.current) || !ticket) return;
    locked.current = true; setBusy(true); setError(''); setResult(null);
    if (!retry) request.current = { code: ticket, method, id: crypto.randomUUID() };
    const current = request.current!;
    try {
      const outcome = await checkIn(event.id, current.code, current.id, current.method);
      if (!mounted.current) return;
      setResult(outcome); if (outcome.status === 'checked_in') onSaved();
    } catch (e) { if (mounted.current) setError(message(e) + ' Try again, or note the guest on the paper list.'); }
    finally { if (mounted.current) setBusy(false); }
  };
  const start = async () => {
    if (starting || running) return;
    stop(); const currentGeneration = generation.current;
    setStarting(true); setCameraError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use the camera here. Camera scanning needs HTTPS.');
      const reader = createQrReader();
      const next = await reader.decodeFromConstraints(cameraConstraints(deviceId), video.current!, result => {
        if (result && currentGeneration === generation.current && !locked.current && mounted.current) void submit(result.getText(), 'qr');
      });
      if (!mounted.current || currentGeneration !== generation.current) { next.stop(); return; }
      controls.current = next; setRunning(true);
      // Device enumeration is optional; a failure must not stop a working camera.
      try {
        const available = await BrowserQRCodeReader.listVideoInputDevices();
        if (mounted.current && currentGeneration === generation.current) setDevices(available);
      } catch { /* Keep scanning with the selected camera. */ }
    } catch (e) { if (mounted.current && currentGeneration === generation.current) { setCameraError(cameraMessage(e)); stop(); } }
    finally { if (mounted.current && currentGeneration === generation.current) setStarting(false); }
  };
  const next = () => {
    const typed = request.current?.method === 'manual';
    locked.current = false; request.current = null; setResult(null); setError(''); setCode('');
    // Typed or USB-scanner entry continues from the keyboard; camera scanning needs no focus.
    if (typed) setTimeout(() => codeInput.current?.focus(), 0);
  };
  const showingFeedback = busy || !!result || !!error;
  // Open the camera straight away; most door staff come here to scan.
  useEffect(() => { void start(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => { stop(); onClose(); };
  const outcome = result?.status;
  // Enter (or a USB scanner's trailing Enter) moves straight on to the next ticket.
  useEffect(() => { if (!busy && (result || error)) nextButton.current?.focus(); }, [busy, result, error]);
  return <Modal title={<>Scan tickets<small className="modal-subtitle">{event.name}</small></>} onClose={close} className="scanner-modal">
    <div className="camera-view">
      <video ref={video} muted playsInline autoPlay/>
      {!running && !showingFeedback && <div className="camera-placeholder">{starting ? <><span className="spinner"/><p>Starting camera…</p></> : <><CameraOff size={40}/><p>Camera is off</p></>}</div>}
      {running && !showingFeedback && <><div className="scan-frame"/><span className="camera-caption">Fit the QR code inside the frame</span></>}
      <div className={`camera-feedback ${showingFeedback ? 'visible' : ''} ${outcome ?? (error ? 'error' : 'pending')}`} aria-live="assertive" aria-atomic="true">
        {busy && <div className="camera-feedback-content"><span className="spinner large"/><strong>Checking ticket…</strong></div>}
        {!busy && result && <div className="camera-feedback-content">
          {outcome === 'checked_in' ? <CheckCircle2 size={48}/> : outcome === 'already_checked_in' ? <AlertTriangle size={48}/> : <XCircle size={48}/>}
          <strong>{outcome === 'checked_in' ? 'Checked in' : outcome === 'already_checked_in' ? 'Already checked in' : 'Ticket not found'}</strong>
          {result.name && <span className="camera-guest-name">{result.name}</span>}
          {outcome === 'already_checked_in' && result.checked_in_at && <small>First admitted {formatTime(result.checked_in_at, event.timezone)}</small>}
          {outcome === 'not_found' && <small>This code isn’t on the guest list for this event.</small>}
        </div>}
        {!busy && error && <div className="camera-feedback-content"><AlertTriangle size={44}/><strong>Not confirmed</strong><p role="alert">{error}</p><button className="button secondary" onClick={() => void submit(request.current!.code, request.current!.method, true)}><RefreshCw size={16}/>Try again</button></div>}
        {!busy && (result || error) && <button ref={nextButton} className="button primary full camera-next" onClick={next}><ScanLine size={19}/>Scan next</button>}
      </div>
    </div>
    <div className="scanner-controls">
      <button data-autofocus className="button secondary" disabled={starting} onClick={() => running ? stop() : void start()}>{running ? <><CameraOff size={16}/>Stop camera</> : <><Camera size={16}/>Start camera</>}</button>
      {devices.length > 1 && <select aria-label="Camera" value={deviceId} onChange={e => { stop(); setDeviceId(e.target.value); }}><option value="">Back camera</option>{devices.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}</select>}
      <span className="scanner-count">{event.checked_in_count.toLocaleString()} / {event.attendee_count.toLocaleString()} in</span>
    </div>
    {cameraError && <div className="alert warning" role="alert">{cameraError}</div>}
    <form className="inline-form" onSubmit={e => { e.preventDefault(); void submit(code, 'manual'); }}>
      <label className="input-icon"><Keyboard size={16}/><input ref={codeInput} className="mono" aria-label="Ticket code" value={code} onChange={e => setCode(e.target.value)} disabled={showingFeedback} placeholder="Or type a ticket code" autoComplete="off" autoCapitalize="off" spellCheck={false}/></label>
      <button className="button secondary" disabled={showingFeedback || !code}>Check</button>
    </form>
    <details className="hint"><summary>Scanning tips</summary><p>Keep the whole code, including its white border, in view and hold still until it’s sharp. On a phone screen, turn the brightness up and tilt slightly to avoid glare. Laptop webcams work best 30–50 cm away.</p></details>
  </Modal>;
}

function cameraMessage(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
  if (name === 'NotAllowedError') return 'Camera access was blocked. Allow it in your browser’s site settings, or type ticket codes below.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found. Choose another camera, or type ticket codes below.';
  if (name === 'NotReadableError') return 'The camera is in use by another app. Close it and try again.';
  return message(error) + ' You can type ticket codes below.';
}
