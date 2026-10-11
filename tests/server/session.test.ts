import { afterEach, expect, it } from 'vitest';
import { testApp } from '../helpers/server.js';
const apps: Awaited<ReturnType<typeof testApp>>[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
it('issues opaque cookie identity and restores and updates the public session', async () => {
  const app = await testApp(); apps.push(app);
  const created = await app.inject({ method: 'POST', url: '/api/session', payload: { displayName: 'Mira' } });
  expect(created.statusCode).toBe(200);
  const session = created.json();
  expect(session).toEqual({ id: expect.any(String), displayName: 'Mira' });
  const header = String(created.headers['set-cookie']);
  expect(header).toContain('HttpOnly'); expect(header).toContain('SameSite=Strict');
  const cookie = header.split(';')[0]!;
  expect(cookie).not.toContain(session.id);
  expect((await app.inject({ url: '/api/session', headers: { cookie } })).json()).toEqual(session);
  const updated = await app.inject({ method: 'PATCH', url: '/api/session', headers: { cookie }, payload: { displayName: 'Renamed' } });
  expect(updated.json()).toEqual({ ...session, displayName: 'Renamed' });
  expect((await app.inject({ url: '/api/session', headers: { cookie: 'dndice_session=forged' } })).statusCode).toBe(401);
  expect((await app.inject({ method: 'POST', url: '/api/session', payload: { displayName: '<script>bad</script>' } })).statusCode).toBe(400);
});
it('accepts the shared eighty-character display name contract', async () => {
  const app = await testApp(); apps.push(app);
  const name = 'n'.repeat(80);
  const response = await app.inject({ method: 'POST', url: '/api/session', payload: { displayName: name } });
  expect(response.statusCode).toBe(200); expect(response.json().displayName).toBe(name);
});
