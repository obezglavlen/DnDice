import { afterEach, expect, it } from 'vitest';
import { guest, sheet, testApp } from '../helpers/server.js';
import { Repository } from '../../src/server/repository.js';
const apps: Awaited<ReturnType<typeof testApp>>[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
it('CRUD protects ownership and stale versions, attaches only an owned safe character summary', async () => {
  const app = await testApp(); apps.push(app);
  const a = await guest(app, 'A'), b = await guest(app, 'B');
  const created = await app.inject({ method: 'POST', url: '/api/characters', headers: { cookie: a.cookie }, payload: sheet });
  expect(created.statusCode).toBe(200);
  const character = created.json(), url = `/api/characters/${character.id}`;
  expect(character).toMatchObject({ ...sheet, ownerId: a.session.id, presets: [], version: 1 });
  expect((await app.inject({ url: '/api/characters', headers: { cookie: a.cookie } })).json()).toEqual([character]);
  expect((await app.inject({ url, headers: { cookie: b.cookie } })).statusCode).toBe(404);
  const patch = { method: 'PATCH' as const, url, headers: { cookie: a.cookie }, payload: { hp: 18, version: 1 } };
  expect((await app.inject(patch)).json()).toMatchObject({ hp: 18, version: 2 });
  expect((await app.inject(patch)).statusCode).toBe(409);
  expect((await app.inject({ ...patch, payload: { hp: 1.5, version: 2 } })).statusCode).toBe(400);
  const room = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: a.cookie }, payload: { title: 'Party' } })).json();
  await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: b.cookie }, payload: { token: room.inviteUrl.split('#invite=')[1] } });
  const selectUrl = `/api/rooms/${room.snapshot.room.id}/character`;
  expect((await app.inject({ method: 'PATCH', url: selectUrl, headers: { cookie: b.cookie }, payload: { characterId: character.id } })).statusCode).toBe(404);
  const attached = (await app.inject({ method: 'PATCH', url: selectUrl, headers: { cookie: a.cookie }, payload: { characterId: character.id } })).json();
  expect(attached.members[0].character).toMatchObject({ name: sheet.name });
  expect(attached.members[0].character).not.toHaveProperty('ownerId');
  expect(attached.members[0].character).not.toHaveProperty('presets');
  expect((await app.inject({ method: 'DELETE', url, headers: { cookie: b.cookie } })).statusCode).toBe(404);
  expect((await app.inject({ method: 'DELETE', url, headers: { cookie: a.cookie } })).statusCode).toBe(204);
  expect((await app.inject({ url: `/api/rooms/${room.snapshot.room.id}`, headers: { cookie: b.cookie } })).json().members[0]).not.toHaveProperty('characterId');
});
it('saves structured presets with per-preset versions and disallows unvalidated fields', async () => {
  const app = await testApp(); apps.push(app);
  const a = await guest(app);
  const char = (await app.inject({ method: 'POST', url: '/api/characters', headers: { cookie: a.cookie }, payload: sheet })).json();
  const url = `/api/characters/${char.id}/presets`;
  const input = { name: 'Bow', steps: [{ name: 'Attack', expression: 'd20', modifierKey: 'attack', bonus: 1, mode: 'normal' }, { name: 'Damage', expression: 'd8+2', mode: 'normal' }] };
  const result = await app.inject({ method: 'POST', url, headers: { cookie: a.cookie }, payload: input });
  expect(result.statusCode).toBe(200);
  const preset = result.json(); expect(preset).toMatchObject({ ...input, version: 1 });
  const save = { method: 'PATCH' as const, url: `${url}/${preset.id}`, headers: { cookie: a.cookie }, payload: { name: 'Longbow', version: 1 } };
  expect((await app.inject(save)).json()).toMatchObject({ name: 'Longbow', version: 2 });
  expect((await app.inject(save)).statusCode).toBe(409);
  expect((await app.inject({ method: 'POST', url, headers: { cookie: a.cookie }, payload: { ...input, ownerId: a.session.id } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'DELETE', url: `${url}/${preset.id}?version=1`, headers: { cookie: a.cookie } })).statusCode).toBe(409);
  expect((await app.inject({ method: 'DELETE', url: `${url}/${preset.id}?version=2`, headers: { cookie: a.cookie } })).statusCode).toBe(204);
});
it('rejects null preset fields instead of silently keeping saved values', async () => {
  const app = await testApp(); apps.push(app); const g = await guest(app);
  const char = (await app.inject({ method:'POST', url:'/api/characters',headers:{cookie:g.cookie},payload:sheet })).json();
  const base = `/api/characters/${char.id}/presets`;
  const preset = (await app.inject({ method:'POST',url:base,headers:{cookie:g.cookie},payload:{name:'Preset',steps:[{name:'Roll',expression:'d6',mode:'normal'}]} })).json();
  for (const field of ['name','steps']) expect((await app.inject({ method:'PATCH',url:`${base}/${preset.id}`,headers:{cookie:g.cookie},payload:{version:1,[field]:null} })).statusCode).toBe(400);
});
it('rolls back selected character if its room revision write fails', async () => {
  const repo = new Repository(), app = await testApp({repository:repo}); const g = await guest(app);
  try {
    const char = (await app.inject({ method:'POST',url:'/api/characters',headers:{cookie:g.cookie},payload:sheet })).json();
    const room = (await app.inject({ method:'POST',url:'/api/rooms',headers:{cookie:g.cookie},payload:{title:'Atomic select'} })).json();
    const id = room.snapshot.room.id;
    repo.db.exec("CREATE TRIGGER reject_revision BEFORE UPDATE OF version ON rooms BEGIN SELECT RAISE(ABORT,'failure'); END;");
    expect((await app.inject({ method:'PATCH',url:`/api/rooms/${id}/character`,headers:{cookie:g.cookie},payload:{characterId:char.id} })).statusCode).toBe(500);
    expect((await app.inject({url:`/api/rooms/${id}`,headers:{cookie:g.cookie}})).json().members[0]).not.toHaveProperty('characterId');
  } finally { await app.close(); repo.close(); }
});
it('advances room snapshot revisions for character and display name changes and rolls them back on SQLite failure', async () => {
  const repo = new Repository(), app = await testApp({repository:repo}); const g = await guest(app);
  try {
    const char = (await app.inject({method:'POST',url:'/api/characters',headers:{cookie:g.cookie},payload:sheet})).json();
    const room = (await app.inject({method:'POST',url:'/api/rooms',headers:{cookie:g.cookie},payload:{title:'Revisions'}})).json();
    const id = room.snapshot.room.id;
    const selected = (await app.inject({method:'PATCH',url:`/api/rooms/${id}/character`,headers:{cookie:g.cookie},payload:{characterId:char.id}})).json();
    await app.inject({method:'PATCH',url:`/api/characters/${char.id}`,headers:{cookie:g.cookie},payload:{version:1,hp:19}});
    const changed = (await app.inject({url:`/api/rooms/${id}`,headers:{cookie:g.cookie}})).json();
    expect(changed.room.version).toBeGreaterThan(selected.room.version);
    await app.inject({method:'PATCH',url:'/api/session',headers:{cookie:g.cookie},payload:{displayName:'New name'}});
    const renamed = (await app.inject({url:`/api/rooms/${id}`,headers:{cookie:g.cookie}})).json();
    expect(renamed.room.version).toBeGreaterThan(changed.room.version);
    repo.db.exec("CREATE TRIGGER fail_character_revision BEFORE UPDATE OF version ON rooms BEGIN SELECT RAISE(ABORT,'failure'); END;");
    expect((await app.inject({method:'PATCH',url:`/api/characters/${char.id}`,headers:{cookie:g.cookie},payload:{version:2,hp:18}})).statusCode).toBe(500);
    expect((await app.inject({url:`/api/characters/${char.id}`,headers:{cookie:g.cookie}})).json()).toMatchObject({version:2,hp:19});
  } finally { await app.close(); repo.close(); }
});
