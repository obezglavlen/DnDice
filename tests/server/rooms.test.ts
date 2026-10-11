import { afterEach, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Repository } from '../../src/server/repository.js';
import { guest, sheet, testApp } from '../helpers/server.js';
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
it('GM permanently deletes even an archived room without deleting characters', async () => {
  const repo = new Repository(), app = await testApp({ repository: repo }); apps.push(app);
  try {
    const gm = await guest(app, 'GM'), player = await guest(app, 'Player');
    const created = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Gone' } })).json();
    const id = created.snapshot.room.id, token = created.inviteUrl.split('#invite=')[1];
    await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: player.cookie }, payload: { token } });
    const character = (await app.inject({ method: 'POST', url: '/api/characters', headers: { cookie: player.cookie }, payload: sheet })).json();
    await app.inject({ method: 'PATCH', url: `/api/rooms/${id}/character`, headers: { cookie: player.cookie }, payload: { characterId: character.id } });
    await app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload: { expression: 'd6', requestId: randomUUID() } });
    await app.inject({ method: 'POST', url: `/api/rooms/${id}/archive`, headers: { cookie: gm.cookie } });
    expect(() => repo.deleteRoom(id, player.session.id)).toThrow();
    repo.deleteRoom(id, gm.session.id);
    for (const table of ['rooms', 'memberships', 'rolls']) {
      const field = table === 'rooms' ? 'id' : 'room_id';
      expect(repo.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${field}=?`).get(id)!.n).toBe(0);
    }
    expect(repo.characters(player.session.id).map(value => value.id)).toContain(character.id);
    expect(repo.roomList(gm.session.id)).toEqual([]);
    expect(repo.roomList(player.session.id)).toEqual([]);
    expect(() => repo.deleteRoom(id, gm.session.id)).toThrow();
  } finally { await app.close(); apps.splice(apps.indexOf(app), 1); repo.close(); }
});
it('rolls back all room children if the final delete fails', async () => {
  const repo = new Repository(), app = await testApp({ repository: repo }); apps.push(app);
  try {
    const gm = await guest(app);
    const created = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Atomic' } })).json();
    const id = created.snapshot.room.id;
    await app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: gm.cookie }, payload: { expression: 'd6', requestId: randomUUID() } });
    repo.db.exec("CREATE TRIGGER reject_room_delete BEFORE DELETE ON rooms BEGIN SELECT RAISE(ABORT,'blocked'); END;");
    expect(() => repo.deleteRoom(id, gm.session.id)).toThrow();
    expect(repo.room(id).title).toBe('Atomic');
    expect(repo.db.prepare('SELECT count(*) AS n FROM memberships WHERE room_id=?').get(id)!.n).toBe(1);
    expect(repo.db.prepare('SELECT count(*) AS n FROM rolls WHERE room_id=?').get(id)!.n).toBe(1);
  } finally { await app.close(); apps.splice(apps.indexOf(app), 1); repo.close(); }
});
it('delete API requires a GM and invalidates every access path', async () => {
  const app = await testApp(); apps.push(app);
  const gm = await guest(app, 'GM'), player = await guest(app, 'Player'), stranger = await guest(app, 'Stranger');
  const created = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Erase me' } })).json();
  const id = created.snapshot.room.id, token = created.inviteUrl.split('#invite=')[1];
  await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: player.cookie }, payload: { token } });
  const url = `/api/rooms/${id}`;
  expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(401);
  expect((await app.inject({ method: 'DELETE', url, headers: { cookie: player.cookie } })).statusCode).toBe(403);
  expect((await app.inject({ method: 'DELETE', url, headers: { cookie: stranger.cookie } })).statusCode).toBe(403);
  const deleted = await app.inject({ method: 'DELETE', url, headers: { cookie: gm.cookie } });
  expect(deleted.statusCode).toBe(204); expect(deleted.body).toBe('');
  expect((await app.inject({ method: 'DELETE', url, headers: { cookie: gm.cookie } })).statusCode).toBe(404);
  expect((await app.inject({ url, headers: { cookie: player.cookie } })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: stranger.cookie }, payload: { token } })).statusCode).toBe(404);
});
