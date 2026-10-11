import { useRef, useState } from 'react';
import type { RollReceipt } from '../../shared/contracts.js';
import { api, errorMessage } from '../api.js';
import { RollCard } from './RollCard.js';
export interface RollFeedProps { roomId: string; receipts: RollReceipt[]; onHistory(receipts: RollReceipt[]): void; onReplay?(receipt: RollReceipt): void }
export function RollFeed({ roomId, receipts, onHistory, onReplay }: RollFeedProps) {
  const [pending, setPending] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const ordered = [...receipts].sort((a, b) => b.sequence - a.sequence);
  async function older() {
    const oldest = ordered.at(-1);
    if (!oldest || lock.current) return;
    lock.current = true; setPending(true); setError('');
    try {
      const page = await api<RollReceipt[]>(`/api/rooms/${encodeURIComponent(roomId)}/rolls?before=${oldest.sequence}`);
      onHistory(page); if (page.length < 50) setExhausted(true);
    } catch (failure) { setError(errorMessage(failure)); } finally { lock.current = false; setPending(false); }
  }
  return <section className="roll-feed" aria-labelledby="roll-feed-title"><div className="section-heading"><div><span className="eyebrow">The table’s record</span><h2 id="roll-feed-title">Rolls</h2></div><span className="small muted">Newest first</span></div>
    {ordered.length ? <ol className="roll-feed-list">{ordered.map(receipt => <li key={receipt.id}><RollCard receipt={receipt} onReplay={onReplay} /></li>)}</ol> : <div className="feed-empty"><span aria-hidden="true">◇</span><h3>The first roll is yours.</h3><p>Make a quick roll above, or use an action from your character. Accepted results stay in this room.</p><p className="small muted">Only authorized public and GM-only receipts appear in your feed.</p></div>}
    {ordered.length > 0 && !exhausted && <button type="button" className="history-button" disabled={pending} onClick={() => void older()}>{pending ? 'Loading history…' : 'Load older rolls'}</button>}
    {exhausted && <p className="history-end small muted">Beginning of the room’s roll record.</p>}{error && <p className="error-box" role="alert">{error}</p>}
  </section>;
}
