import { useEffect, useRef, useState } from 'react';
import type { RollMode, RollReceipt, RollRequest, RollVisibility } from '../../shared/contracts.js';
import { api, errorMessage, json } from '../api.js';
export interface QuickRollProps { roomId: string; disabled?: boolean; onReceipt(receipt: RollReceipt): void; action?: Omit<RollRequest, 'requestId'> | null; onPending?(pending: boolean): void; announce?: boolean }
export function QuickRoll({ roomId, disabled = false, onReceipt, action, onPending, announce = true }: QuickRollProps) {
  const [expression, setExpression] = useState('d20');
  const [mode, setMode] = useState<RollMode>('normal');
  const [visibility, setVisibility] = useState<RollVisibility>('public');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<RollRequest | null>(null);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const failedRef = useRef(false);
  const lock = useRef(false);
  const lastAction = useRef(action);
  async function submit(request: RollRequest) {
    if (disabled || lock.current) return;
    lock.current = true; setPending(true); onPending?.(true); setError(''); setAnnouncement('');
    try {
      const receipt = await api<RollReceipt>(`/api/rooms/${encodeURIComponent(roomId)}/rolls`, json('POST', request));
      setFailed(null); failedRef.current = false; onReceipt(receipt); setAnnouncement(`${receipt.label}: ${receipt.total}. Accepted by the table.`);
    } catch (failure) { setFailed(request); failedRef.current = true; setError(errorMessage(failure)); }
    finally { lock.current = false; setPending(false); onPending?.(failedRef.current); }
  }
  useEffect(() => {
    if (action && action !== lastAction.current) {
      lastAction.current = action;
      if (!failed) void submit({ ...action, visibility, requestId: crypto.randomUUID() });
    }
  });
  return <section className="quick-roll" aria-labelledby="quick-roll-title">
    <div className="section-heading"><div><span className="eyebrow">Make your move</span><h2 id="quick-roll-title">Roll the dice</h2></div><span className="formula-hint">d20 · 2d6+3</span></div>
    <form onSubmit={event => { event.preventDefault(); if (!failed) void submit({ expression, mode, visibility, requestId: crypto.randomUUID(), label: 'Quick roll' }); }}>
      <label className="expression-field">Dice expression<input data-testid="roll-expression" value={expression} maxLength={200} onChange={e => setExpression(e.target.value)} disabled={pending || Boolean(failed)} required spellCheck={false} autoComplete="off" /></label>
      <div className="roll-options"><label>Roll mode<select data-testid="roll-mode" value={mode} onChange={e => setMode(e.target.value as RollMode)} disabled={pending || Boolean(failed)}><option value="normal">Normal</option><option value="advantage">Advantage</option><option value="disadvantage">Disadvantage</option></select></label>
      <label>Visibility<select data-testid="roll-visibility" value={visibility} onChange={e => setVisibility(e.target.value as RollVisibility)} disabled={pending || Boolean(failed)}><option value="public">Public · whole table</option><option value="gm">GM-only · you & GM</option></select></label>
      <button className="primary roll-button" data-testid="roll-submit" type="submit" disabled={disabled || pending || Boolean(failed) || !expression.trim()}>{pending ? 'Rolling…' : 'Roll dice'}<span aria-hidden="true">↗</span></button></div>
    </form>
    {disabled && <p className="muted">Rolling is unavailable while disconnected or this room is archived.</p>}
    {error && <div className="error-box" role="alert"><p>{error}</p><p className="small">No new result was confirmed. Retry uses the same request ID, never a second roll.</p><div className="button-row"><button type="button" onClick={() => failed && void submit(failed)} disabled={disabled || pending}>Retry same roll</button><button type="button" className="quiet" disabled={pending} onClick={() => { setFailed(null); failedRef.current = false; onPending?.(false); setError(''); }}>Discard request</button></div></div>}
    {announce && <p className="sr-only" role="status">{announcement}</p>}
  </section>;
}
