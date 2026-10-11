import type { Note, RoomEvent, RoomSnapshot, RollReceipt } from '../../shared/contracts.js';
export interface RoomState { snapshot: RoomSnapshot | null; buffered: RoomEvent[]; seenReceiptIds: string[]; animationReceipt: RollReceipt | null; synchronizing: boolean; deleted: boolean }
export const initialRoomState: RoomState = { snapshot: null, buffered: [], seenReceiptIds: [], animationReceipt: null, synchronizing: true, deleted: false };
export type RoomAction = { type: 'snapshot'; snapshot: RoomSnapshot } | { type: 'event'; event: RoomEvent } | { type: 'history'; receipts: RollReceipt[] } | { type: 'receipt'; receipt: RollReceipt } | { type: 'sync-start' } | { type: 'private-note'; note: Note };
export function mergeReceipts(...pages: RollReceipt[][]): RollReceipt[] {
  return [...new Map(pages.flat().map(receipt => [receipt.id, receipt])).values()].sort((a, b) => b.sequence - a.sequence);
}
function acceptReceipt(state: RoomState, receipt: RollReceipt, animate: boolean): RoomState {
  if (!state.snapshot || receipt.roomId !== state.snapshot.room.id) return state;
  const seen = state.seenReceiptIds.includes(receipt.id);
  return { ...state, snapshot: { ...state.snapshot, rolls: mergeReceipts(state.snapshot.rolls, [receipt]) },
    seenReceiptIds: seen ? state.seenReceiptIds : [...state.seenReceiptIds, receipt.id],
    animationReceipt: animate && !seen ? receipt : state.animationReceipt };
}
function applyEvent(state: RoomState, event: RoomEvent): RoomState {
  const snapshot = state.snapshot;
  if (!snapshot || event.roomId !== snapshot.room.id) return state;
  switch (event.kind) {
    case 'room-deleted': return state;
    case 'roll': return acceptReceipt(state, event.receipt, true);
    case 'initiative': return event.initiative.version > snapshot.initiative.version ? { ...state, snapshot: { ...snapshot, initiative: event.initiative } } : state;
    case 'shared-note': return event.note.version > snapshot.sharedNote.version ? { ...state, snapshot: { ...snapshot, sharedNote: event.note } } : state;
    case 'presence': return { ...state, snapshot: { ...snapshot, members: event.members } };
    case 'room': {
      if (event.snapshot.room.version < snapshot.room.version) return state;
      return { ...state, snapshot: { ...event.snapshot, rolls: mergeReceipts(snapshot.rolls, event.snapshot.rolls), privateNote: snapshot.privateNote,
        initiative: snapshot.initiative.version > event.snapshot.initiative.version ? snapshot.initiative : event.snapshot.initiative,
        sharedNote: snapshot.sharedNote.version > event.snapshot.sharedNote.version ? snapshot.sharedNote : event.snapshot.sharedNote },
        seenReceiptIds: [...new Set([...state.seenReceiptIds, ...event.snapshot.rolls.map(r => r.id)])] };
    }
  }
}
export function roomReducer(state: RoomState, action: RoomAction): RoomState {
  if (state.deleted) return state;
  if (action.type === 'event' && action.event.kind === 'room-deleted') {
    if (state.snapshot && action.event.roomId !== state.snapshot.room.id) return state;
    return { ...state, deleted: true, snapshot: null, buffered: [], animationReceipt: null, synchronizing: false };
  }
  switch (action.type) {
    case 'private-note': return state.snapshot && action.note.version >= state.snapshot.privateNote.version ? { ...state, snapshot: { ...state.snapshot, privateNote: action.note } } : state;
    case 'sync-start': return { ...state, synchronizing: true, buffered: [] };
    case 'snapshot': {
      const sameRoom = state.snapshot?.room.id === action.snapshot.room.id;
      const incoming = action.snapshot;
      const previous = sameRoom ? state.snapshot! : null;
      const snapshot = { ...incoming, rolls: mergeReceipts(previous?.rolls ?? [], incoming.rolls),
        room: previous && previous.room.version > incoming.room.version ? previous.room : incoming.room,
        members: previous && previous.room.version > incoming.room.version ? previous.members : incoming.members,
        initiative: previous && previous.initiative.version > incoming.initiative.version ? previous.initiative : incoming.initiative,
        sharedNote: previous && previous.sharedNote.version > incoming.sharedNote.version ? previous.sharedNote : incoming.sharedNote,
        privateNote: previous && previous.privateNote.version > incoming.privateNote.version ? previous.privateNote : incoming.privateNote };
      let next: RoomState = { snapshot, buffered: [], synchronizing: false, deleted: false,
        seenReceiptIds: [...new Set([...(sameRoom ? state.seenReceiptIds : []), ...snapshot.rolls.map(r => r.id)])],
        animationReceipt: sameRoom ? state.animationReceipt : null };
      for (const event of state.buffered) next = applyEvent(next, event);
      return next;
    }
    case 'event': return state.synchronizing || !state.snapshot ? { ...state, buffered: [...state.buffered, action.event].slice(-200) } : applyEvent(state, action.event);
    case 'receipt': return acceptReceipt(state, action.receipt, true);
    case 'history': return action.receipts.reduce((next, receipt) => acceptReceipt(next, receipt, false), state);
  }
}
