import { useEffect, useState } from 'react';
import type { Note, RoomSnapshot } from '../../shared/contracts.js';
import { api, conflictMessage, errorMessage, json } from '../api.js';
import { useUnsavedChanges } from '../hooks/useRoom.js';
export interface NotesPanelProps { roomId: string; privateNote: Note; sharedNote: Note; isGM: boolean; disabled?: boolean; onPrivateSaved?(note: Note): void; onSharedSaved?(note: Note): void }
function NoteEditor({ roomId, note, shared, readOnly, disabled, onSaved }: { roomId: string; note: Note; shared: boolean; readOnly: boolean; disabled: boolean; onSaved?(note: Note): void }) {
  const [base, setBase] = useState(note);
  const [text, setText] = useState(note.text);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const dirty = text !== base.text;
  useUnsavedChanges(!readOnly && dirty);
  useEffect(() => {
    if (note.version > base.version) {
      if (!dirty || readOnly) { setBase(note); setText(note.text); }
      else setError('A newer note arrived. Your draft is kept. Load the latest version before saving again.');
    }
  }, [note, base.version, dirty, readOnly]);
  const title = shared ? 'Shared session note' : 'Private note';
  const testId = shared ? 'shared-note' : 'private-note';
  async function save() {
    if (disabled || readOnly || pending) return;
    setPending(true); setError(''); setFeedback('');
    try {
      const saved = await api<Note>(`/api/rooms/${encodeURIComponent(roomId)}/notes/${shared ? 'shared' : 'me'}`, json('PUT', { text, version: base.version }));
      setBase(saved); setText(saved.text); setFeedback('Saved.'); onSaved?.(saved);
    } catch (failure) { setError(conflictMessage(failure)); } finally { setPending(false); }
  }
  async function reload() {
    setPending(true);
    try {
      const latest = shared ? (await api<RoomSnapshot>(`/api/rooms/${encodeURIComponent(roomId)}`)).sharedNote : await api<Note>(`/api/rooms/${encodeURIComponent(roomId)}/notes/me`);
      setBase(latest); setError(''); setFeedback('Latest revision loaded. Review your preserved draft before saving.');
    } catch (failure) { setError(errorMessage(failure)); } finally { setPending(false); }
  }
  return <section className="note-editor">
    <div className="section-heading"><h3>{shared ? 'Table notes' : 'Your notebook'}</h3><span className="stamp">{shared ? 'Shared' : 'Only you'}</span></div>
    <p className="small muted">{shared ? (readOnly ? 'The GM keeps this note for the whole table.' : 'Publish a plain-text note for everyone at the table.') : 'Private to your guest identity in this room.'}</p>
    <label>{title}<textarea data-testid={testId} value={text} maxLength={10000} rows={5} readOnly={readOnly} disabled={pending} onChange={e => { setText(e.target.value); setFeedback(''); }} placeholder={shared ? 'Places, clues, and the next destination…' : 'Things you want to remember…'} /></label>
    {!readOnly && <div className="note-footer"><button type="button" data-testid={`${testId}-save`} disabled={disabled || pending || !dirty} onClick={() => void save()}>{pending ? 'Saving…' : `Save ${shared ? 'shared' : 'private'} note`}</button><span className="small muted" role="status">{feedback || (dirty ? 'Unsaved draft' : `Revision ${base.version}`)}</span></div>}
    {error && <div className="error-box" role="alert"><p>{error}</p><button type="button" disabled={pending || disabled} onClick={() => void reload()}>Load latest version (keep draft)</button></div>}
  </section>;
}
export function NotesPanel({ roomId, privateNote, sharedNote, isGM, disabled = false, onPrivateSaved, onSharedSaved }: NotesPanelProps) {
  return <div className="notes-panel"><NoteEditor roomId={roomId} note={sharedNote} shared readOnly={!isGM} disabled={disabled} onSaved={onSharedSaved} /><NoteEditor roomId={roomId} note={privateNote} shared={false} readOnly={false} disabled={disabled} onSaved={onPrivateSaved} /></div>;
}
