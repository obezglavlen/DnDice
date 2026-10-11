import { Server, type Socket } from 'socket.io';
import type { FastifyInstance } from 'fastify';
import type { RoomEvent } from '../shared/contracts.js';
import type { Repository } from './repository.js';
import { fail, objectBody } from './permissions.js';
import { sessionFromCookie } from './session.js';
import { RateLimiter } from './rate-limit.js';
const publicGroup = (roomId: string) => `room:${roomId}`;
const privateGroup = (roomId: string, sessionId: string) => `room:${roomId}:member:${sessionId}`;
export function createRealtime(app: FastifyInstance, repo: Repository, origin: string) {
  const limits = new RateLimiter();
  const io = new Server(app.server, {
    maxHttpBufferSize: 100_000,
    cors: { origin, credentials: true },
    allowRequest: (request, callback) => {
      try {
        limits.check(`handshake:${request.socket.remoteAddress ?? 'unknown'}`, 60, 120);
        callback(null, (!request.headers.origin || request.headers.origin === origin) && !!sessionFromCookie(repo, request.headers.cookie));
      } catch { callback(null, false); }
    },
  });
  let closing = false;
  function current(socket: Socket) {
    const session = sessionFromCookie(repo, socket.request.headers.cookie);
    if (!session) fail(401, 'UNAUTHENTICATED', 'A valid guest session is required');
    return session;
  }
  function recipients(roomId: string): Socket[] {
    const ids = io.sockets.adapter.rooms.get(publicGroup(roomId)) ?? new Set<string>();
    const result: Socket[] = [];
    for (const id of ids) {
      const socket = io.sockets.sockets.get(id);
      if (!socket) continue;
      try { repo.requireMember(roomId, current(socket).id); result.push(socket); }
      catch { socket.disconnect(true); }
    }
    return result;
  }
  repo.presence = (roomId, sessionId) => {
    const ids = io.sockets.adapter.rooms.get(privateGroup(roomId, sessionId));
    return !!ids && [...ids].some(id => {
      const socket = io.sockets.sockets.get(id);
      return !!socket && !!sessionFromCookie(repo, socket.request.headers.cookie);
    });
  };
  function publish(event: RoomEvent) {
    if (closing) return;
    for (const socket of recipients(event.roomId)) {
      const session = current(socket);
      if (event.kind === 'roll' && event.receipt.visibility === 'gm' && event.receipt.authorId !== session.id && repo.room(event.roomId).gmId !== session.id) continue;
      socket.emit('room:event', event.kind === 'room' ? { ...event, snapshot: repo.snapshot(event.roomId, session.id) } : event);
    }
  }
  function presence(roomId: string) { publish({ kind: 'presence', roomId, members: repo.members(roomId) }); }
  function roomChanged(roomId: string) {
    if (closing) return;
    // Snapshot projection belongs to each recipient, never to the mutating caller.
    for (const socket of recipients(roomId)) socket.emit('room:event', { kind: 'room', roomId, snapshot: repo.snapshot(roomId, current(socket).id) });
  }
  function roomDeleted(roomId: string) {
    if (closing) return;
    io.to(publicGroup(roomId)).emit('room:event', { kind: 'room-deleted', roomId } satisfies RoomEvent);
    io.in(publicGroup(roomId)).socketsLeave(publicGroup(roomId));
  }
  io.use((socket, next) => {
    try { current(socket); next(); }
    catch { next(new Error('A valid guest session is required')); }
  });
  io.on('connection', socket => {
    const joined = new Set<string>();
    socket.on('room:subscribe', async (input: unknown, ack: unknown) => {
      if (typeof ack !== 'function') return;
      try {
        limits.check(`subscribe:${socket.id}`, 30, 60);
        const body = objectBody(input, ['roomId']);
        if (typeof body.roomId !== 'string' || body.roomId.length > 100) fail(400, 'VALIDATION', 'Invalid room ID');
        const session = current(socket), roomId = body.roomId;
        repo.requireMember(roomId, session.id);
        // Groups must exist before snapshot capture so concurrent accepted events cannot be missed.
        await socket.join([publicGroup(roomId), privateGroup(roomId, session.id)]);
        joined.add(roomId);
        ack({ snapshot: repo.snapshot(roomId, session.id) });
        presence(roomId);
      } catch (error) {
        const value = error as Error & { code?: string; statusCode?: number };
        ack({ error: { code: value.statusCode ? value.code ?? 'VALIDATION' : 'INTERNAL', message: value.statusCode ? value.message : 'Unable to subscribe' } });
      }
    });
    socket.on('disconnect', () => { if (!closing) for (const roomId of joined) presence(roomId); });
  });
  app.addHook('preClose', async () => { closing = true; io.local.disconnectSockets(true); });
  app.addHook('onClose', async () => { await new Promise<void>(resolve => io.close(() => resolve())); repo.presence = () => false; });
  return { io, publish, roomChanged, roomDeleted };
}
