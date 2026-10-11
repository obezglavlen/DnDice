import { useRef, useState } from 'react';
import type { InitiativeAction, InitiativeState, RoomSnapshot } from '../../shared/contracts.js';
import { api, ApiFailure, conflictMessage, errorMessage, json } from '../api.js';
export interface InitiativePanelProps { roomId: string; initiative: InitiativeState; isGM: boolean; disabled?: boolean; onSaved(initiative: InitiativeState): void }
export function InitiativePanel({ roomId, initiative, isGM, disabled = false, onSaved }: InitiativePanelProps) {
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  async function mutate(action: InitiativeAction) {
    if (!isGM || disabled || lock.current) return;
    lock.current = true; setPending(true); setError('');
    try {
      const saved = await api<InitiativeState>(`/api/rooms/${encodeURIComponent(roomId)}/initiative`, json('PATCH', { version: initiative.version, action }));
      onSaved(saved); if (action.type === 'add' || action.type === 'edit') { setEditing(null); setName(''); setValue(''); }
    } catch (failure) {
      setError(conflictMessage(failure));
      if (failure instanceof ApiFailure && failure.status === 409) {
        try { const snapshot = await api<RoomSnapshot>(`/api/rooms/${encodeURIComponent(roomId)}`); onSaved(snapshot.initiative); }
        catch (refreshError) { setError(`${conflictMessage(failure)} Refresh failed: ${errorMessage(refreshError)}`); }
      }
    } finally { lock.current = false; setPending(false); }
  }
  const inactive = disabled || pending;
  function reorder(index: number, direction: number) {
    const ids = initiative.entries.map(entry => entry.id);
    const other = index + direction;
    if (other < 0 || other >= ids.length) return;
    [ids[index], ids[other]] = [ids[other], ids[index]];
    void mutate({ type: 'reorder', ids });
  }
  return <section className="initiative-panel" aria-labelledby="initiative-title">
    <div className="section-heading"><div><span className="eyebrow">Turn order</span><h2 id="initiative-title">Initiative</h2></div><span className="round-badge" data-testid="initiative-round" data-round={initiative.round}>{initiative.round ? `Round ${initiative.round}` : 'Not started'}</span></div>
    <ol className="initiative-list">{initiative.entries.map((entry, index) => <li key={entry.id} className={entry.id === initiative.activeId ? 'active-turn' : ''} aria-current={entry.id === initiative.activeId ? 'step' : undefined}><span className="initiative-number">{entry.initiative}</span><div className="initiative-person"><strong>{entry.name}</strong>{entry.id === initiative.activeId && <span className="small">Current turn</span>}</div>{isGM && <div className="initiative-entry-controls"><button type="button" className="quiet" disabled={inactive} aria-label={`Edit ${entry.name} initiative`} onClick={() => { setEditing(entry.id); setName(entry.name); setValue(String(entry.initiative)); }}>Edit</button><button type="button" className="quiet" disabled={inactive || index === 0} aria-label={`Move ${entry.name} up`} onClick={() => reorder(index, -1)}>↑</button><button type="button" className="quiet" disabled={inactive || index === initiative.entries.length - 1} aria-label={`Move ${entry.name} down`} onClick={() => reorder(index, 1)}>↓</button><button type="button" className="quiet danger" disabled={inactive} aria-label={`Remove ${entry.name} from initiative`} onClick={() => void mutate({ type: 'remove', id: entry.id })}>×</button></div>}</li>)}</ol>
    {!initiative.entries.length && <p className="empty-inline">No encounter on the table.{isGM ? ' Add a character or NPC to begin.' : ' The GM will set the turn order.'}</p>}
    {isGM ? <><div className="encounter-controls"><button type="button" data-testid="initiative-start" disabled={inactive || !initiative.entries.length || Boolean(initiative.activeId)} onClick={() => void mutate({ type: 'start' })}>Start encounter</button><button type="button" className="primary" data-testid="initiative-next" disabled={inactive || !initiative.activeId} onClick={() => void mutate({ type: 'next' })}>Next turn →</button><button type="button" className="quiet" disabled={inactive || !initiative.round} onClick={() => { if (window.confirm('Reset this encounter to before the first turn? Entries are kept.')) void mutate({ type: 'reset' }); }}>Reset</button></div>
    <form className="initiative-add" onSubmit={event => { event.preventDefault(); if (!name.trim() || !value.trim() || !Number.isSafeInteger(Number(value))) { setError('Enter a name and a whole-number initiative.'); return; } void mutate(editing ? { type: 'edit', id: editing, name, initiative: Number(value) } : { type: 'add', name, initiative: Number(value) }); }}><label>{editing ? 'Edit entry name' : 'Entry name'}<input data-testid="initiative-name" value={name} onChange={e => setName(e.target.value)} required maxLength={80} disabled={inactive} placeholder="Character or NPC" /></label><label>Initiative value<input data-testid="initiative-value" type="number" step="1" value={value} onChange={e => setValue(e.target.value)} required disabled={inactive} /></label><button type="submit" data-testid="initiative-add" disabled={inactive}>{editing ? 'Save entry' : 'Add entry'}</button>{editing && <button type="button" className="quiet" onClick={() => { setEditing(null); setName(''); setValue(''); }}>Cancel</button>}</form></> : <p className="small muted">Turn order is managed by your GM.</p>}
    {error && <p className="error-box" role="alert">{error}</p>}
  </section>;
}
