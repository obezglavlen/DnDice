import type { InitiativeEntry, InitiativeState } from './contracts.js';
import { ValidationError, validateDisplayName } from './validation.js';

function validateEntries(entries: InitiativeEntry[]): void {
  if (!Array.isArray(entries)) throw new ValidationError('Initiative entries must be an array');
  const ids = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null || typeof entry.id !== 'string' || !entry.id.trim()) throw new ValidationError('Initiative entries require a non-empty ID');
    validateDisplayName(entry.name);
    if (!Number.isSafeInteger(entry.initiative)) throw new ValidationError('Initiative must be a safe integer');
    if (ids.has(entry.id)) throw new ValidationError('Initiative entry IDs must be unique');
    ids.add(entry.id);
  }
}

function validateState(state: InitiativeState): void {
  validateEntries(state.entries);
  if (!Number.isSafeInteger(state.round) || state.round < 0) throw new ValidationError('Round must be a non-negative safe integer');
  if (!Number.isSafeInteger(state.version) || state.version < 0) throw new ValidationError('Version must be a non-negative safe integer');
  if (state.activeId !== null && !state.entries.some((entry) => entry.id === state.activeId)) throw new ValidationError('Active initiative entry does not exist');
  if ((state.activeId === null) !== (state.round === 0)) throw new ValidationError('Active turn and round are inconsistent');
}

export function sortEntries(entries: InitiativeEntry[]): InitiativeEntry[] {
  validateEntries(entries);
  return [...entries].sort((left, right) => right.initiative - left.initiative);
}

export function startInitiative(state: InitiativeState): InitiativeState {
  validateState(state);
  const entries = sortEntries(state.entries);
  return { ...state, entries, activeId: entries[0]?.id ?? null, round: entries.length ? 1 : 0 };
}

export function resetInitiative(state: InitiativeState): InitiativeState {
  validateState(state);
  return { ...state, entries: [...state.entries], activeId: null, round: 0 };
}

export function removeInitiativeEntry(state: InitiativeState, id: string): InitiativeState {
  validateState(state);
  const index = state.entries.findIndex((entry) => entry.id === id);
  const entries = state.entries.filter((entry) => entry.id !== id);
  if (!entries.length) return { ...state, entries, activeId: null, round: 0 };
  const activeId = state.activeId === id ? entries[index % entries.length].id : state.activeId;
  return { ...state, entries, activeId };
}

export function advanceInitiative(state: InitiativeState): InitiativeState {
  validateState(state);
  if (!state.entries.length) return resetInitiative(state);
  const index = state.entries.findIndex((entry) => entry.id === state.activeId);
  if (index === -1) return startInitiative(state);
  const nextIndex = (index + 1) % state.entries.length;
  const round = state.round + (nextIndex === 0 ? 1 : 0);
  if (!Number.isSafeInteger(round)) throw new ValidationError('Round cannot exceed the safe integer limit');
  return { ...state, entries: [...state.entries], activeId: state.entries[nextIndex].id, round };
}
