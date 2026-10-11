import { describe, expect, it } from 'vitest';
import { initialRoomState, roomReducer } from '../../src/client/state/room.js';
import type { RoomSnapshot, RollReceipt } from '../../src/shared/contracts.js';
const receipt = (id: string, sequence: number): RollReceipt => ({ id, sequence, roomId: 'room', authorId: 'me', authorName: 'Mira', label: 'Check', originalExpression: 'd20', expression: '1d20', mode: 'normal', dice: [{ sides: 20, value: 12, kept: true, sign: 1, termIndex: 0 }], flatModifier: 0, total: 12, visibility: 'public', createdAt: '2026-10-11T12:00:00Z' });
const snapshot = (rolls: RollReceipt[] = []): RoomSnapshot => ({ room: { id: 'room', title: 'Our table', gmId: 'gm', version: 1, archived: false }, members: [], rolls, initiative: { entries: [], activeId: null, round: 0, version: 1 }, sharedNote: { text: '', version: 1 }, privateNote: { text: '', version: 1 } });
describe('room reconciliation', () => {
  it('updates a private save without restoring stale membership or public session state', () => {
    let state = roomReducer(initialRoomState, { type: 'snapshot', snapshot: snapshot() });
    state = roomReducer(state, { type: 'private-note', note: { text: 'Saved draft', version: 2 } });
    expect(state.snapshot?.privateNote).toEqual({ text: 'Saved draft', version: 2 });
  });
  it('never reanimates history, duplicate HTTP responses, or reconnect snapshots', () => {
    let state = roomReducer(initialRoomState, { type: 'snapshot', snapshot: snapshot([receipt('old', 1)]) });
    expect(state.animationReceipt).toBeNull();
    state = roomReducer(state, { type: 'history', receipts: [receipt('older', 0)] });
    expect(state.animationReceipt).toBeNull();
    state = roomReducer(state, { type: 'receipt', receipt: receipt('own', 2) });
    const animated = state.animationReceipt;
    state = roomReducer(state, { type: 'event', event: { kind: 'roll', roomId: 'room', receipt: receipt('own', 2) } });
    expect(state.animationReceipt).toBe(animated);
    state = roomReducer(state, { type: 'sync-start' });
    state = roomReducer(state, { type: 'snapshot', snapshot: snapshot([receipt('while-away', 3), receipt('own', 2)]) });
    expect(state.animationReceipt).toBe(animated);
    expect(state.snapshot?.rolls.map(r => r.id)).toEqual(['while-away', 'own', 'old', 'older']);
  });
  it('does not regress initiative or notes when a stale snapshot arrives', () => {
    let state = roomReducer(initialRoomState, { type: 'snapshot', snapshot: snapshot() });
    state = roomReducer(state, { type: 'event', event: { kind: 'initiative', roomId: 'room', initiative: { entries: [], activeId: null, round: 2, version: 8 } } });
    state = roomReducer(state, { type: 'snapshot', snapshot: snapshot() });
    expect(state.snapshot?.initiative.version).toBe(8);
  });
  it('keeps newer socket room members when a delayed HTTP snapshot arrives', () => {
    const delayed: RoomSnapshot = {
      ...snapshot([receipt('delayed-history', 2)]), room: { ...snapshot().room, version: 2 },
      members: [{ sessionId: 'me', displayName: 'Old display name', characterId: 'old-character', present: true,
        character: { id: 'old-character', name: 'Old character', ancestry: 'Elf', className: 'Wizard', level: 1, hp: 8, maxHp: 8, ac: 12, speed: 30, modifiers: {}, version: 1 } }],
      initiative: { entries: [], activeId: null, round: 3, version: 5 },
      sharedNote: { text: 'Older shared note', version: 5 },
      privateNote: { text: 'Newer private note', version: 6 }
    };
    const newer: RoomSnapshot = {
      ...snapshot(), room: { ...delayed.room, title: 'Renamed table', version: 3 },
      members: [{ ...delayed.members[0]!, displayName: 'New display name', characterId: 'new-character',
        character: { ...delayed.members[0]!.character!, id: 'new-character', name: 'New character', hp: 6, version: 2 } }],
      initiative: { entries: [], activeId: null, round: 2, version: 4 },
      sharedNote: { text: 'Newer shared note', version: 6 }
    };
    let state = roomReducer(initialRoomState, { type: 'snapshot', snapshot: {
      ...snapshot([receipt('old', 1)]), privateNote: { text: 'Existing private note', version: 5 }
    } });
    state = roomReducer(state, { type: 'event', event: { kind: 'room', roomId: 'room', snapshot: newer } });
    state = roomReducer(state, { type: 'receipt', receipt: receipt('live', 3) });
    const animated = state.animationReceipt;
    state = roomReducer(state, { type: 'snapshot', snapshot: delayed });
    expect(state.snapshot?.room).toEqual(newer.room);
    expect(state.snapshot?.members).toEqual(newer.members);
    expect(state.snapshot?.initiative).toEqual(delayed.initiative);
    expect(state.snapshot?.sharedNote).toEqual(newer.sharedNote);
    expect(state.snapshot?.privateNote).toEqual(delayed.privateNote);
    expect(state.snapshot?.rolls.map(r => r.id)).toEqual(['live', 'delayed-history', 'old']);
    expect(state.seenReceiptIds).toEqual(['old', 'live', 'delayed-history']);
    expect(state.animationReceipt).toBe(animated);
  });
  it.each([{ id: 'room', version: 3 }, { id: 'room', version: 4 }, { id: 'other-room', version: 1 }])(
    'accepts incoming members for $id revision $version', ({ id, version }) => {
      const previous: RoomSnapshot = {
        ...snapshot(), room: { ...snapshot().room, version: 3 },
        members: [{ sessionId: 'me', displayName: 'Previous name', characterId: 'previous-character', present: true }]
      };
      const incoming: RoomSnapshot = {
        ...snapshot(), room: { ...snapshot().room, id, version },
        members: [{ sessionId: 'me', displayName: 'Incoming name', present: false }]
      };
      let state = roomReducer(initialRoomState, { type: 'snapshot', snapshot: previous });
      state = roomReducer(state, { type: 'snapshot', snapshot: incoming });
      expect(state.snapshot?.room).toEqual(incoming.room);
      expect(state.snapshot?.members).toEqual(incoming.members);
    }
  );
  it('retains a live receipt arriving before the initial snapshot without duplicating or replaying history', () => {
    let state = roomReducer(initialRoomState, { type: 'event', event: { kind: 'roll', roomId: 'room', receipt: receipt('live', 2) } });
    state = roomReducer(state, { type: 'snapshot', snapshot: snapshot([receipt('old', 1)]) });
    expect(state.snapshot?.rolls.map(r => r.id)).toEqual(['live', 'old']);
    expect(state.animationReceipt?.id).toBe('live');
    state = roomReducer(state, { type: 'event', event: { kind: 'roll', roomId: 'room', receipt: receipt('live', 2) } });
    expect(state.snapshot?.rolls).toHaveLength(2);
  });
  it('never resurrects a deleted room from delayed HTTP, reconnect or receipt events', () => {
    let state = roomReducer(initialRoomState, { type: 'snapshot', snapshot: snapshot([receipt('old', 1)]) });
    state = roomReducer(state, { type: 'event', event: { kind: 'room-deleted', roomId: 'room' } });
    expect(state.deleted).toBe(true); expect(state.snapshot).toBeNull();
    state = roomReducer(state, { type: 'snapshot', snapshot: snapshot() });
    state = roomReducer(state, { type: 'sync-start' });
    state = roomReducer(state, { type: 'receipt', receipt: receipt('late', 2) });
    expect(state.deleted).toBe(true); expect(state.snapshot).toBeNull();
  });
});
