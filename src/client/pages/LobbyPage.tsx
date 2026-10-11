import { useEffect, useRef, useState } from 'react';
import type { Character, CreatedRoom, GuestSession, RoomSnapshot, RoomSummary } from '../../shared/contracts.js';
import { api, errorMessage, json } from '../api.js';
export interface LobbyPageProps { session: GuestSession | null; onSession(session: GuestSession): void; onNavigate(path: string, inviteUrl?: string): void; inviteToken?: string }
export function LobbyPage({ session, onSession, onNavigate, inviteToken = '' }: LobbyPageProps) {
  const [displayName, setDisplayName] = useState(session?.displayName ?? '');
  const [title, setTitle] = useState('');
  const [token, setToken] = useState(inviteToken);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(Boolean(session));
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [refresh, setRefresh] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController(); setLoading(true);
    void Promise.all([api<RoomSummary[]>('/api/rooms', { signal: controller.signal }), api<Character[]>('/api/characters', { signal: controller.signal })]).then(([joined, owned]) => { setRooms(joined); setCharacters(owned); }).catch(failure => { if (!controller.signal.aborted) setError(errorMessage(failure)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [session?.id, refresh]);
  async function perform(kind: string, work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setPending(kind); setError(''); setFeedback('');
    try { await work(); } catch (failure) { setError(errorMessage(failure)); }
    finally { lock.current = false; setPending(''); }
  }
  async function join() {
    let invite = token;
    if (invite.includes('#')) {
      try { invite = new URLSearchParams(new URL(invite, window.location.origin).hash.slice(1)).get('invite') ?? ''; }
      catch { throw new Error('Paste an invitation link or its invitation token.'); }
    }
    if (!invite) throw new Error('An invitation token is required.');
    const snapshot = await api<RoomSnapshot>('/api/rooms/join', json('POST', { token: invite }));
    onNavigate(`/rooms/${encodeURIComponent(snapshot.room.id)}`);
  }
  return <main className="lobby page-width">
    <div className="page-heading"><div><span className="eyebrow">Table Companion / Journal</span><h1>Your place at the table.</h1><p>Gather the party. Keep the sheet, the dice, and the story together.</p></div><span className="journal-mark" aria-hidden="true">TC<br /><small>FIELD JOURNAL</small></span></div>
    <form className="identity-strip" onSubmit={event => { event.preventDefault(); void perform('identity', async () => { const guest = await api<GuestSession>('/api/session', json(session ? 'PATCH' : 'POST', { displayName })); onSession(guest); setFeedback('Display name saved.'); }); }}><div><span className="eyebrow">Your identity</span><p className="small muted">Saved in this browser. Clearing its cookie loses access to your rooms and characters.</p></div><label>Display name<input data-testid="display-name" value={displayName} onChange={e => setDisplayName(e.target.value)} required maxLength={80} disabled={Boolean(pending)} autoComplete="nickname" placeholder="What should the party call you?" /></label><button type="submit" data-testid="save-display-name" disabled={Boolean(pending) || !displayName.trim() || displayName === session?.displayName}>{pending === 'identity' ? 'Saving…' : 'Save display name'}</button></form>
    {error && <div className="error-box" role="alert"><p>{error}</p>{session && <button type="button" onClick={() => { setError(''); setRefresh(value => value + 1); }}>Reload journal</button>}</div>}<p className="small" role="status">{feedback}</p>
    <div className="journal-layout"><div className="journal-records"><section className="journal-section" aria-labelledby="rooms-title"><div className="section-heading"><div><span className="eyebrow">01 / Gatherings</span><h2 id="rooms-title">Your rooms</h2></div>{loading && <span role="status" className="small">Loading…</span>}</div>
      {rooms.length ? <ul className="journal-list">{rooms.map(room => <li key={room.id}><button className="journal-entry" type="button" onClick={() => onNavigate(`/rooms/${encodeURIComponent(room.id)}`)}><span><strong>{room.title}</strong><span className="small muted">{room.gmId === session?.id ? 'You are the GM' : 'Player'} · {room.archived ? 'Archived · read only' : 'Persistent room'}</span></span><span aria-hidden="true">↗</span></button>{room.gmId === session?.id && <button type="button" className="quiet danger journal-delete" aria-label={`Delete room ${room.title}`} disabled={Boolean(pending)} onClick={() => { if (!window.confirm(`Permanently delete ${room.title}? Everyone loses access to its rolls and notes. This cannot be undone.`)) return; void perform(`room-${room.id}`, async () => { await api<void>(`/api/rooms/${encodeURIComponent(room.id)}`, { method: 'DELETE' }); setRooms(previous => previous.filter(item => item.id !== room.id)); setFeedback('Room permanently deleted.'); }); }}>Delete</button>}</li>)}</ul> : !loading && <div className="journal-empty"><h3>A table is waiting to happen.</h3><p>{session ? 'Create your own room or join a friend’s invitation. Your rooms will stay here.' : 'Save your display name first, then create or join a room.'}</p></div>}
    </section><section className="journal-section" aria-labelledby="library-title"><div className="section-heading"><div><span className="eyebrow">02 / The party</span><h2 id="library-title">Character library</h2></div><button type="button" data-testid="character-new" disabled={!session || Boolean(pending)} onClick={() => onNavigate('/characters/new')}>New character</button></div>
      {characters.length ? <ul className="journal-list">{characters.map(character => <li key={character.id}><button className="journal-entry" type="button" onClick={() => onNavigate(`/characters/${encodeURIComponent(character.id)}`)}><span><strong>{character.name}</strong><span className="small muted">{[character.ancestry, character.className, `Level ${character.level}`].filter(Boolean).join(' · ')}</span></span><span aria-hidden="true">Edit →</span></button><button type="button" className="quiet danger journal-delete" aria-label={`Delete character ${character.name}`} disabled={Boolean(pending)} onClick={() => { if (!window.confirm(`Delete ${character.name} and all saved actions? The character will leave every room. Past rolls remain. This cannot be undone.`)) return; void perform(`character-${character.id}`, async () => { await api<void>(`/api/characters/${encodeURIComponent(character.id)}`, { method: 'DELETE' }); setCharacters(previous => previous.filter(item => item.id !== character.id)); setFeedback('Character deleted. Past rolls remain.'); }); }}>Delete</button></li>)}</ul> : !loading && <div className="journal-empty compact"><h3>A blank sheet, a new story.</h3><p>No characters yet. Add one with the values used at your table.</p></div>}
    </section></div><aside className="lobby-actions"><section className="panel room-creation"><span className="eyebrow">Take the GM’s seat</span><h2>Open a room</h2><p className="muted">A persistent space for your party’s rolls, initiative, and notes.</p><form onSubmit={event => { event.preventDefault(); void perform('create', async () => { const created = await api<CreatedRoom>('/api/rooms', json('POST', { title })); onNavigate(`/rooms/${encodeURIComponent(created.snapshot.room.id)}`, created.inviteUrl); }); }}><label>Room title<input data-testid="room-title" value={title} onChange={e => setTitle(e.target.value)} required maxLength={100} disabled={!session || Boolean(pending)} placeholder="Name your gathering" /></label><button className="primary full-width" type="submit" data-testid="create-room" disabled={!session || Boolean(pending) || !title.trim()}>{pending === 'create' ? 'Creating…' : 'Create room'}</button></form></section>
    <section className="join-section"><span className="eyebrow">Pull up a chair</span><h2>Join the party</h2><p className="muted small">Have an invitation? Paste the link or token from your GM.</p><form onSubmit={event => { event.preventDefault(); void perform('join', join); }}><label>Invitation link or token<input data-testid="join-token" value={token} onChange={e => setToken(e.target.value)} required disabled={!session || Boolean(pending)} spellCheck={false} autoComplete="off" /></label><button type="submit" data-testid="join-room" className="full-width" disabled={!session || Boolean(pending) || !token}>{pending === 'join' ? 'Joining…' : 'Join room'}</button></form></section></aside></div>
    <footer className="journal-footer"><span>Nothing rolls until you do.</span><span>Guest identity · personal library · shared table</span></footer>
  </main>;
}
