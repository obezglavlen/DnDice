import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import { afterEach, expect, it } from 'vitest';
import type { RoomEvent, RoomSnapshot } from '../../src/shared/contracts.js';
import { guest, sheet, testApp } from '../helpers/server.js';
import { Repository } from '../../src/server/repository.js';
const apps: Awaited<ReturnType<typeof testApp>>[] = [], sockets: Socket[] = [];
afterEach(async () => { for (const socket of sockets.splice(0)) socket.disconnect(); for (const app of apps.splice(0)) await app.close(); });
async function connect(address: string, cookie: string, origin?: string): Promise<Socket> {
  const socket = io(address, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { Cookie: cookie, ...(origin ? { Origin: origin } : {}) } }); sockets.push(socket);
  await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
  return socket;
}
async function subscribe(socket: Socket, roomId: string): Promise<{ snapshot?: RoomSnapshot; error?: {code:string;message:string} }> {
  return socket.timeout(3000).emitWithAck('room:subscribe', { roomId });
}
async function setup(options: Parameters<typeof testApp>[0] = {}) {
  const app = await testApp({ rollDie: () => 3, ...options }); apps.push(app);
  const gm = await guest(app, 'GM'), player = await guest(app, 'Player'), other = await guest(app, 'Other'), stranger = await guest(app, 'Stranger');
  const room = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Live' } })).json();
  for (const g of [player, other]) await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: g.cookie }, payload: { token: room.inviteUrl.split('#invite=')[1] } });
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  return { app, gm, player, other, stranger, id: room.snapshot.room.id as string, address };
}
it('delivers persisted public rolls once and restricts GM-only events and reconnect snapshots to author and GM', async () => {
  const { app, gm, player, other, id, address } = await setup();
  const gs = await connect(address, gm.cookie), ps = await connect(address, player.cookie), os = await connect(address, other.cookie);
  const ge: RoomEvent[] = [], pe: RoomEvent[] = [], oe: RoomEvent[] = [];
  gs.on('room:event', e => ge.push(e)); ps.on('room:event', e => pe.push(e)); os.on('room:event', e => oe.push(e));
  for (const socket of [gs,ps,os]) expect((await subscribe(socket, id)).snapshot?.room.id).toBe(id);
  const send = (requestId: string, visibility: string) => app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload: { requestId, expression: 'd6', visibility } });
  const requestId = randomUUID(), publicReceipt = (await send(requestId, 'public')).json();
  await expect.poll(() => oe.filter(e => e.kind === 'roll').length).toBe(1);
  expect(ge.filter(e => e.kind === 'roll').map(e => e.receipt.id)).toEqual([publicReceipt.id]);
  expect((await send(requestId, 'public')).json()).toEqual(publicReceipt);
  const privateReceipt = (await send(randomUUID(), 'gm')).json();
  await expect.poll(() => pe.filter(e => e.kind === 'roll').length).toBe(2);
  expect(ge.filter(e => e.kind === 'roll').map(e => e.receipt.id)).toContain(privateReceipt.id);
  await app.inject({ method: 'PUT', url: `/api/rooms/${id}/notes/shared`, headers: { cookie: gm.cookie }, payload: { text: 'Barrier', version: 0 } });
  await expect.poll(() => oe.filter(e => e.kind === 'shared-note').length).toBe(1);
  expect(oe.filter(e => e.kind === 'roll')).toHaveLength(1);
  os.disconnect(); const reconnect = await connect(address, other.cookie);
  expect((await subscribe(reconnect, id)).snapshot?.rolls.map(r => r.id)).toEqual([publicReceipt.id]);
  ps.disconnect(); const authorReconnect = await connect(address, player.cookie);
  expect((await subscribe(authorReconnect, id)).snapshot?.rolls.map(r => r.id)).toEqual([privateReceipt.id,publicReceipt.id]);
  expect((await app.inject({ url: `/api/rooms/${id}/rolls`, headers: { cookie: gm.cookie } })).json()[0]).toEqual(privateReceipt);
});
it('uses cookie/origin authorization, member-only subscriptions and transient per-room multi-tab presence', async () => {
  const { app, player, other, stranger, id, address } = await setup();
  await expect(connect(address, 'dndice_session=forged')).rejects.toThrow();
  await expect(connect(address, player.cookie, 'https://evil.invalid')).rejects.toThrow();
  const denied = await connect(address, stranger.cookie);
  expect((await subscribe(denied,id)).error?.code).toBe('FORBIDDEN');
  const a = await connect(address, player.cookie), b = await connect(address, player.cookie), watcher = await connect(address, other.cookie);
  await subscribe(a,id); await subscribe(b,id);
  const events: RoomEvent[] = []; watcher.on('room:event', e => events.push(e));
  const snapshot = (await subscribe(watcher,id)).snapshot!;
  expect(snapshot.members.find(m => m.sessionId === player.session.id)?.present).toBe(true);
  a.disconnect();
  await expect.poll(() => events.filter(e => e.kind === 'presence').length).toBeGreaterThan(0);
  expect(events.filter(e => e.kind === 'presence').at(-1)?.members.find(m => m.sessionId === player.session.id)?.present).toBe(true);
  b.disconnect();
  await expect.poll(() => events.filter(e => e.kind === 'presence').at(-1)?.members.find(m => m.sessionId === player.session.id)?.present).toBe(false);
  expect((await app.inject({ url: `/api/rooms/${id}`, headers: { cookie: other.cookie } })).json().members.find((m: {sessionId:string}) => m.sessionId === player.session.id).present).toBe(false);
});
it('room-change events never include a different member private note', async () => {
  const { app, gm, player, other, id, address } = await setup();
  await app.inject({ method: 'PUT', url: `/api/rooms/${id}/notes/me`, headers: { cookie: player.cookie }, payload: { text: 'SECRET_PLAYER_NOTE', version: 0 } });
  const gs = await connect(address, gm.cookie), ps = await connect(address, player.cookie), os = await connect(address, other.cookie);
  const received: RoomEvent[] = []; gs.on('room:event', e => received.push(e)); os.on('room:event', e => received.push(e));
  await subscribe(gs,id); await subscribe(ps,id); await subscribe(os,id);
  await app.inject({ method: 'POST', url: `/api/rooms/${id}/archive`, headers: { cookie: gm.cookie } });
  await expect.poll(() => received.filter(e => e.kind === 'room').length).toBe(2);
  expect(JSON.stringify(received)).not.toContain('SECRET_PLAYER_NOTE');
});
it('concurrent identical preset requests commit once and broadcast only one accepted event', async () => {
  let draws = 0;
  const { app, gm, player, id, address } = await setup({ rollDie: () => { draws++; return 3; } });
  const character = (await app.inject({ method: 'POST', url: '/api/characters', headers: { cookie: player.cookie }, payload: sheet })).json();
  const preset = (await app.inject({ method: 'POST', url: `/api/characters/${character.id}/presets`, headers: { cookie: player.cookie }, payload: { name: 'Concurrent', steps: [{ name: 'Roll', expression: 'd6', mode: 'normal' }] } })).json();
  await app.inject({ method: 'PATCH', url: `/api/rooms/${id}/character`, headers: { cookie: player.cookie }, payload: { characterId: character.id } });
  const socket = await connect(address, gm.cookie), events: RoomEvent[] = [];
  socket.on('room:event', e => events.push(e)); await subscribe(socket, id);
  const payload = { requestId: randomUUID(), presetId: preset.id, characterId: character.id };
  const [a,b] = await Promise.all([0,1].map(() => app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload })));
  expect(a.statusCode).toBe(200); expect(a.json()).toEqual(b.json()); expect(draws).toBe(1);
  await app.inject({ method: 'PUT', url: `/api/rooms/${id}/notes/shared`, headers: { cookie: gm.cookie }, payload: { version: 0, text: 'Barrier' } });
  await expect.poll(() => events.filter(e => e.kind === 'shared-note').length).toBe(1);
  expect(events.filter(e => e.kind === 'roll')).toHaveLength(1);
});
it('SQLite failure cannot reach subscribed clients as an accepted roll', async () => {
  const repo = new Repository();
  const { app, gm, player, id, address } = await setup({ repository: repo });
  try {
    const socket = await connect(address, gm.cookie), events: RoomEvent[] = [];
    socket.on('room:event', e => events.push(e)); await subscribe(socket,id);
    repo.db.exec("CREATE TRIGGER reject_live BEFORE INSERT ON rolls BEGIN SELECT RAISE(ABORT, 'sensitive'); END;");
    expect((await app.inject({ method:'POST',url:`/api/rooms/${id}/rolls`,headers:{cookie:player.cookie},payload:{expression:'d6',requestId:randomUUID()} })).statusCode).toBe(500);
    await app.inject({ method:'PUT',url:`/api/rooms/${id}/notes/shared`,headers:{cookie:gm.cookie},payload:{text:'Barrier',version:0} });
    await expect.poll(() => events.filter(e => e.kind === 'shared-note').length).toBe(1);
    expect(events.filter(e => e.kind === 'roll')).toHaveLength(0);
  } finally { await app.close(); apps.splice(apps.indexOf(app),1); repo.close(); }
});
it('delete event reaches subscribed members only after committed deletion', async () => {
  const { app, gm, player, stranger, id, address } = await setup();
  const gs = await connect(address, gm.cookie), ps = await connect(address, player.cookie);
  const ge: RoomEvent[] = [], pe: RoomEvent[] = [];
  gs.on('room:event', event => ge.push(event)); ps.on('room:event', event => pe.push(event));
  await subscribe(gs, id); await subscribe(ps, id);
  expect((await app.inject({ method: 'DELETE', url: `/api/rooms/${id}`, headers: { cookie: stranger.cookie } })).statusCode).toBe(403);
  expect(ge.some(event => event.kind === 'room-deleted')).toBe(false);
  expect((await app.inject({ method: 'DELETE', url: `/api/rooms/${id}`, headers: { cookie: gm.cookie } })).statusCode).toBe(204);
  await expect.poll(() => ge.filter(event => event.kind === 'room-deleted').length).toBe(1);
  await expect.poll(() => pe.filter(event => event.kind === 'room-deleted').length).toBe(1);
  expect(ge.find(event => event.kind === 'room-deleted')).toEqual({ kind: 'room-deleted', roomId: id });
  expect(JSON.stringify(pe.filter(event => event.kind === 'room-deleted'))).not.toContain('privateNote');
  expect((await subscribe(ps, id)).error?.code).toBe('NOT_FOUND');
});
