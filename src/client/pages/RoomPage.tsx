import { useEffect, useRef, useState } from 'react';
import type { Character, GuestSession, RollReceipt, RollRequest, RoomSnapshot, ThemeName } from '../../shared/contracts.js';
import { api, errorMessage, json } from '../api.js';
import { useRoom } from '../hooks/useRoom.js';
import { CharacterPanel } from '../components/CharacterPanel.js';
import { QuickRoll } from '../components/QuickRoll.js';
import { RollFeed } from '../components/RollFeed.js';
import { InitiativePanel } from '../components/InitiativePanel.js';
import { NotesPanel } from '../components/NotesPanel.js';
import { DiceTray } from '../components/DiceTray.js';
export interface RoomPageProps { roomId: string; session: GuestSession; theme: ThemeName; animationEnabled: boolean; inviteUrl?: string; onNavigate(path: string): void }
export function RoomPage({ roomId, session, theme, animationEnabled, inviteUrl, onNavigate }: RoomPageProps) {
  const room = useRoom(roomId);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [tab, setTab] = useState<'character' | 'rolls' | 'session'>('rolls');
  const [action, setAction] = useState<Omit<RollRequest, 'requestId'> | null>(null);
  const [rollBusy, setRollBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [invitation, setInvitation] = useState(inviteUrl ?? '');
  const [trayReceipt, setTrayReceipt] = useState<RollReceipt | null>(null);
  const [replayKey, setReplayKey] = useState(0);
  const autoReceipt = useRef<string | null>(null);
  const lock = useRef(false);
  const ownRevision = room.snapshot?.members.find(member => member.sessionId === session.id)?.character?.version;
  useEffect(() => {
    const controller = new AbortController();
    void api<Character[]>('/api/characters', { signal: controller.signal }).then(setCharacters).catch(failure => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, [ownRevision]);
  useEffect(() => {
    if (room.animationReceipt && room.animationReceipt.id !== autoReceipt.current) {
      autoReceipt.current = room.animationReceipt.id; setTrayReceipt(room.animationReceipt);
    }
  }, [room.animationReceipt]);
  useEffect(() => {
    if (tab !== 'session') return;
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setTab('rolls'); };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [tab]);
  const snapshot = room.snapshot;
  const disabled = !room.connected || Boolean(snapshot?.room.archived);
  async function mutate(work: () => Promise<void>) {
    if (disabled || lock.current) return;
    lock.current = true; setBusy(true); setError(''); setFeedback('');
    try { await work(); } catch (failure) { setError(errorMessage(failure)); } finally { lock.current = false; setBusy(false); }
  }
  async function mutateDelete() {
    if (!room.connected || lock.current || !snapshot || snapshot.room.gmId !== session.id) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await api<void>(`/api/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' });
      room.dispatch({ type: 'event', event: { kind: 'room-deleted', roomId } });
    } catch (failure) { setError(errorMessage(failure)); }
    finally { lock.current = false; setBusy(false); }
  }
  if (room.deleted) return <main className="page-width room-loading" role="status">
    <h1>This room was permanently removed.</h1>
    <p>Its invitation, rolls, initiative and notes are no longer available.</p>
    <button type="button" onClick={() => onNavigate('/')}>Return to journal</button>
  </main>;
  if (!snapshot) return <main className="page-width room-loading"><span className="eyebrow">Connecting to the table</span><h1>Opening your room…</h1>{room.error ? <div className="error-box" role="alert"><p>{room.error}</p><button type="button" onClick={room.reconnect}>Retry connection</button></div> : <p role="status">Restoring authorized history and session tools.</p>}<button type="button" className="quiet" onClick={() => onNavigate('/')}>← Back to journal</button></main>;
  const isGM = snapshot.room.gmId === session.id;
  return <main className="room-page" data-tab={tab}>
    <div className="room-heading"><div><button type="button" className="quiet back-journal" onClick={() => onNavigate('/')}>← Journal</button><span className="eyebrow">{isGM ? 'Game master’s table' : 'Player’s table'}</span><h1>{snapshot.room.title}</h1></div><div className="room-status"><span className={`connection-state ${room.connected ? 'connected' : 'disconnected'}`} role="status">{room.connected ? 'Live at the table' : 'Disconnected · no offline queue'}</span><span className="stamp">{snapshot.room.archived ? 'Archived · read only' : isGM ? 'GM' : 'Player'}</span><button type="button" className="session-toggle" aria-expanded={tab === 'session'} onClick={() => setTab(tab === 'session' ? 'rolls' : 'session')}>Session tools</button></div></div>
    {!room.connected && <div className="connection-banner"><p>{room.error || 'Reconnecting… Saved content is readable. Mutations are disabled.'}</p><button type="button" onClick={room.reconnect}>Reconnect</button></div>}
    {snapshot.room.archived && <p className="archive-banner">This room is archived. Its receipts and saved notes remain available; no new changes are accepted.</p>}
    {error && <div className="error-box" role="alert"><p>{error}</p><button type="button" className="quiet" onClick={() => setError('')}>Dismiss</button></div>}<p className="sr-only" role="status">{feedback}</p><p className="sr-only" role="status" aria-atomic="true">{room.animationReceipt ? `${room.animationReceipt.authorName}, ${room.animationReceipt.label}: ${room.animationReceipt.total}. Accepted by the table.` : ''}</p>
    <nav className="room-tabs" aria-label="Room panels">{(['character', 'rolls', 'session'] as const).map(panel => <button type="button" key={panel} aria-pressed={tab === panel} onClick={() => setTab(panel)}>{panel === 'character' ? 'Character' : panel === 'rolls' ? 'Rolls' : 'Session'}</button>)}</nav>
    <div className="table-layout"><aside className="character-column panel"><CharacterPanel snapshot={snapshot} session={session} characters={characters} disabled={disabled || busy || rollBusy} onNavigate={onNavigate} onAttach={characterId => void mutate(async () => { const next = await api<RoomSnapshot>(`/api/rooms/${encodeURIComponent(roomId)}/character`, json('PATCH', { characterId })); room.dispatch({ type: 'snapshot', snapshot: next }); })} onRoll={next => { if (!disabled && !rollBusy) { setAction(next); setTab('rolls'); } }} /></aside>
    <div className="rolls-column"><QuickRoll roomId={roomId} announce={false} disabled={disabled} action={action} onPending={setRollBusy} onReceipt={receipt => room.dispatch({ type: 'receipt', receipt })} /><div className="room-dice-tray"><DiceTray receipt={trayReceipt} theme={theme} enabled={animationEnabled} replayKey={replayKey} /></div><RollFeed roomId={roomId} receipts={snapshot.rolls} onHistory={receipts => room.dispatch({ type: 'history', receipts })} onReplay={receipt => { setTrayReceipt(receipt); setReplayKey(key => key + 1); }} /></div>
    <aside className="session-column panel" aria-label="Session tools"><div className="session-drawer-heading"><h2>Session tools</h2><button type="button" className="quiet" onClick={() => setTab('rolls')}>Close session tools</button></div><InitiativePanel roomId={roomId} initiative={snapshot.initiative} isGM={isGM} disabled={disabled || busy} onSaved={initiative => room.dispatch({ type: 'event', event: { kind: 'initiative', roomId, initiative } })} />
      <section className="presence-panel"><div className="section-heading"><h3>At the table</h3><span className="small muted">{snapshot.members.filter(member => member.present).length} present</span></div><ul>{snapshot.members.map(member => <li key={member.sessionId}><span className={`presence-dot ${member.present ? 'present' : ''}`} aria-hidden="true" /><span><strong>{member.displayName}{member.sessionId === session.id ? ' (you)' : ''}</strong><span className="small muted">{member.sessionId === snapshot.room.gmId ? 'GM' : member.character?.name || 'Player'} · {member.present ? 'Present' : 'Away'} · {member.sessionId.slice(0, 6)}</span></span></li>)}</ul></section>
      <NotesPanel roomId={roomId} isGM={isGM} privateNote={snapshot.privateNote} sharedNote={snapshot.sharedNote} disabled={disabled || busy} onPrivateSaved={note => room.dispatch({ type: 'private-note', note })} onSharedSaved={note => room.dispatch({ type: 'event', event: { kind: 'shared-note', roomId, note } })} />
      {isGM && <details className="room-admin"><summary>Room & invitation controls</summary><p className="small muted">Invitations grant a player seat, never GM access. Rotating invalidates old links without removing existing members.</p>{invitation && <label>Invitation link<input value={invitation} readOnly onFocus={event => event.target.select()} /><button type="button" onClick={() => { if (navigator.clipboard) void navigator.clipboard.writeText(invitation).then(() => setFeedback('Invitation copied.')).catch(() => setError('Copy is unavailable. Select and copy the invitation link above.')); else setError('Select and copy the invitation link above.'); }}>Copy invitation</button></label>}<div className="button-row"><button type="button" disabled={disabled || busy} onClick={() => { if (window.confirm('Rotate the invitation? Old links stop working. Current members keep their seats.')) void mutate(async () => { const result = await api<{ inviteUrl: string }>(`/api/rooms/${encodeURIComponent(roomId)}/invite/rotate`, json('POST', {})); setInvitation(result.inviteUrl); setFeedback('Invitation rotated. Share the new link.'); }); }}>Rotate invite</button><button type="button" className="danger" disabled={disabled || busy} onClick={() => { if (window.dispatchEvent(new Event('table:navigate', { cancelable: true })) && window.confirm('Archive this room? New joins and all changes stop. Saved history stays available.')) void mutate(async () => { const next = await api<RoomSnapshot>(`/api/rooms/${encodeURIComponent(roomId)}/archive`, json('POST', {})); room.dispatch({ type: 'snapshot', snapshot: next }); }); }}>Archive room</button><button type="button" className="danger" data-testid="delete-room" disabled={!room.connected || busy} onClick={() => { if (!window.dispatchEvent(new Event('table:navigate', { cancelable: true }))) return; if (window.confirm(`Permanently delete ${snapshot.room.title}? All members lose access. Rolls, notes and initiative are erased. This cannot be undone.`)) void mutateDelete(); }}>Delete room</button></div></details>}
    </aside></div>{tab === 'session' && <button type="button" className="session-backdrop" tabIndex={-1} aria-label="Close session tools" onClick={() => setTab('rolls')} />}
  </main>;
}
