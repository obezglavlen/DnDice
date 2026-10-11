import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { guest, sheet, testApp } from '../helpers/server.js';
import { Repository } from '../../src/server/repository.js';
const apps: Awaited<ReturnType<typeof testApp>>[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
async function setup(options: Parameters<typeof testApp>[0] = {}) {
  const app = await testApp(options); apps.push(app);
  const gm = await guest(app, 'GM'), player = await guest(app, 'Player'), other = await guest(app, 'Other');
  const room = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Rolls' } })).json();
  for (const g of [player, other]) await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: g.cookie }, payload: { token: room.inviteUrl.split('#invite=')[1] } });
  return { app, gm, player, other, id: room.snapshot.room.id as string };
}
it('creates authoritative immutable receipt and deduplicates retries without another random draw', async () => {
  let draws = 0;
  const { app, player, id } = await setup({ rollDie: () => { draws++; return 4; } });
  const input = { requestId: randomUUID(), expression: '2d6+3', visibility: 'public' };
  const send = (payload: object) => app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload });
  const response = await send(input); expect(response.statusCode).toBe(200);
  const receipt = response.json();
  expect(receipt).toMatchObject({ roomId: id, authorId: player.session.id, authorName: 'Player', total: 11, flatModifier: 3, sequence: 1, mode: 'normal', visibility: 'public' });
  expect(receipt.dice.map((d: {value:number}) => d.value)).toEqual([4,4]);
  expect(receipt.createdAt).toMatch(/^\d{4}-/);
  expect((await send(input)).json()).toEqual(receipt); expect(draws).toBe(2);
  expect((await send({ ...input, expression: 'd20' })).statusCode).toBe(409);
  expect((await send({ ...input, requestId: randomUUID(), total: 20 })).statusCode).toBe(400);
  expect((await send({ ...input, requestId: 'invalid' })).statusCode).toBe(400);
  await app.inject({ method: 'PATCH', url: '/api/session', headers: { cookie: player.cookie }, payload: { displayName: 'Changed' } });
  expect((await app.inject({ url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie } })).json()).toEqual([receipt]);
});
it('returns the exact committed HTTP receipt on an archive-after-commit retry', async () => {
  let draws = 0;
  const { app, gm, player, other, id } = await setup({ rollDie: () => { draws++; return 4; } });
  const stranger = await guest(app, 'Stranger');
  const input = { requestId: randomUUID(), expression: '2d6+3', visibility: 'gm' };
  const send = (payload: object, cookie = player.cookie) => app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie }, payload });
  const accepted = await send(input);
  expect(accepted.statusCode).toBe(200);
  const receipt = accepted.json();
  expect(draws).toBe(2);
  const archived = await app.inject({ method: 'POST', url: `/api/rooms/${id}/archive`, headers: { cookie: gm.cookie } });
  expect(archived.statusCode).toBe(200);
  expect(archived.json().room.archived).toBe(true);

  const retry = await send(input);
  expect(retry.statusCode).toBe(200);
  expect(retry.body).toBe(accepted.body);
  expect(retry.json()).toEqual(receipt);
  const conflict = await send({ ...input, expression: 'd20' });
  expect(conflict.statusCode).toBe(409);
  expect(conflict.json().error.code).toBe('CONFLICT');
  const fresh = await send({ ...input, requestId: randomUUID() });
  expect(fresh.statusCode).toBe(409);
  expect(fresh.json().error.code).toBe('ARCHIVED');
  const differentAuthor = await send(input, other.cookie);
  expect(differentAuthor.statusCode).toBe(409);
  expect(differentAuthor.json().error.code).toBe('ARCHIVED');
  expect((await send(input, stranger.cookie)).statusCode).toBe(403);
  expect((await send(input, '')).statusCode).toBe(401);
  expect(draws).toBe(2);
  expect((await app.inject({ url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie } })).json()).toEqual([receipt]);
  expect((await app.inject({ url: `/api/rooms/${id}`, headers: { cookie: gm.cookie } })).json().room).toEqual(archived.json().room);
});
it('returns an existing receipt from the storeRoll transaction on an archive-after-commit retry', () => {
  const repo = new Repository();
  try {
    const gm = repo.createSession(randomUUID(), randomUUID(), 'GM', Number.MAX_SAFE_INTEGER);
    const player = repo.createSession(randomUUID(), randomUUID(), 'Player', Number.MAX_SAFE_INTEGER);
    const stranger = repo.createSession(randomUUID(), randomUUID(), 'Stranger', Number.MAX_SAFE_INTEGER);
    const token = randomUUID(), roomId = repo.createRoom(gm.id, 'Rolls', token);
    repo.joinRoom(player.id, token);
    const otherRoomId = repo.createRoom(player.id, 'Other rolls', randomUUID());
    const requestId = randomUUID(), hash = 'original-payload-hash';
    let generations = 0;
    const generate: Parameters<Repository['storeRoll']>[4] = () => {
      generations++;
      return { roomId, authorId: player.id, authorName: player.displayName, originalExpression: 'd6', expression: '1d6', mode: 'normal', dice: [{ sides: 6, value: 4, kept: true, sign: 1, termIndex: 0 }], flatModifier: 0, total: 4, label: 'Quick roll', visibility: 'gm' };
    };
    const accepted = repo.storeRoll(roomId, player.id, requestId, hash, generate);
    expect(accepted.created).toBe(true);
    expect(generations).toBe(1);
    repo.archiveRoom(roomId, gm.id);
    repo.archiveRoom(otherRoomId, player.id);
    const changes = repo.db.prepare('SELECT total_changes() AS count').get()!.count;

    let retry: ReturnType<Repository['storeRoll']> | undefined;
    expect(() => { retry = repo.storeRoll(roomId, player.id, requestId, hash, generate); }).not.toThrow();
    expect(retry).toEqual({ receipt: accepted.receipt, created: false });
    expect(() => repo.storeRoll(roomId, player.id, requestId, 'changed-payload-hash', generate)).toThrow(expect.objectContaining({ statusCode: 409, code: 'CONFLICT' }));
    expect(() => repo.storeRoll(roomId, player.id, randomUUID(), hash, generate)).toThrow(expect.objectContaining({ statusCode: 409, code: 'ARCHIVED' }));
    expect(() => repo.storeRoll(roomId, gm.id, requestId, hash, generate)).toThrow(expect.objectContaining({ statusCode: 409, code: 'ARCHIVED' }));
    expect(() => repo.storeRoll(otherRoomId, player.id, requestId, hash, generate)).toThrow(expect.objectContaining({ statusCode: 409, code: 'ARCHIVED' }));
    expect(() => repo.storeRoll(roomId, stranger.id, requestId, hash, generate)).toThrow(expect.objectContaining({ statusCode: 403, code: 'FORBIDDEN' }));
    expect(generations).toBe(1);
    expect(repo.db.prepare('SELECT total_changes() AS count').get()!.count).toBe(changes);
    expect(repo.db.prepare('SELECT receipt FROM rolls').all()).toEqual([{ receipt: JSON.stringify(accepted.receipt) }]);
    expect(repo.rollHistory(roomId, player.id)).toEqual([accepted.receipt]);

    repo.db.prepare('DELETE FROM memberships WHERE room_id=? AND session_id=?').run(roomId, player.id);
    expect(() => repo.storeRoll(roomId, player.id, requestId, hash, generate)).toThrow(expect.objectContaining({ statusCode: 403, code: 'FORBIDDEN' }));
    expect(generations).toBe(1);
  } finally { repo.close(); }
});
it('GM-only history and snapshots are filtered before pagination', async () => {
  let time = Date.now();
  const { app, gm, player, other, id } = await setup({ now: () => time, rollDie: () => 1 });
  let privateId = '';
  for (let i = 0; i < 55; i++) {
    time += 1100;
    const receipt = (await app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload: { requestId: randomUUID(), expression: 'd6', visibility: i === 1 ? 'gm' : 'public' } })).json();
    if (i === 1) privateId = receipt.id;
  }
  const fetch = (cookie: string, suffix = '') => app.inject({ url: `/api/rooms/${id}/rolls${suffix}`, headers: { cookie } });
  const page = (await fetch(other.cookie)).json(); expect(page).toHaveLength(50); expect(page[0].sequence).toBe(55);
  const older = (await fetch(other.cookie, `?before=${page[49].sequence}`)).json();
  expect(older).toHaveLength(4); expect(older.some((r: {id:string}) => r.id === privateId)).toBe(false);
  expect((await fetch(gm.cookie, '?before=6')).json().some((r: {id:string}) => r.id === privateId)).toBe(true);
  expect((await fetch(player.cookie, '?before=6')).json().some((r: {id:string}) => r.id === privateId)).toBe(true);
  expect((await fetch(other.cookie, '?before=-2')).statusCode).toBe(400);
  const snapshot = (await app.inject({ url: `/api/rooms/${id}`, headers: { cookie: other.cookie } })).json();
  expect(snapshot.rolls).toEqual(page);
});
it('resolves presets from the latest selected owned character while old receipts stay unchanged', async () => {
  const { app, player, id } = await setup({ rollDie: () => 10 });
  const character = (await app.inject({ method: 'POST', url: '/api/characters', headers: { cookie: player.cookie }, payload: sheet })).json();
  const preset = (await app.inject({ method: 'POST', url: `/api/characters/${character.id}/presets`, headers: { cookie: player.cookie }, payload: { name: 'Bow', steps: [{ name: 'Attack', expression: 'd20', modifierKey: 'attack', bonus: 2, mode: 'normal' }] } })).json();
  const roll = () => app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload: { requestId: randomUUID(), characterId: character.id, presetId: preset.id } });
  expect((await roll()).statusCode).toBe(400);
  await app.inject({ method: 'PATCH', url: `/api/rooms/${id}/character`, headers: { cookie: player.cookie }, payload: { characterId: character.id } });
  const old = (await roll()).json(); expect(old.total).toBe(17); expect(old.characterName).toBe(sheet.name);
  expect(old.originalExpression).toBe('d20'); expect(old.expression).toBe('1d20+5+2');
  const current = (await app.inject({ url: `/api/characters/${character.id}`, headers: { cookie: player.cookie } })).json();
  await app.inject({ method: 'PATCH', url: `/api/characters/${character.id}`, headers: { cookie: player.cookie }, payload: { version: current.version, modifiers: { ...sheet.modifiers, attack: 9 } } });
  expect((await roll()).json().total).toBe(21);
  expect((await app.inject({ url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie } })).json()[1]).toEqual(old);
});
it('does not accept a receipt if SQLite commit fails', async () => {
  const repo = new Repository();
  const { app, player, id } = await setup({ repository: repo, rollDie: () => 1 });
  repo.db.exec("CREATE TRIGGER reject_roll BEFORE INSERT ON rolls BEGIN SELECT RAISE(ABORT, 'private failure'); END;");
  const res = await app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload: { expression: 'd6', requestId: randomUUID() } });
  expect(res.statusCode).toBe(500); expect(res.body).not.toContain('private failure');
  expect((await app.inject({ url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie } })).json()).toEqual([]);
  await app.close(); apps.splice(apps.indexOf(app),1); repo.close();
});
it('uses cryptographic production randomness in the valid die range and enforces burst throttling', async () => {
  const { app, player, id } = await setup();
  for (let i = 0; i < 11; i++) {
    const res = await app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload: { requestId: randomUUID(), expression: '3d6' } });
    expect(res.statusCode).toBe(i < 10 ? 200 : 429);
    if (i < 10) for (const die of res.json().dice) { expect(die.value).toBeGreaterThanOrEqual(1); expect(die.value).toBeLessThanOrEqual(6); }
  }
});
