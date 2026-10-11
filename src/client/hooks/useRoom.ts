import { useEffect, useReducer, useState } from 'react';
import { io } from 'socket.io-client';
import type { RoomEvent, RoomSnapshot } from '../../shared/contracts.js';
import { api, errorMessage } from '../api.js';
import { initialRoomState, roomReducer } from '../state/room.js';

export function useUnsavedChanges(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const navigate = (event: Event) => { if (!window.confirm('You have unsaved changes. Leave and discard your draft?')) event.preventDefault(); };
    window.addEventListener('beforeunload', unload);
    window.addEventListener('table:navigate', navigate);
    return () => { window.removeEventListener('beforeunload', unload); window.removeEventListener('table:navigate', navigate); };
  }, [dirty]);
}

export function useRoom(roomId: string) {
  const [state, dispatch] = useReducer(roomReducer, initialRoomState);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let acknowledged = false;
    let subscription = 0;
    const socket = io({ autoConnect: false });
    async function subscribe() {
      const generation = ++subscription;
      dispatch({ type: 'sync-start' }); setConnected(false); setError('');
      socket.timeout(12000).emit('room:subscribe', { roomId }, (timeout: Error | null, result: { snapshot?: RoomSnapshot; error?: { message: string } }) => {
        if (!alive || generation !== subscription) return;
        if (timeout || result?.error || !result?.snapshot) { setError(result?.error?.message ?? 'Could not synchronize the table. Retry connection.'); return; }
        acknowledged = true;
        dispatch({ type: 'snapshot', snapshot: result.snapshot }); setConnected(true);
      });
    }
    socket.on('connect', subscribe);
    socket.on('disconnect', () => { if (alive) { ++subscription; setConnected(false); } });
    socket.on('connect_error', () => { if (alive) { setConnected(false); setError('Connection unavailable. Saved state is readable; changes are not queued.'); } });
    socket.on('room:event', (event: RoomEvent) => {
      if (!alive || event.roomId !== roomId) return;
      dispatch({ type: 'event', event });
      if (event.kind === 'room-deleted') {
        socket.disconnect(); setConnected(false); setError('This room was permanently removed.');
      }
    });
    // HTTP supplies an early readable view. It must never overwrite a newer socket acknowledgement.
    const controller = new AbortController();
    void api<RoomSnapshot>(`/api/rooms/${encodeURIComponent(roomId)}`, { signal: controller.signal }).then(snapshot => {
      if (alive && !acknowledged) dispatch({ type: 'snapshot', snapshot });
    }).catch(failure => { if (alive && !(failure instanceof DOMException && failure.name === 'AbortError')) setError(errorMessage(failure)); });
    socket.connect();
    return () => { alive = false; controller.abort(); socket.disconnect(); };
  }, [roomId, attempt]);
  return { ...state, dispatch, connected, error, reconnect: () => setAttempt(value => value + 1) };
}
