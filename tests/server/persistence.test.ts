import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { startServer } from '../../src/server/index.js';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { Repository } from '../../src/server/repository.js';
import { loadConfig } from '../../src/server/config.js';
import { hashToken } from '../../src/server/session.js';
import { guest, sheet, testApp } from '../helpers/server.js';
const scratch = 'C:/Users/user/AppData/Local/hermes/cache/scratch';
mkdirSync(scratch, { recursive: true });
it('refuses a newer unsupported schema instead of changing its migration marker', () => {
  const dir = mkdtempSync(join(scratch,'dndice-future-')), path = join(dir,'database.sqlite');
  let unexpected: Repository | undefined;
  try {
    const db = new DatabaseSync(path); db.exec('PRAGMA user_version=99'); db.close();
    expect(() => { unexpected = new Repository(path); }).toThrow(/schema/i);
    const reopened = new DatabaseSync(path); expect(reopened.prepare('PRAGMA user_version').get()!.user_version).toBe(99); reopened.close();
  } finally { unexpected?.close(); rmSync(dir,{recursive:true,force:true}); }
});
it('persists real guest identity, rooms, selected character, presets, receipts, initiative and both notes across close/reopen', async () => {
  const dir = mkdtempSync(join(scratch,'dndice-persistence-')), path = join(dir,'database.sqlite');
  let app = await testApp({ dbPath: path, rollDie: () => 6 });
  try {
    const gm = await guest(app,'Persistent GM'), player = await guest(app,'Persistent Player');
    const created = (await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: gm.cookie }, payload: { title: 'Saved room' } })).json();
    const id = created.snapshot.room.id;
    await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: player.cookie }, payload: { token: created.inviteUrl.split('#invite=')[1] } });
    const character = (await app.inject({ method: 'POST', url: '/api/characters', headers: { cookie: player.cookie }, payload: sheet })).json();
    await app.inject({ method: 'POST', url: `/api/characters/${character.id}/presets`, headers: { cookie: player.cookie }, payload: { name: 'Save', steps: [{ name:'Save', expression:'d20', mode:'normal' }] } });
    await app.inject({ method: 'PATCH', url: `/api/rooms/${id}/character`, headers: { cookie: player.cookie }, payload: { characterId: character.id } });
    const roll = await app.inject({ method: 'POST', url: `/api/rooms/${id}/rolls`, headers: { cookie: player.cookie }, payload: { expression: 'd6', requestId: randomUUID(), visibility: 'gm' } }); expect(roll.statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: `/api/rooms/${id}/initiative`, headers: { cookie: gm.cookie }, payload: { version: 0, action: { type: 'add', name:'Hero', initiative: 12 } } });
    await app.inject({ method: 'PUT', url: `/api/rooms/${id}/notes/shared`, headers: { cookie: gm.cookie }, payload: { version:0,text:'Shared' } });
    await app.inject({ method: 'PUT', url: `/api/rooms/${id}/notes/me`, headers: { cookie: player.cookie }, payload: { version:0,text:'Private' } });
    const before = (await app.inject({ url: `/api/rooms/${id}`, headers: { cookie: player.cookie } })).json();
    expect(before.initiative.entries).toHaveLength(1); expect(before.sharedNote.text).toBe('Shared'); expect(before.privateNote.text).toBe('Private');
    expect(before.members[1].character.name).toBe(sheet.name);
    await app.close();
    app = await testApp({ dbPath: path });
    expect((await app.inject({ url: '/api/session', headers: { cookie: player.cookie } })).json()).toEqual(player.session);
    expect((await app.inject({ url: `/api/rooms/${id}`, headers: { cookie: player.cookie } })).json()).toEqual(before);
    expect((await app.inject({ url: `/api/characters/${character.id}`, headers: { cookie: player.cookie } })).json().presets).toHaveLength(1);
    await app.close();
    const repo = new Repository(path);
    try {
      const row = repo.db.prepare('SELECT token_hash FROM sessions WHERE id=?').get(player.session.id)!;
      const raw = player.cookie.split('=')[1]!; expect(row.token_hash).toBe(hashToken(raw)); expect(row.token_hash).not.toBe(raw);
      expect(() => repo.db.prepare('INSERT INTO memberships VALUES(?,?,NULL,0,?)').run('missing-room',player.session.id,'{}')).toThrow(/FOREIGN KEY/);
      repo.db.prepare('UPDATE sessions SET expires_at=0 WHERE id=?').run(player.session.id);
      const restored = await testApp({ repository: repo });
      expect((await restored.inject({ url:'/api/session', headers:{cookie:player.cookie} })).statusCode).toBe(401);
      await restored.close();
    } finally { repo.close(); }
  } finally { await app.close(); rmSync(dir,{recursive:true,force:true}); }
});
it('validates environment port, origin, data directory and host before startup', () => {
  expect(loadConfig({})).toMatchObject({ port:3001,host:'127.0.0.1',production:false,appOrigin:'http://127.0.0.1:5173' });
  for (const PORT of ['0','65536','1.5','abc']) expect(() => loadConfig({PORT})).toThrow(/PORT/);
  expect(() => loadConfig({NODE_ENV:'production'})).toThrow(/HTTPS/);
  expect(() => loadConfig({DATA_DIR:''})).toThrow(/DATA_DIR/);
  expect(() => loadConfig({HOST:'bad host'})).toThrow(/HOST/);
});
it('serves the built client and trusts its local origin when compiled-client mode is requested', async () => {
  // Build the actual client so this regression also works in a fresh checkout.
  execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], { stdio: 'pipe' });
  const dir = mkdtempSync(join(scratch, 'dndice-built-start-'));
  const probe = createServer();
  await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('No test port');
  const port = address.port;
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  const app = await startServer({ NODE_ENV: 'development', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir }, true);
  try {
    const html = await app.inject({ url: '/', headers: { accept: 'text/html' } });
    expect(html.statusCode).toBe(200);
    expect(html.body).toMatch(/<!doctype html>/i);
    const session = await app.inject({ method: 'POST', url: '/api/session', headers: { origin: `http://127.0.0.1:${port}` }, payload: { displayName: 'Local built guest' } });
    expect(session.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/missing', headers: { accept: 'text/html' } })).statusCode).toBe(404);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
}, 30_000);
