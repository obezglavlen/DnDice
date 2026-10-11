import { buildApp, type AppOptions } from '../../src/server/app.js';
import type { APIRequestContext } from '@playwright/test';
export async function testApp(options: AppOptions = {}) {
  const app = await buildApp({ dbPath: ':memory:', ...options });
  await app.ready();
  return app;
}
export async function guest(app: Awaited<ReturnType<typeof testApp>>, displayName = 'Guest') {
  const response = await app.inject({ method: 'POST', url: '/api/session', payload: { displayName } });
  if (response.statusCode !== 200) throw new Error(response.body);
  return { cookie: response.cookies.map(c => `${c.name}=${c.value}`).join('; '), session: response.json() };
}
export const sheet = { name: 'Mira', ancestry: 'Elf', className: 'Ranger', level: 3, hp: 20, maxHp: 25, ac: 15, speed: 30, modifiers: { dexterity: 4, attack: 5 } };
export async function browserRoom(request: APIRequestContext, title: string) {
  const data = { title };
  let response = await request.post('/api/rooms', { data });
  // Browser fixtures share one loopback IP. A 429 has not created a room;
  // retry only that explicit throttle, never other failed mutations.
  for (let attempt = 0; response.status() === 429 && attempt < 5; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 3100));
    response = await request.post('/api/rooms', { data });
  }
  if (!response.ok()) throw new Error(`Room fixture failed (${response.status()}): ${await response.text()}`);
  return response.json();
}
