import { afterEach, expect, it } from 'vitest';
import { guest, testApp } from '../helpers/server.js';
const apps: Awaited<ReturnType<typeof testApp>>[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
async function setup() {
  const app = await testApp(); apps.push(app);
  const gm = await guest(app, 'GM'), player = await guest(app, 'Player');
  const room = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Tools' } })).json();
  await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: player.cookie }, payload: { token: room.inviteUrl.split('#invite=')[1] } });
  return { app, gm, player, id: room.snapshot.room.id as string };
}
it('only GM mutates versioned initiative including start, wrap, remove and reset', async () => {
  const { app, gm, player, id } = await setup();
  const update = (version: number, action: object, cookie = gm.cookie) => app.inject({ method: 'PATCH', url: `/api/rooms/${id}/initiative`, headers: { cookie }, payload: { version, action } });
  expect((await update(0, { type: 'add', name: 'Goblin', initiative: 15 }, player.cookie)).statusCode).toBe(403);
  const first = await update(0, { type: 'add', name: 'Goblin', initiative: 15 }); expect(first.statusCode).toBe(200);
  expect((await update(0, { type: 'next' })).statusCode).toBe(409);
  const a = first.json().entries[0].id;
  const added = (await update(1, { type: 'add', name: 'Hero', initiative: 20 })).json(); const b = added.entries[0].id;
  expect((await update(2, { type: 'start' })).json()).toMatchObject({ activeId: b, round: 1, version: 3 });
  expect((await update(3, { type: 'next' })).json()).toMatchObject({ activeId: a, round: 1 });
  expect((await update(4, { type: 'next' })).json()).toMatchObject({ activeId: b, round: 2 });
  expect((await update(5, { type: 'remove', id: b })).json()).toMatchObject({ activeId: a, round: 2 });
  expect((await update(6, { type: 'reset' })).json()).toMatchObject({ activeId: null, round: 0 });
  expect((await update(7, { type: 'add', name: 'Bad', initiative: 1.5 })).statusCode).toBe(400);
  expect((await update(7, { type: 'next', total: 42 })).statusCode).toBe(400);
  expect((await update(7, { type: 'reorder', ids: [a,a] })).statusCode).toBe(400);
});
it('isolates private notes, protects shared note role/version and bounds plain text', async () => {
  const { app, gm, player, id } = await setup();
  const put = (scope: string, cookie: string, text: string, version: number) => app.inject({ method: 'PUT', url: `/api/rooms/${id}/notes/${scope}`, headers: { cookie }, payload: { text, version } });
  const literal = '<script>literal note, never HTML</script>';
  const saved = await put('me', player.cookie, literal, 0); expect(saved.statusCode).toBe(200); expect(saved.json()).toEqual({ text: literal, version: 1 });
  expect((await put('me', player.cookie, 'stale', 0)).statusCode).toBe(409);
  expect((await app.inject({ url: `/api/rooms/${id}/notes/me`, headers: { cookie: gm.cookie } })).json()).toEqual({ text: '', version: 0 });
  const gmSnapshot = (await app.inject({ url: `/api/rooms/${id}`, headers: { cookie: gm.cookie } })).json();
  expect(JSON.stringify(gmSnapshot)).not.toContain(literal);
  expect((await put('shared', player.cookie, 'forged', 0)).statusCode).toBe(403);
  expect((await put('shared', gm.cookie, 'Party objectives', 0)).json()).toEqual({ text: 'Party objectives', version: 1 });
  expect((await put('shared', gm.cookie, 'stale', 0)).statusCode).toBe(409);
  expect((await put('me', player.cookie, 'x'.repeat(10001), 1)).statusCode).toBe(400);
  await app.inject({ method: 'POST', url: `/api/rooms/${id}/archive`, headers: { cookie: gm.cookie } });
  expect((await put('me', player.cookie, 'blocked', 1)).statusCode).toBe(409);
});
