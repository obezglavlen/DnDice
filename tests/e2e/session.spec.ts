import { test, expect, type Browser, type BrowserContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { browserRoom } from '../helpers/server.js';
const BASE = 'http://127.0.0.1:5173';
async function guest(browser: Browser, name: string): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL: BASE });
  const response = await context.request.post('/api/session', { data: { displayName: name } });
  expect(response.ok()).toBeTruthy();
  return context;
}
async function room(context: BrowserContext) {
  return browserRoom(context.request, `The Lantern Table ${randomUUID().slice(0, 6)}`);
}
async function join(context: BrowserContext, inviteUrl: string) {
  const token = new URLSearchParams(new URL(inviteUrl).hash.slice(1)).get('invite');
  const response = await context.request.post('/api/rooms/join', { data: { token } });
  expect(response.ok()).toBeTruthy();
}

test('create and join a room through the lobby controls', async ({ browser }) => {
  const gm = await guest(browser, 'Mara GM');
  const player = await guest(browser, 'Tarin Player');
  try {
    const moduleResponse = await gm.request.get('/api.ts');
    expect(moduleResponse.status(), 'Vite must serve /api.ts as a client module, not proxy it to the API').toBe(200);
    expect(moduleResponse.headers()['content-type']).toContain('javascript');
    const gmPage = await gm.newPage();
    await gmPage.goto('/');
    await gmPage.getByTestId('room-title').fill(`Lantern ${randomUUID().slice(0, 6)}`);
    // Shared loopback fixtures can exhaust the real create throttle. Retry only
    // a confirmed pre-write 429, never an ambiguous result.
    for (let attempt = 0; attempt < 6; attempt++) {
      const [response] = await Promise.all([
        gmPage.waitForResponse(value => value.url().endsWith('/api/rooms') && value.request().method() === 'POST'),
        gmPage.getByTestId('create-room').click(),
      ]);
      if (response.ok()) break;
      expect(response.status()).toBe(429);
      expect(attempt).toBeLessThan(5);
      await gmPage.waitForTimeout(3100);
    }
    await expect(gmPage).toHaveURL(/\/rooms\//);
    const roomId = gmPage.url().split('/rooms/')[1].split(/[?#]/)[0];
    const rotated = await gm.request.post(`/api/rooms/${roomId}/invite/rotate`);
    expect(rotated.ok()).toBeTruthy();
    const { inviteUrl } = await rotated.json();
    const playerPage = await player.newPage();
    await playerPage.goto(inviteUrl);
    await expect(playerPage.getByTestId('join-token')).not.toHaveValue('');
    await playerPage.getByTestId('join-room').click();
    await expect(playerPage).toHaveURL(new RegExp(`/rooms/${roomId}`));
    await expect(playerPage.getByTestId('roll-expression')).toBeVisible();
    await expect(gmPage.getByText('Tarin Player', { exact: true }).first()).toBeVisible();
    expect(playerPage.url()).not.toContain('invite=');
  } finally { await gm.close(); await player.close(); }
});

test('character editing and linked preset use current saved modifiers', async ({ browser }) => {
  const owner = await guest(browser, 'Character Owner');
  try {
    const characterResponse = await owner.request.post('/api/characters', { data: { name: 'Tarin', ancestry: 'Human', className: 'Ranger', level: 3, hp: 24, maxHp: 24, ac: 15, speed: 30, modifiers: { strength: 3, perception: 4 } } });
    expect(characterResponse.ok()).toBeTruthy();
    const character = await characterResponse.json();
    const page = await owner.newPage();
    await page.goto(`/characters/${character.id}`);
    await page.getByTestId('character-name').fill('Tarin Reed');
    await page.getByTestId('character-save').click();
    await expect.poll(async () => (await (await owner.request.get(`/api/characters/${character.id}`)).json()).name).toBe('Tarin Reed');
    const presetResponse = await owner.request.post(`/api/characters/${character.id}/presets`, { data: { name: 'Perception', steps: [{ name: 'Check', expression: 'd20', modifierKey: 'perception', bonus: 1, mode: 'normal' }] } });
    expect(presetResponse.ok()).toBeTruthy();
    const preset = await presetResponse.json();
    const created = await room(owner);
    const id = created.snapshot.room.id;
    expect((await owner.request.patch(`/api/rooms/${id}/character`, { data: { characterId: character.id } })).ok()).toBeTruthy();
    const firstResponse = await owner.request.post(`/api/rooms/${id}/rolls`, { data: { presetId: preset.id, stepIndex: 0, requestId: randomUUID() } });
    expect(firstResponse.ok()).toBeTruthy();
    const first = await firstResponse.json();
    expect(first.flatModifier).toBe(5);
    const current = await (await owner.request.get(`/api/characters/${character.id}`)).json();
    const { id: _id, ownerId: _ownerId, presets: _presets, ...editable } = current;
    expect((await owner.request.patch(`/api/characters/${character.id}`, { data: { ...editable, modifiers: { ...current.modifiers, perception: 8 }, version: current.version } })).ok()).toBeTruthy();
    const second = await (await owner.request.post(`/api/rooms/${id}/rolls`, { data: { presetId: preset.id, requestId: randomUUID() } })).json();
    expect(second.flatModifier).toBe(9);
    const history = await (await owner.request.get(`/api/rooms/${id}/rolls`)).json();
    expect(history.find((receipt: { id: string }) => receipt.id === first.id)).toEqual(first);
  } finally { await owner.close(); }
});

test('public roll is shared once and survives reload and explicit retry', async ({ browser }) => {
  const gm = await guest(browser, 'Public GM');
  const player = await guest(browser, 'Public Player');
  try {
    const created = await room(gm); const id = created.snapshot.room.id;
    await join(player, created.inviteUrl);
    const a = await gm.newPage(); const b = await player.newPage();
    await Promise.all([a.goto(`/rooms/${id}`), b.goto(`/rooms/${id}`)]);
    await a.getByTestId('roll-expression').fill('2d6+3');
    await a.getByTestId('roll-submit').click();
    await expect(a.getByTestId('roll-card')).toHaveCount(1);
    await expect(b.getByTestId('roll-card')).toHaveCount(1);
    const receiptId = await a.getByTestId('roll-card').getAttribute('data-roll-id');
    expect(await b.getByTestId('roll-card').getAttribute('data-roll-id')).toBe(receiptId);
    expect(await b.getByTestId('roll-card').getAttribute('data-total')).toBe(await a.getByTestId('roll-card').getAttribute('data-total'));
    await b.reload(); await expect(b.getByTestId('roll-card')).toHaveCount(1);
    const request = { expression: 'd20+2', requestId: randomUUID() };
    const first = await (await player.request.post(`/api/rooms/${id}/rolls`, { data: request })).json();
    const retry = await (await player.request.post(`/api/rooms/${id}/rolls`, { data: request })).json();
    expect(retry).toEqual(first);
    await expect(a.getByTestId('roll-card')).toHaveCount(2);
    await expect(b.getByTestId('roll-card')).toHaveCount(2);
  } finally { await gm.close(); await player.close(); }
});

test('GM initiative and private/shared notes remain usable across reload', async ({ browser }) => {
  const gm = await guest(browser, 'Tools GM');
  try {
    const created = await room(gm); const id = created.snapshot.room.id;
    const page = await gm.newPage(); await page.goto(`/rooms/${id}`);
    await page.getByTestId('initiative-name').fill('Tarin');
    await page.getByTestId('initiative-value').fill('18');
    await page.getByTestId('initiative-add').click();
    await page.getByTestId('initiative-start').click();
    await expect(page.getByTestId('initiative-round')).toContainText('1');
    await page.getByTestId('initiative-next').click();
    await expect(page.getByTestId('initiative-round')).toContainText('2');
    await page.getByTestId('private-note').fill('Keep this note private.');
    await page.getByTestId('private-note-save').click();
    await expect.poll(async () => (await (await gm.request.get(`/api/rooms/${id}/notes/me`)).json()).text).toBe('Keep this note private.');
    await page.getByTestId('shared-note').fill('Meet at the lantern bridge.');
    await page.getByTestId('shared-note-save').click();
    await page.reload();
    await expect(page.getByTestId('private-note')).toHaveValue('Keep this note private.');
    await expect(page.getByTestId('shared-note')).toHaveValue('Meet at the lantern bridge.');
  } finally { await gm.close(); }
});
test('delete room from journal is GM-only and requires confirmation', async ({ browser }) => {
  const gm = await guest(browser, 'Journal GM'), player = await guest(browser, 'Journal Player');
  try {
    const created = await room(gm), id = created.snapshot.room.id;
    await join(player, created.inviteUrl);
    const a = await gm.newPage(), b = await player.newPage();
    await Promise.all([a.goto('/'), b.goto('/')]);
    const control = a.getByRole('button', { name: `Delete room ${created.snapshot.room.title}` });
    await expect(control).toBeVisible();
    await expect(b.getByRole('button', { name: `Delete room ${created.snapshot.room.title}` })).toHaveCount(0);
    a.once('dialog', dialog => dialog.dismiss()); await control.click();
    await expect(control).toBeVisible();
    expect((await gm.request.get(`/api/rooms/${id}`)).ok()).toBe(true);
    a.once('dialog', dialog => dialog.accept()); await control.click();
    await expect(control).toHaveCount(0);
    await b.reload(); await expect(b.getByText(created.snapshot.room.title)).toHaveCount(0);
    expect((await gm.request.get(`/api/rooms/${id}`)).status()).toBe(404);
  } finally { await gm.close(); await player.close(); }
});
test('delete character from journal detaches it but preserves past rolls', async ({ browser }) => {
  const owner = await guest(browser, 'Sheet Owner'), other = await guest(browser, 'Other');
  try {
    const created = await room(owner), id = created.snapshot.room.id;
    const data = { name: 'Removable Hero', ancestry: '', className: '', level: 1,
      hp: 10, maxHp: 10, ac: 10, speed: 30, modifiers: {} };
    const hero = await (await owner.request.post('/api/characters', { data })).json();
    await owner.request.post(`/api/characters/${hero.id}/presets`, {
      data: { name: 'Action', steps: [{ name: 'Strike', expression: 'd6', mode: 'normal' }] },
    });
    await owner.request.patch(`/api/rooms/${id}/character`, { data: { characterId: hero.id } });
    const accepted = await (await owner.request.post(`/api/rooms/${id}/rolls`, {
      data: { expression: 'd6', requestId: randomUUID() },
    })).json();
    const page = await owner.newPage(); await page.goto('/');
    const button = page.getByRole('button', { name: 'Delete character Removable Hero' });
    await expect(button).toBeVisible();
    const otherPage = await other.newPage(); await otherPage.goto('/');
    await expect(otherPage.getByRole('button', { name: 'Delete character Removable Hero' })).toHaveCount(0);
    page.once('dialog', dialog => dialog.dismiss()); await button.click();
    expect((await owner.request.get(`/api/characters/${hero.id}`)).ok()).toBe(true);
    page.once('dialog', dialog => dialog.accept()); await button.click();
    await expect(button).toHaveCount(0);
    expect((await owner.request.get(`/api/characters/${hero.id}`)).status()).toBe(404);
    const snapshot = await (await owner.request.get(`/api/rooms/${id}`)).json();
    expect(snapshot.members[0].characterId).toBeUndefined();
    expect(snapshot.rolls.some((roll: { id: string }) => roll.id === accepted.id)).toBe(true);
  } finally { await owner.close(); await other.close(); }
});
