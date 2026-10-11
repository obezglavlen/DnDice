import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { guest, testApp } from '../helpers/server.js';
const apps: Awaited<ReturnType<typeof testApp>>[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
it('rejects foreign Origin and oversized/unknown bodies and returns safe API errors', async () => {
  const app = await testApp(); apps.push(app);
  expect((await app.inject({ method: 'POST', url: '/api/session', headers: { origin: 'https://evil.invalid' }, payload: { displayName: 'Mira' } })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url: '/api/session', headers: { origin: 'http://127.0.0.1:5173' }, payload: { displayName: 'Mira' } })).statusCode).toBe(200);
  const g = await guest(app);
  expect((await app.inject({ method: 'PATCH', url: '/api/session', headers: { cookie: g.cookie }, payload: { displayName: 'Mira', id: 'forged' } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'POST', url: '/api/session', payload: { displayName: 'x'.repeat(100001) } })).statusCode).toBe(413);
  const missing = await app.inject({ url: '/api/not-real' });
  expect(missing.statusCode).toBe(404); expect(missing.json()).toHaveProperty('error.code');
  expect((await app.inject({ url: '/api/health' })).json()).toEqual({ status: 'ok' });
});
it('validates production origin and issues Secure cookies only for HTTPS production', async () => {
  await expect(testApp({ production: true, appOrigin: 'http://127.0.0.1:5173' })).rejects.toThrow(/HTTPS/i);
  await expect(testApp({ appOrigin: 'https://site.invalid/path' })).rejects.toThrow(/origin/i);
  const app = await testApp({ production: true, appOrigin: 'https://site.invalid' }); apps.push(app);
  const res = await app.inject({ method: 'POST', url: '/api/session', payload: { displayName: 'Secure' } });
  expect(res.statusCode).toBe(200); expect(String(res.headers['set-cookie'])).toContain('Secure');
});
it('bounds room creation and invitation attempts by IP', async () => {
  const app = await testApp(); apps.push(app);
  const g = await guest(app);
  for (let i = 0; i < 6; i++) {
    const res = await app.inject({ method: 'POST', url: '/api/rooms', headers: { cookie: g.cookie }, payload: { title: 'Room' } });
    expect(res.statusCode).toBe(i < 5 ? 200 : 429);
  }
  for (let i = 0; i < 21; i++) {
    const res = await app.inject({ method: 'POST', url: '/api/rooms/join', headers: { cookie: g.cookie }, payload: { token: 'a'.repeat(43) } });
    expect(res.statusCode).toBe(i < 20 ? 404 : 429);
  }
});
it('serves production files and SPA routes without changing API and asset failures into HTML success', async () => {
  const scratch = 'C:/Users/user/AppData/Local/hermes/cache/scratch';
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, 'dndice-static-'));
  // Isolated fixture, not a claim that the real client has been built.
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>Static fixture</title>');
  writeFileSync(join(dir, 'app.js'), 'globalThis.fixture = true;');
  const app = await testApp({ staticDir: dir, production: true, appOrigin: 'https://table.invalid' });
  try {
    const root = await app.inject({ url: '/' }); expect(root.statusCode).toBe(200); expect(root.body).toContain('Static fixture');
    expect(root.headers['x-content-type-options']).toBe('nosniff');
    expect((await app.inject({ url: '/rooms/example', headers: { accept: 'text/html' } })).statusCode).toBe(200);
    expect((await app.inject({ url: '/app.js' })).body).toContain('globalThis.fixture');
    for (const path of ['/api/nope', '/api', '/socket.io/nope', '/assets/missing', '/missing.js']) {
      const res = await app.inject({ url: path, headers: { accept: 'text/html' } }); expect(res.statusCode).toBe(404); expect(res.body).not.toContain('Static fixture');
    }
    expect((await app.inject({ method: 'POST', url: '/unknown', payload: {} })).statusCode).toBe(404);
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
