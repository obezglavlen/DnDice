import { afterEach, expect, it } from 'vitest';
import { guest, testApp } from '../helpers/server.js';
const apps: Awaited<ReturnType<typeof testApp>>[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
it('persists GM/player membership, rotates invite and archives without losing read access', async () => {
  const app = await testApp(); apps.push(app);
  const gm = await guest(app, 'GM'), player = await guest(app, 'Player'), stranger = await guest(app, 'Stranger');
  const created = await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Session' } });
  expect(created.statusCode).toBe(200);
  const { snapshot, inviteUrl } = created.json(), id = snapshot.room.id, token = inviteUrl.split('#invite=')[1];
  expect(snapshot.room.gmId).toBe(gm.session.id);
  expect(inviteUrl).toMatch(/^http:\/\/127\.0\.0\.1:5173\/#invite=/);
  expect(snapshot.members).toHaveLength(1);
  const join = () => app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: player.cookie }, payload: { token } });
  expect((await join()).json().members).toHaveLength(2);
  expect((await join()).json().members).toHaveLength(2);
  expect((await app.inject({ url: `/api/rooms/${id}`, headers: { cookie: stranger.cookie } })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url: `/api/rooms/${id}/invite/rotate`, headers: { cookie: player.cookie } })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url: `/api/rooms/${id}/invite/rotate`, headers: { cookie: gm.cookie } })).statusCode).toBe(200);
  expect((await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: stranger.cookie }, payload: { token } })).statusCode).toBe(404);
  const archived = await app.inject({ method: 'POST', url: `/api/rooms/${id}/archive`, headers: { cookie: gm.cookie } });
  expect(archived.json().room.archived).toBe(true);
  expect((await app.inject({ url: `/api/rooms/${id}`, headers: { cookie: player.cookie } })).statusCode).toBe(200);
  expect((await app.inject({ method: 'PATCH', url: `/api/rooms/${id}/character`, headers: { cookie: player.cookie }, payload: { characterId: null } })).statusCode).toBe(409);
  expect((await app.inject({ url: '/api/rooms', headers: { cookie: player.cookie } })).json()).toHaveLength(1);
});
it('validates role forgery and caps persisted membership at twelve', async () => {
  const app = await testApp(); apps.push(app);
  const gm = await guest(app);
  expect((await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Bad', gmId: 'forged' } })).statusCode).toBe(400);
  const created = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Capacity' } })).json();
  const token = created.inviteUrl.split('#invite=')[1];
  for (let i = 0; i < 12; i++) {
    const p = await guest(app, `Player ${i}`);
    const joined = await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: p.cookie }, payload: { token } });
    expect(joined.statusCode).toBe(i < 11 ? 200 : 409);
  }
});
