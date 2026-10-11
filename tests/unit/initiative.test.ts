import { describe, expect, it } from 'vitest';
import { sortEntries, startInitiative, resetInitiative, advanceInitiative, removeInitiativeEntry } from '../../src/shared/initiative';
import type { InitiativeEntry, InitiativeState } from '../../src/shared/contracts';

const entries: InitiativeEntry[] = [
  { id: 'a', name: 'A', initiative: 10 },
  { id: 'b', name: 'B', initiative: 18 },
  { id: 'c', name: 'C', initiative: 10 },
  { id: 'd', name: 'D', initiative: -3 },
];

describe('initiative', () => {
  it.each([{ ...entries[0], id: '' }, { ...entries[0], name: '' }, { ...entries[0], name: '<script>' }, { ...entries[0], name: 'x'.repeat(81) }])('rejects invalid entry identity or label', (entry) => {
    expect(() => sortEntries([entry])).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects non-array entries at the runtime boundary', () => {
    expect(() => sortEntries(null as unknown as InitiativeEntry[])).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([-1, 1.5, Infinity])('rejects invalid encounter version %s', (version) => {
    const state: InitiativeState = { entries: [...entries], activeId: null, round: 0, version };
    expect(() => startInitiative(state)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([{ activeId: null, round: 1 }, { activeId: 'a', round: 0 }])('rejects inconsistent active turn and round metadata', (metadata) => {
    const state: InitiativeState = { entries: [...entries], version: 7, ...metadata };
    expect(() => advanceInitiative(state)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects non-finite or unsafe initiative %s', (initiative) => {
    expect(() => sortEntries([{ ...entries[0], initiative }])).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects duplicate entry IDs', () => {
    expect(() => sortEntries([entries[0], { ...entries[1], id: entries[0].id }])).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([-1, 1.5, NaN, Infinity])('rejects invalid encounter round %s', (round) => {
    const state: InitiativeState = { entries: [...entries], activeId: 'a', round, version: 7 };
    expect(() => advanceInitiative(state)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects a non-existent active entry instead of silently skipping a turn', () => {
    const state: InitiativeState = { entries: [...entries], activeId: 'missing', round: 2, version: 7 };
    expect(() => advanceInitiative(state)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it('rejects round overflow', () => {
    const state: InitiativeState = { entries: [entries[0]], activeId: 'a', round: Number.MAX_SAFE_INTEGER, version: 7 };
    expect(() => advanceInitiative(state)).toThrowError(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });
  it.each([['a', 'b'], ['c', 'd'], ['d', 'a']])('selects the next surviving entry after removing active %s', (activeId, expectedNext) => {
    const state: InitiativeState = { entries: [...entries], activeId, round: 3, version: 7 };
    Object.freeze(state.entries);
    Object.freeze(state);
    const result = removeInitiativeEntry(state, activeId);
    expect(result).toEqual({ ...state, entries: entries.filter((entry) => entry.id !== activeId), activeId: expectedNext });
    expect(state.entries).toHaveLength(4);
  });
  it.each(['a', 'd'])('keeps the active entry when removing inactive %s', (id) => {
    const state: InitiativeState = { entries: [...entries], activeId: 'c', round: 3, version: 7 };
    expect(removeInitiativeEntry(state, id)).toEqual({ ...state, entries: entries.filter((entry) => entry.id !== id) });
  });
  it('resets an encounter when the last remaining entry is removed', () => {
    expect(removeInitiativeEntry({ entries: [entries[0]], activeId: 'a', round: 3, version: 7 }, 'a')).toEqual({ entries: [], activeId: null, round: 0, version: 7 });
  });
  it('does not start an encounter by removing an entry', () => {
    const state: InitiativeState = { entries: [...entries], activeId: null, round: 0, version: 7 };
    expect(removeInitiativeEntry(state, 'a')).toEqual({ ...state, entries: entries.slice(1) });
  });
  it('treats unknown removals as a no-op', () => {
    const state: InitiativeState = { entries: [...entries], activeId: 'a', round: 2, version: 7 };
    expect(removeInitiativeEntry(state, 'missing')).toEqual(state);
  });
  it('advances in current order without resorting manual GM order', () => {
    const state: InitiativeState = { entries: [...entries], activeId: 'a', round: 2, version: 7 };
    expect(advanceInitiative(state)).toEqual({ ...state, activeId: 'b' });
    expect(state.activeId).toBe('a');
  });
  it('wraps the final turn into the next round', () => {
    const state: InitiativeState = { entries: [...entries], activeId: 'd', round: 2, version: 7 };
    expect(advanceInitiative(state)).toEqual({ ...state, activeId: 'a', round: 3 });
  });
  it('starts an unstarted encounter when next is requested', () => {
    const state: InitiativeState = { entries: [...entries], activeId: null, round: 0, version: 7 };
    expect(advanceInitiative(state)).toEqual(startInitiative(state));
  });
  it('increments the round for a single entry', () => {
    const state: InitiativeState = { entries: [entries[0]], activeId: 'a', round: 1, version: 7 };
    expect(advanceInitiative(state)).toEqual({ ...state, round: 2 });
  });
  it('keeps an empty tracker inactive', () => {
    const state: InitiativeState = { entries: [], activeId: null, round: 0, version: 7 };
    expect(advanceInitiative(state)).toEqual(state);
  });
  it('starts at the highest initiative in round one while preserving version', () => {
    const state: InitiativeState = { entries: [...entries], activeId: null, round: 0, version: 7 };
    const result = startInitiative(state);
    expect(result).toEqual({ entries: [entries[1], entries[0], entries[2], entries[3]], activeId: 'b', round: 1, version: 7 });
    expect(state.activeId).toBeNull();
    expect(state.round).toBe(0);
  });
  it('does not start an empty encounter', () => {
    expect(startInitiative({ entries: [], activeId: null, round: 0, version: 7 })).toEqual({ entries: [], activeId: null, round: 0, version: 7 });
  });
  it('resets active turn and round without discarding or reordering entries', () => {
    const state: InitiativeState = { entries: [...entries], activeId: 'a', round: 3, version: 7 };
    expect(resetInitiative(state)).toEqual({ entries, activeId: null, round: 0, version: 7 });
    expect(state.activeId).toBe('a');
  });
  it('sorts descending with stable ties without mutating the source', () => {
    const source = entries.map((entry) => Object.freeze({ ...entry }));
    Object.freeze(source);
    expect(sortEntries(source).map((entry) => entry.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(source.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd']);
  });
});
