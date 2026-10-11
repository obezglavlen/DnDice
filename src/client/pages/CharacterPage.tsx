import { useEffect, useState } from 'react';
import type { Character, CharacterInput } from '../../shared/contracts.js';
import { validateCharacter } from '../../shared/validation.js';
import { api, conflictMessage, errorMessage, json } from '../api.js';
import { useUnsavedChanges } from '../hooks/useRoom.js';
import { PresetEditor } from '../components/PresetEditor.js';

export interface CharacterPageProps { characterId?: string; onSaved?(character: Character): void; onNavigate?(path: string): void }
const emptySheet: CharacterInput = { name: '', ancestry: '', className: '', level: 1, hp: 0, maxHp: 0, ac: 0, speed: 0, modifiers: { strength: 0, dexterity: 0, constitution: 0, intelligence: 0, wisdom: 0, charisma: 0 } };
function sheetOf(character: Character): CharacterInput {
  const { name, ancestry, className, level, hp, maxHp, ac, speed, modifiers } = character;
  return { name, ancestry, className, level, hp, maxHp, ac, speed, modifiers };
}
export function CharacterPage({ characterId, onSaved, onNavigate }: CharacterPageProps) {
  const [saved, setSaved] = useState<Character | null>(null);
  const [draft, setDraft] = useState<CharacterInput>(emptySheet);
  const [loading, setLoading] = useState(Boolean(characterId));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [modifierName, setModifierName] = useState('');
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved ? sheetOf(saved) : emptySheet);
  useUnsavedChanges(dirty);
  useEffect(() => {
    if (!characterId) return;
    const controller = new AbortController();
    void api<Character>(`/api/characters/${encodeURIComponent(characterId)}`, { signal: controller.signal }).then(character => { setSaved(character); setDraft(sheetOf(character)); }).catch(failure => { if (!controller.signal.aborted) setError(errorMessage(failure)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [characterId]);
  const update = <K extends keyof CharacterInput>(key: K, value: CharacterInput[K]) => { setDraft(previous => ({ ...previous, [key]: value })); setFeedback(''); };
  async function save() {
    if (pending) return;
    const numbers = [draft.level, draft.hp, draft.maxHp, draft.ac, draft.speed, ...Object.values(draft.modifiers)];
    if (!draft.name.trim() || numbers.some(number => !Number.isSafeInteger(number))) { setError('Enter a name and whole numbers for every numeric field.'); return; }
    try { validateCharacter(draft); } catch (failure) { setError(errorMessage(failure)); return; }
    setPending(true); setError(''); setFeedback('');
    try {
      const character = await api<Character>(saved ? `/api/characters/${encodeURIComponent(saved.id)}` : '/api/characters', json(saved ? 'PATCH' : 'POST', { ...draft, ...(saved ? { version: saved.version } : {}) }));
      setSaved(character); setDraft(sheetOf(character)); setFeedback('Character saved. Future actions use these saved modifiers.'); onSaved?.(character);
    } catch (failure) { setError(conflictMessage(failure)); }
    finally { setPending(false); }
  }
  async function reload() {
    if (!saved) return;
    setPending(true);
    try { const latest = await api<Character>(`/api/characters/${encodeURIComponent(saved.id)}`); setSaved(latest); setError(''); setFeedback('Latest revision loaded. Your draft is still here; review before saving.'); }
    catch (failure) { setError(errorMessage(failure)); } finally { setPending(false); }
  }
  async function remove() {
    if (!saved || !window.confirm(`Delete ${saved.name} and its actions? It leaves all rooms; past rolls remain. This cannot be undone.`)) return;
    setPending(true);
    try { await api(`/api/characters/${encodeURIComponent(saved.id)}`, json('DELETE', { version: saved.version })); setDraft(emptySheet); setSaved(null); onNavigate?.('/'); }
    catch (failure) { setError(errorMessage(failure)); } finally { setPending(false); }
  }
  if (loading) return <p className="loading" role="status">Opening your character sheet…</p>;
  if (characterId && !saved) return <div className="error-box" role="alert">{error || 'Character unavailable.'}<button onClick={() => onNavigate?.('/')}>Return to journal</button></div>;
  return <main className="character-page page-width">
    <div className="page-heading"><div><span className="eyebrow">Character library / {saved ? 'Edit sheet' : 'New sheet'}</span><h1>{saved?.name || 'A new character'}</h1><p>Manual values. Your table decides the rules.</p></div><button type="button" className="quiet" onClick={() => onNavigate?.('/')}>← Journal</button></div>
    <form className="sheet panel" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="section-heading"><h2>Identity & vitals</h2><span className="stamp">{dirty ? 'Unsaved draft' : saved ? `Revision ${saved.version}` : 'Blank sheet'}</span></div>
      <fieldset disabled={pending}><legend className="sr-only">Character fields</legend>
      <div className="identity-grid"><label>Character name<input data-testid="character-name" value={draft.name} onChange={e => update('name', e.target.value)} required maxLength={80} /></label><label>Ancestry<input value={draft.ancestry} onChange={e => update('ancestry', e.target.value)} maxLength={80} /></label><label>Class<input value={draft.className} onChange={e => update('className', e.target.value)} maxLength={80} /></label></div>
      <div className="vital-grid">{(['level', 'hp', 'maxHp', 'ac', 'speed'] as const).map(key => <label key={key}>{({ level: 'Level', hp: 'Current HP', maxHp: 'Maximum HP', ac: 'Armor class', speed: 'Speed' })[key]}<input type="number" step="1" value={Number.isNaN(draft[key]) ? '' : draft[key]} min={key === 'level' ? 1 : key === 'hp' ? undefined : 0} onChange={e => update(key, e.target.value === '' ? NaN : Number(e.target.value))} required /></label>)}</div>
      <div className="section-heading"><div><h2>Modifiers</h2><p className="small muted">Enter bonuses explicitly. No ability-score calculations are applied.</p></div></div>
      <div className="modifier-grid">{Object.entries(draft.modifiers).map(([key, value]) => <div className="modifier-field" key={key}><label>{key}<input aria-label={`${key} modifier`} type="number" step="1" value={Number.isNaN(value) ? '' : value} required onChange={e => update('modifiers', { ...draft.modifiers, [key]: e.target.value === '' ? NaN : Number(e.target.value) })} /></label><button className="quiet remove-control" type="button" aria-label={`Remove ${key} modifier`} onClick={() => { const next = { ...draft.modifiers }; delete next[key]; update('modifiers', next); }}>×</button></div>)}</div>
      <div className="button-row modifier-add"><label>New modifier key<input value={modifierName} onChange={e => setModifierName(e.target.value)} placeholder="e.g. perception" maxLength={40} /></label><button type="button" disabled={!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(modifierName) || modifierName in draft.modifiers} onClick={() => { update('modifiers', { ...draft.modifiers, [modifierName]: 0 }); setModifierName(''); }}>Add modifier</button></div>
      </fieldset>
      {error && <div className="error-box" role="alert">{error}{saved && <button type="button" onClick={() => void reload()} disabled={pending}>Load latest version (keep draft)</button>}</div>}
      <div className="sheet-footer"><button type="submit" className="primary" data-testid="character-save" disabled={pending || (!dirty && Boolean(saved))}>{pending ? 'Saving…' : 'Save character'}</button><p role="status" className="small">{feedback || (dirty ? 'Unsaved changes' : 'Saved values are ready to use.')}</p>{saved && <button className="danger quiet" type="button" disabled={pending} onClick={() => void remove()}>Delete character</button>}</div>
    </form>
    {saved ? <PresetEditor character={saved} disabled={pending || dirty} onSaved={character => { setSaved(character); onSaved?.(character); }} /> : <p className="muted">Save your character to add named actions.</p>}
  </main>;
}
