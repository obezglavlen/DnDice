import { useState } from 'react';
import type { Character, Preset, PresetInput, PresetStep, RollMode } from '../../shared/contracts.js';
import { api, conflictMessage, errorMessage, json } from '../api.js';
import { useUnsavedChanges } from '../hooks/useRoom.js';
export interface PresetEditorProps { character: Character; disabled?: boolean; onSaved(character: Character): void }
const firstStep = (): PresetStep => ({ name: 'Roll', expression: 'd20', mode: 'normal' });
export function PresetEditor({ character, disabled = false, onSaved }: PresetEditorProps) {
  const [draft, setDraft] = useState<PresetInput | null>(null);
  const [editing, setEditing] = useState<Preset | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(editing ? { name: editing.name, steps: editing.steps } : { name: '', steps: [firstStep()] });
  useUnsavedChanges(dirty);
  function begin(preset?: Preset) {
    if (dirty && !window.confirm('Discard your unsaved action?')) return;
    setEditing(preset ?? null); setDraft(preset ? { name: preset.name, steps: preset.steps.map(step => ({ ...step })) } : { name: '', steps: [firstStep()] }); setError(''); setFeedback('');
  }
  function stepChange(index: number, change: Partial<PresetStep>) { setDraft(previous => previous && ({ ...previous, steps: previous.steps.map((step, i) => i === index ? { ...step, ...change } : step) })); }
  async function save() {
    if (!draft || disabled || pending) return;
    if (!draft.name.trim() || draft.steps.some(step => !step.name.trim() || !step.expression.trim() || (step.bonus !== undefined && !Number.isSafeInteger(step.bonus)) || (step.modifierKey && !(step.modifierKey in character.modifiers)))) { setError('Give the action and each step a name, a formula, and valid saved modifiers. Bonuses must be whole numbers.'); return; }
    setPending(true); setError('');
    try {
      const path = `/api/characters/${encodeURIComponent(character.id)}/presets${editing ? `/${encodeURIComponent(editing.id)}` : ''}`;
      const preset = await api<Preset>(path, json(editing ? 'PATCH' : 'POST', { ...draft, ...(editing ? { version: editing.version } : {}) }));
      onSaved({ ...character, presets: editing ? character.presets.map(item => item.id === preset.id ? preset : item) : [...character.presets, preset] });
      setDraft(null); setEditing(null); setFeedback('Action saved. Attack and damage remain separate rolls.');
      try { onSaved(await api<Character>(`/api/characters/${encodeURIComponent(character.id)}`)); }
      catch (refreshError) { setError(`Action was saved, but the latest sheet could not be loaded: ${errorMessage(refreshError)}`); }
    } catch (failure) { setError(conflictMessage(failure)); } finally { setPending(false); }
  }
  async function reloadAction() {
    if (!editing) return;
    setPending(true);
    try {
      const latest = await api<Character>(`/api/characters/${encodeURIComponent(character.id)}`);
      const preset = latest.presets.find(item => item.id === editing.id);
      if (!preset) { setError('This action was deleted elsewhere. Your draft is kept; save it as a new action.'); setEditing(null); }
      else { setEditing(preset); setError(''); setFeedback('Latest action revision loaded. Review your preserved draft before saving.'); }
      onSaved(latest);
    } catch (failure) { setError(errorMessage(failure)); } finally { setPending(false); }
  }
  async function remove(preset: Preset) {
    if (!window.confirm(`Delete the ${preset.name} action?`)) return;
    setPending(true);
    try { await api(`/api/characters/${encodeURIComponent(character.id)}/presets/${encodeURIComponent(preset.id)}`, json('DELETE', { version: preset.version })); onSaved({ ...character, presets: character.presets.filter(item => item.id !== preset.id) });
      try { onSaved(await api<Character>(`/api/characters/${encodeURIComponent(character.id)}`)); } catch (refreshError) { setError(`Action was deleted, but the latest sheet could not be loaded: ${errorMessage(refreshError)}`); }
    }
    catch (failure) { setError(errorMessage(failure)); } finally { setPending(false); }
  }
  return <section className="panel preset-editor" aria-labelledby="preset-editor-title">
    <div className="section-heading"><div><span className="eyebrow">Ready for the table</span><h2 id="preset-editor-title">Named actions</h2></div><button type="button" disabled={disabled || pending} onClick={() => begin()}>New action</button></div>
    <p className="muted small">One roll, or an attack with a separate damage step. Linked modifiers use your saved sheet.</p>
    {disabled && <p className="small">Save sheet changes before editing actions.</p>}
    <ul className="preset-list">{character.presets.map(preset => <li key={preset.id}><div><strong>{preset.name}</strong><span className="small muted">{preset.steps.map(step => step.name).join(' / ')}</span></div><div className="button-row"><button type="button" disabled={disabled || pending} aria-label={`Edit ${preset.name} action`} onClick={() => begin(preset)}>Edit</button><button type="button" className="quiet danger" disabled={disabled || pending} aria-label={`Delete ${preset.name} action`} onClick={() => void remove(preset)}>Delete</button></div></li>)}</ul>
    {!character.presets.length && !draft && <p className="empty-inline">No saved actions yet. Start with a check, attack, or damage roll.</p>}
    {draft && <form className="action-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={pending || disabled}><legend>{editing ? 'Edit action' : 'New action'}</legend><label>Action name<input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} required maxLength={80} /></label>
      {draft.steps.map((step, index) => <div className="preset-step" key={index}><h3>Step {index + 1}</h3><div className="form-grid"><label>Step {index + 1} name<input value={step.name} onChange={e => stepChange(index, { name: e.target.value })} required maxLength={80} /></label><label>Step {index + 1} expression<input value={step.expression} onChange={e => stepChange(index, { expression: e.target.value })} required maxLength={200} spellCheck={false} /></label><label>Step {index + 1} modifier<select value={step.modifierKey ?? ''} onChange={e => { const next = { ...step }; if (e.target.value) next.modifierKey = e.target.value; else delete next.modifierKey; setDraft({ ...draft, steps: draft.steps.map((old, i) => i === index ? next : old) }); }}><option value="">No linked modifier</option>{Object.keys(character.modifiers).map(key => <option key={key} value={key}>{key} ({character.modifiers[key] >= 0 ? '+' : ''}{character.modifiers[key]})</option>)}</select></label><label>Step {index + 1} flat bonus<input type="number" step="1" value={step.bonus ?? ''} onChange={e => { const next = { ...step }; if (e.target.value === '') delete next.bonus; else next.bonus = Number(e.target.value); setDraft({ ...draft, steps: draft.steps.map((old, i) => i === index ? next : old) }); }} /></label><label>Step {index + 1} mode<select value={step.mode} onChange={e => stepChange(index, { mode: e.target.value as RollMode })}><option value="normal">Normal</option><option value="advantage">Advantage</option><option value="disadvantage">Disadvantage</option></select></label></div></div>)}
      <div className="button-row">{draft.steps.length === 1 ? <button type="button" onClick={() => setDraft({ ...draft, steps: [...draft.steps, { name: 'Damage', expression: 'd6', mode: 'normal' }] })}>Add damage step</button> : <button type="button" onClick={() => setDraft({ ...draft, steps: [draft.steps[0]] })}>Remove damage step</button>}<button className="primary" type="submit">{pending ? 'Saving…' : 'Save action'}</button><button className="quiet" type="button" onClick={() => { if (!dirty || window.confirm('Discard your unsaved action?')) { setDraft(null); setEditing(null); } }}>Cancel</button></div></fieldset>
    </form>}
    {error && <div className="error-box" role="alert"><p>{error}</p>{editing && <button type="button" disabled={disabled || pending} onClick={() => void reloadAction()}>Load latest action (keep draft)</button>}</div>}<p className="small" role="status">{feedback}</p>
  </section>;
}
