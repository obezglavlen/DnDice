# More Themes, Permanent Removal, and Better Dice Implementation Plan

> **For Hermes:** After explicit approval, implement this plan task-by-task with test-first changes and the project's two reviews. This document is planning only; none of the commands below have been run for this feature.

**Goal:** Add three distinct, shape-changing personal themes; let owners permanently remove rooms and characters with safe, visible controls; and make authoritative 3D dice modestly larger and more convincing without changing roll outcomes.

**Architecture:** Keep themes client-only, using one typed catalog for the picker/persistence and CSS variables plus matching Three.js palettes/floor silhouettes. Delete a room atomically through the existing SQLite repository, expose a GM-only DELETE endpoint, broadcast a minimal room-deleted event only after commit, and prevent old snapshots from resurrecting the room client-side. Improve the existing atlas/material/light treatment and mesh size/layout rather than replacing the authoritative dice pipeline or adding physics.

**Tech stack:** React 19, TypeScript, Fastify 5, `node:sqlite`, Socket.IO, Three.js, Vitest/Testing Library, Playwright; scripts in `package.json`.

## Current context / assumptions

- Worktree: `C:/Users/user/Documents/DNDice`, branch `superpowers/table-companion`. **79 baseline files are already staged as additions** relative to commit `89b6303`; do not accidentally include them in a feature commit or reset them. Before Stage 2, ask the owner whether to commit that baseline first or to work in a clearly flagged uncommitted working copy. Do not use `git add .`, `git commit -a`, or an indiscriminate worktree/branch switch. If approved to commit the baseline, only then create `superpowers/themes-deletion-dice` and do frequent scoped commits. If not, implement in the flagged working copy, defer commits, and report that exception rather than risking their staged work. Nothing ships without Stage 4 approval.
- Current themes: `parchment` and `obsidian` in `src/shared/contracts.ts`, `src/client/components/ThemePicker.tsx`, `src/client/styles/themes.css`, and `src/client/dice/scene.ts`. Obsidian already changes some shapes. Add **Verdant** (soft/rounded green), **Arcane** (faceted violet), and **Frost** (cut-corner icy blue). Theme changes must affect controls, cards, decorative seals, and tray shape, not just hue; personal choice persists in localStorage, with unknown/old values falling back to Parchment. No DB migration for themes.
- “Remove rooms” means **irreversible deletion by GM**, including archived rooms, membership, private/shared notes, initiative, invite token, and roll receipts, from every member's room list. A player cannot delete a room. Archive remains available and read-only. Other members get a minimal live deletion event, not another member's private data. Do not delete any character library records when deleting a room.
- “Characters and so on” means surface **character deletion** clearly from both the library and existing sheet, and retain the already implemented deletion of named actions/presets and initiative entries. Character deletion removes its presets and detaches its selection from rooms, but historical roll receipts remain immutable. No guest/account deletion, player kick, unarchive, restore/undo, or granular receipt removal in this scope. The existing character DELETE API and sheet button already exist; don't duplicate server behavior needlessly.
- Dice are already actual, receipt-driven d4/d6/d8/d10/d12/d20 meshes; d100 is a pair, custom sides a labeled token, and animation is cosmetic. “More realistic” means finish/lighting/shadow/face-detail improvements, **not** physics, random result generation, altered polyhedron topology, or misleading fake values. “Little bigger” means ~12% larger mesh plus a 280px desktop/260px mobile tray, with room for 20 visual meshes.
- The following exact commands are **instructions for the future implementer**, not actions taken during planning. `npm test -- --run <file> -t '<test name>'` should fail for the intended missing behavior before implementation and pass afterwards; do not treat an unrelated setup error as a valid RED.

## Isolation and commit protocol for every code task

1. Obtain explicit approval for this plan and resolve the staged-baseline decision above. If baseline is approved and committed, run `git switch -c superpowers/themes-deletion-dice`; expected: prints `Switched to a new branch ...`. Otherwise announce flagged working-copy mode and **skip commits until permission to separate the baseline**.
2. For each task below: insert the named failing assertion/test first; run the exact targeted command (expected **FAIL at the new assertion**, not import/setup failure); apply only the stated implementation; rerun the same command (expected **PASS**). After a passing slice, if isolation is safe, `git add -- <exact task files>` then `git commit -m '<task message>'`; expected: one new commit containing only the scoped files. Check `git diff --cached --name-only` before committing, and stop if unrelated baseline files appear. Never commit during this planning turn.
3. Each numbered slice is about 2–5 minutes of focused editing; browser runs may take longer. Keep imported types/paths in the repo's existing `.js` style. Code blocks below give complete additions/replacements at the named insertion point; preserve neighboring unchanged code.

## Step-by-step tasks

### 1. Typed theme catalog and safe personal preference

**Files:** `src/shared/contracts.ts`, create `src/client/theme.ts`, `src/client/components/ThemePicker.tsx`, create `tests/client/themes.test.tsx`.

**RED:** In `tests/client/themes.test.tsx` write:

```tsx
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemePicker, usePersonalPreferences } from '../../src/client/components/ThemePicker.js';

function Probe() {
  const prefs = usePersonalPreferences();
  return <><ThemePicker theme={prefs.theme} onTheme={prefs.setTheme} enabled={prefs.enabled} onAnimation={prefs.setEnabled} reducedMotion={prefs.reducedMotion} /><output>{prefs.theme}</output></>;
}
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });
it('shows five themes, changes personal shape token, persists and rejects unknown themes', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  render(<Probe />);
  expect(screen.getAllByRole('option').map(option => option.getAttribute('value')))
    .toEqual(['parchment', 'obsidian', 'verdant', 'arcane', 'frost']);
  fireEvent.change(screen.getByTestId('theme-select'), { target: { value: 'frost' } });
  expect(document.documentElement.dataset.theme).toBe('frost');
  expect(localStorage.getItem('dndice.theme')).toBe('frost');
  cleanup(); localStorage.setItem('dndice.theme', 'unknown'); render(<Probe />);
  expect(screen.getByTestId('theme-select')).toHaveValue('parchment');
});
```

Run `npm test -- --run tests/client/themes.test.tsx`; expected: FAIL at the five-option assertion (the existing two-option picker still imports normally). **GREEN:** Replace the theme union in `src/shared/contracts.ts` with:

```ts
export const THEME_NAMES = ['parchment', 'obsidian', 'verdant', 'arcane', 'frost'] as const;
export type ThemeName = typeof THEME_NAMES[number];
```

Create `src/client/theme.ts`:

```ts
import { THEME_NAMES, type ThemeName } from '../shared/contracts.js';
export const THEME_OPTIONS: readonly { value: ThemeName; label: string }[] = [
  { value: 'parchment', label: 'Parchment' },
  { value: 'obsidian', label: 'Obsidian' },
  { value: 'verdant', label: 'Verdant' },
  { value: 'arcane', label: 'Arcane' },
  { value: 'frost', label: 'Frost' },
];
export function readTheme(): ThemeName {
  try {
    const value = localStorage.getItem('dndice.theme');
    if (THEME_NAMES.includes(value as ThemeName)) return value as ThemeName;
  } catch { /* Storage is optional. */ }
  return 'parchment';
}
```

In `ThemePicker.tsx` import `{ THEME_OPTIONS, readTheme } from '../theme.js'`, use `useState<ThemeName>(readTheme)` in place of the old initializer, and replace the two hardcoded `<option>` elements with:

```tsx
{THEME_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
```

Run `npm test -- --run tests/client/themes.test.tsx` (expected PASS), `npm run typecheck` (expected exit 0). **Commit if safe:** `git add -- src/shared/contracts.ts src/client/theme.ts src/client/components/ThemePicker.tsx tests/client/themes.test.tsx && git commit -m "feat: catalog five personal themes"`.

### 2. CSS palettes and structural shape changes

**Files:** `src/client/styles/themes.css`, `src/client/styles/base.css`, `tests/e2e/themes.spec.ts`.

**RED:** Add this Playwright test to `tests/e2e/themes.spec.ts` (use its existing `setup` helper). It checks shape, actual palette, persistence, and mobile overflow for **every** theme:

```ts
test('all five personal themes change shapes and colors on desktop and mobile', async ({ page }) => {
  await setup(page);
  const shapes = new Set<string>(), colors = new Set<string>();
  for (const theme of ['parchment', 'obsidian', 'verdant', 'arcane', 'frost']) {
    await page.getByTestId('theme-select').selectOption(theme);
    const result = await page.getByTestId('roll-submit').evaluate(el => ({
      radius: getComputedStyle(el).borderRadius,
      color: getComputedStyle(el).backgroundColor,
    }));
    shapes.add(result.radius); colors.add(result.color);
    expect(await page.locator('.brand-seal').evaluate(el => getComputedStyle(el).borderRadius)).toBeTruthy();
    await page.screenshot({ path: test.info().outputPath(`${theme}-desktop.png`), fullPage: true });
  }
  expect(shapes.size).toBe(5); expect(colors.size).toBe(5);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const theme of ['parchment', 'obsidian', 'verdant', 'arcane', 'frost']) {
    await page.getByTestId('theme-select').selectOption(theme);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`${theme}-mobile.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 320, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload(); await expect(page.getByTestId('theme-select')).toHaveValue('frost');
});
```

Run `npm run test:e2e -- tests/e2e/themes.spec.ts -g 'all five personal themes'`; expected FAIL on theme structural/palette assertion (Task 1 must already be green). **GREEN:** Append these complete blocks to `themes.css`, preserving the two existing themes:

```css
:root[data-theme="verdant"] {
  color-scheme: light; --ground: #e2eadd; --paper: #fafcf4; --panel: #f0f6e9;
  --inset: #dfebd4; --ink: #203328; --muted: #455b49; --line: #748e70;
  --line-soft: #bdd0b7; --accent: #245739; --accent-hover: #1b452d;
  --accent-ink: #ffffff; --accent-wash: #d8ebd7; --danger: #902e36;
  --success: #245739; --focus: #235c46; --panel-radius: 22px 22px 32px 32px;
  --control-radius: 18px; --stamp-radius: 18px;
  --panel-shadow: 0 7px 24px #213e2825; --button-shadow: 0 2px 0 #739474;
  --frame-width: 1px; --stamp-style: solid; --heading-tracking: -.03em;
}
:root[data-theme="arcane"] {
  color-scheme: dark; --ground: #191425; --paper: #251d37; --panel: #2c2241;
  --inset: #201931; --ink: #f5eefc; --muted: #c9badb; --line: #9072bd;
  --line-soft: #58496f; --accent: #deb4ff; --accent-hover: #f0d6ff;
  --accent-ink: #22132c; --accent-wash: #48335e; --danger: #ffacb8;
  --success: #abdec3; --focus: #e5c4ff; --panel-radius: 4px 20px 4px 20px;
  --control-radius: 4px 14px 4px 14px; --stamp-radius: 4px 12px 4px 12px;
  --panel-shadow: 5px 5px 0 #100a1b; --button-shadow: 2px 2px 0 #100a1b;
  --frame-width: 2px; --stamp-style: solid; --heading-tracking: -.015em;
}
:root[data-theme="frost"] {
  color-scheme: light; --ground: #dceaf0; --paper: #f8fcfd; --panel: #edf6fa;
  --inset: #d9edf5; --ink: #173040; --muted: #405e70; --line: #7399ab;
  --line-soft: #b6d0da; --accent: #145679; --accent-hover: #0e405c;
  --accent-ink: #ffffff; --accent-wash: #d4ecf5; --danger: #8e3242;
  --success: #256856; --focus: #145679; --panel-radius: 26px 5px 26px 5px;
  --control-radius: 14px 3px 14px 3px; --stamp-radius: 12px 3px 12px 3px;
  --panel-shadow: 0 5px 0 #b9d5dd, 0 12px 25px #25445a18;
  --button-shadow: 0 2px 0 #91b5c4; --frame-width: 1px;
  --stamp-style: solid; --heading-tracking: -.025em;
}
:root[data-theme="verdant"] .brand-seal,
:root[data-theme="verdant"] .initial-monogram,
:root[data-theme="verdant"] .journal-mark,
:root[data-theme="verdant"] .die-face { border-radius: 50%; transform: none; border-style: solid; }
:root[data-theme="arcane"] .brand-seal,
:root[data-theme="arcane"] .initial-monogram,
:root[data-theme="arcane"] .journal-mark,
:root[data-theme="arcane"] .die-face { border-radius: 3px 18px 3px 18px; transform: none; border-style: solid; }
:root[data-theme="frost"] .brand-seal,
:root[data-theme="frost"] .initial-monogram,
:root[data-theme="frost"] .journal-mark,
:root[data-theme="frost"] .die-face { border-radius: 18px 3px 18px 3px; transform: none; border-style: solid; }
:root[data-theme="verdant"] .quick-roll,
:root[data-theme="arcane"] .quick-roll,
:root[data-theme="frost"] .quick-roll,
:root[data-theme="verdant"] .roll-card,
:root[data-theme="arcane"] .roll-card,
:root[data-theme="frost"] .roll-card { border-radius: var(--panel-radius); }
```

In `base.css`, change `.theme-label select { width: 138px; ... }` to `width: 150px` and the mobile override `width: 117px` to `width: 128px`; keep `flex-wrap` and verify 320px as well as 390px. Run the targeted Playwright command (expected PASS and screenshots). Inspect actual screenshot artifacts at desktop and mobile: contrast of buttons/disabled text, non-clipped seals/cards and readable labels. If 320px overflows, adjust only theme picker wrapping, not document min-width. **Commit if safe:** `git add -- src/client/styles/themes.css src/client/styles/base.css tests/e2e/themes.spec.ts && git commit -m "feat: style three distinct structural themes"`.

### 3. Match the Three.js tray palette and floor shape to all themes

**Files:** `src/client/dice/scene.ts`, `tests/client/dice-animation.test.tsx`.

**RED:** Add to `tests/client/dice-animation.test.tsx` inside its existing `describe` block (the existing `tray`, `gpu`, `frame`, `makeReceipt` helpers already exist):

```tsx
it('themes change floor geometry without replacing the renderer', async () => {
  const view = render(<DiceTray receipt={makeReceipt()} theme="parchment" enabled />);
  await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
  for (const [theme, segments] of [['verdant', 48], ['arcane', 6], ['frost', 8]] as const) {
    view.rerender(<DiceTray receipt={makeReceipt()} theme={theme} enabled />);
    expect(tray()).toHaveAttribute('data-phase', 'settled');
    const scene = gpu.render.mock.calls.at(-1)?.[0] as Scene;
    const floor = scene.children.find(child => child.type === 'Mesh' && !child.userData.isDie) as import('three').Mesh;
    expect(floor.geometry.type).toBe('CylinderGeometry');
    expect((floor.geometry as import('three').CylinderGeometry).parameters.radialSegments).toBe(segments);
    expect(gpu.creates).toBe(1);
  }
});
```

Mocked GPU only proves scene behavior, not real appearance. Run `npm test -- --run tests/client/dice-animation.test.tsx -t 'themes change floor'`; expected FAIL for unsupported palette or floor shape.

**GREEN:** In `src/client/dice/scene.ts`, extend the existing `PALETTES` object (preserve existing entries) with:

```ts
verdant: { die: '#f2f5dc', ink: '#253c25', tray: 0x61795b, background: 0xd4e2ca, edge: '#94a88d' },
arcane: { die: '#503866', ink: '#fff3d9', tray: 0x32213f, background: 0x1d142d, edge: '#9e7bb5' },
frost: { die: '#e9f8fc', ink: '#19455d', tray: 0x76a7bd, background: 0xcce4ed, edge: '#a3c8d4' },
```

Add `edge: '#c7ae82'` to Parchment and `edge: '#a68757'` to Obsidian. In `makeFloor()`, replace the geometry selection with:

```ts
const segments = theme === 'arcane' ? 6 : theme === 'frost' ? 8 : 48;
const geometry = theme === 'obsidian'
  ? new BoxGeometry(1, 0.22, 1)
  : new CylinderGeometry(0.65, 0.67, 0.22, segments);
```

The existing `setTheme` disposes old resources and settles the accepted receipt: preserve that behavior. Run the same targeted test (expected PASS), `npm run typecheck` (expected 0). **Commit if safe:** `git add -- src/client/dice/scene.ts tests/client/dice-animation.test.tsx && git commit -m "feat: theme dice tray colors and silhouettes"`.

### 4. Transactional permanent room deletion (no schema migration)

**Files:** `src/server/repository.ts`, `tests/server/rooms.test.ts`.

**RED:** Add this test to `tests/server/rooms.test.ts`; import `Repository`, `sheet` and `randomUUID` as needed. The existing `guest`/`testApp` fixtures are already imported.

```ts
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
  } finally { repo.close(); }
});
```

Run `npm test -- --run tests/server/rooms.test.ts -t 'permanently deletes'`; expected FAIL because `repo.deleteRoom` is missing. **GREEN:** Add to `Repository`, beside `archiveRoom`:

```ts
deleteRoom(roomId: string, sessionId: string): void {
  this.transaction(() => {
    // `mutable=false` deliberately permits deleting an archived room.
    this.requireMember(roomId, sessionId, false, true);
    this.db.prepare('DELETE FROM rolls WHERE room_id=?').run(roomId);
    this.db.prepare('DELETE FROM memberships WHERE room_id=?').run(roomId);
    this.db.prepare('DELETE FROM rooms WHERE id=?').run(roomId);
  });
}
```

At the **RED step before adding `deleteRoom`**, also add this rollback test in the same file (shown here after the implementation snippet for readability):

```ts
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
  } finally { repo.close(); }
});
```

Before the implementation, run `npm test -- --run tests/server/rooms.test.ts -t 'rolls back all room children'` (expected FAIL because `deleteRoom` does not exist). After the implementation, rerun both targeted tests (expected PASS). **Commit if safe:** `git add -- src/server/repository.ts tests/server/rooms.test.ts && git commit -m "feat: delete entire rooms atomically"`.

### 5. Authorized DELETE endpoint and post-commit deletion event

**Files:** `src/server/routes/rooms.ts`, `src/server/realtime.ts`, `src/server/app.ts`, `src/shared/contracts.ts`, `tests/server/rooms.test.ts`, `tests/server/realtime.test.ts`.

**RED:** Append these tests to the existing files. `tests/server/rooms.test.ts` already imports `guest`, `testApp` and holds `apps`/`afterEach`:

```ts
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
```

`tests/server/realtime.test.ts` already imports `RoomEvent` and has `setup`, `connect`, `subscribe`:

```ts
it('delete event reaches subscribed members only after committed deletion', async () => {
  const { app, gm, player, stranger, id, address } = await setup();
  const gs = await connect(address, gm.cookie), ps = await connect(address, player.cookie);
  const ge: RoomEvent[] = [], pe: RoomEvent[] = [];
  gs.on('room:event', event => ge.push(event)); ps.on('room:event', event => pe.push(event));
  await subscribe(gs, id); await subscribe(ps, id);
  expect((await app.inject({ method: 'DELETE', url: `/api/rooms/${id}`, headers: { cookie: stranger.cookie } })).statusCode).toBe(403);
  expect(ge.some(event => event.kind === 'room-deleted')).toBe(false);
  expect((await app.inject({ method: 'DELETE', url: `/api/rooms/${id}`, headers: { cookie: gm.cookie } })).statusCode).toBe(204);
  await expect.poll(() => ge.filter(event => event.kind === 'room-deleted').length).toBe(1);
  await expect.poll(() => pe.filter(event => event.kind === 'room-deleted').length).toBe(1);
  expect(ge.find(event => event.kind === 'room-deleted')).toEqual({ kind: 'room-deleted', roomId: id });
  expect(JSON.stringify(pe.filter(event => event.kind === 'room-deleted'))).not.toContain('privateNote');
  expect((await subscribe(ps, id)).error?.code).toBe('NOT_FOUND');
});
```

Run `npm test -- --run tests/server/rooms.test.ts tests/server/realtime.test.ts -t 'delete'`; expected FAIL (404 for new endpoint/event).

**GREEN:** In `contracts.ts`, add to `RoomEvent` union:

```ts
| { kind: 'room-deleted'; roomId: string };
```

In `realtime.ts` add beside `roomChanged`, and include `roomDeleted` in the return object:

```ts
function roomDeleted(roomId: string): void {
  if (closing) return;
  io.to(publicGroup(roomId)).emit('room:event', { kind: 'room-deleted', roomId } satisfies RoomEvent);
  io.in(publicGroup(roomId)).socketsLeave(publicGroup(roomId));
}
```

This intentionally bypasses `recipients()`/`repo.snapshot` after the row is deleted. In `app.ts` pass `realtime.roomDeleted` as a fifth argument to `roomRoutes`. In `routes/rooms.ts` add `deleted: (roomId: string) => void` as the fifth function parameter and add:

```ts
app.delete<{ Params: { id: string } }>('/api/rooms/:id', async (request, reply) => {
  const session = requireSession(repo, request);
  repo.deleteRoom(request.params.id, session.id);
  deleted(request.params.id); // Only after the transaction committed.
  return reply.code(204).send();
});
```

Run targeted tests (expected PASS), `npm run typecheck` (expected 0). If a staged test expects error code 403 for nonmembers but repository returns 403, assert 403; don't weaken GM authorization. **Commit if safe:** `git add -- src/shared/contracts.ts src/server/routes/rooms.ts src/server/realtime.ts src/server/app.ts tests/server/rooms.test.ts tests/server/realtime.test.ts && git commit -m "feat: authorize and broadcast permanent room removal"`.

### 6. Deletion tombstone beats stale snapshots

**Files:** `src/client/state/room.ts`, `src/client/hooks/useRoom.ts`, `tests/client/room-state.test.ts`.

**RED:** Append to `tests/client/room-state.test.ts`:

```ts
it('never resurrects a deleted room from delayed HTTP, reconnect or receipt events', () => {
  let state = roomReducer(initialRoomState, { type: 'snapshot', snapshot: snapshot([receipt('old', 1)]) });
  state = roomReducer(state, { type: 'event', event: { kind: 'room-deleted', roomId: 'room' } });
  expect(state.deleted).toBe(true); expect(state.snapshot).toBeNull();
  state = roomReducer(state, { type: 'snapshot', snapshot: snapshot() });
  state = roomReducer(state, { type: 'sync-start' });
  state = roomReducer(state, { type: 'receipt', receipt: receipt('late', 2) });
  expect(state.deleted).toBe(true); expect(state.snapshot).toBeNull();
});
```

Run `npm test -- --run tests/client/room-state.test.ts -t 'never resurrects'`; expected FAIL. **GREEN:** Add `deleted: boolean` to `RoomState` and `deleted: false` to `initialRoomState`; at the **start** of `roomReducer` before its switch add:

```ts
if (state.deleted) return state;
if (action.type === 'event' && action.event.kind === 'room-deleted') {
  return { ...state, deleted: true, snapshot: null, buffered: [], animationReceipt: null, synchronizing: false };
}
```

Add `case 'room-deleted': return state;` to the switch in `applyEvent` for exhaustive union typing. In `useRoom.ts`, in the `socket.on('room:event', ...)` body, for matching `roomId` dispatch the event as today, then if `event.kind === 'room-deleted'` call `socket.disconnect(); setConnected(false); setError('This room was permanently removed.')`. Avoid reconnecting after a deletion. Run target (expected PASS) and `npm run typecheck` (expected 0). **Commit if safe:** `git add -- src/client/state/room.ts src/client/hooks/useRoom.ts tests/client/room-state.test.ts && git commit -m "fix: keep deleted rooms out of stale client state"`.

### 7. GM delete control, including archived rooms, and removed-room view

**Files:** `src/client/pages/RoomPage.tsx`, `tests/e2e/permissions.spec.ts`.

**RED:** Add to `tests/e2e/permissions.spec.ts`, using its existing `BASE` and `browserRoom` imports:

```ts
test('GM can delete archived room and live player loses controls', async ({ browser }) => {
  const gm = await browser.newContext({ baseURL: BASE });
  const player = await browser.newContext({ baseURL: BASE });
  try {
    await gm.request.post('/api/session', { data: { displayName: 'GM' } });
    await player.request.post('/api/session', { data: { displayName: 'Player' } });
    const { snapshot, inviteUrl } = await browserRoom(gm.request, 'Delete room test');
    const id = snapshot.room.id;
    await player.request.post('/api/rooms/join', { data: { token: new URLSearchParams(new URL(inviteUrl).hash.slice(1)).get('invite') } });
    const a = await gm.newPage(), b = await player.newPage();
    await Promise.all([a.goto(`/rooms/${id}`), b.goto(`/rooms/${id}`)]);
    await a.getByText('Room & invitation controls').click();
    await expect(b.getByTestId('delete-room')).toHaveCount(0);
    a.once('dialog', dialog => dialog.accept());
    await a.getByRole('button', { name: 'Archive room' }).click();
    await expect(a.getByText(/This room is archived/)).toBeVisible();
    a.once('dialog', dialog => dialog.accept());
    await a.getByTestId('delete-room').click();
    await expect(a.getByText('This room was permanently removed.')).toBeVisible();
    await expect(b.getByText('This room was permanently removed.')).toBeVisible();
    await expect(b.getByTestId('roll-submit')).toHaveCount(0);
    expect((await gm.request.get(`/api/rooms/${id}`)).status()).toBe(404);
    expect((await player.request.get(`/api/rooms/${id}`)).status()).toBe(404);
  } finally { await gm.close(); await player.close(); }
});
```

Run `npm run test:e2e -- tests/e2e/permissions.spec.ts -g 'delete archived room'`; expected FAIL because no room delete control exists.

**GREEN:** In `RoomPage.tsx`, before `if (!snapshot)` add:

```tsx
if (room.deleted) return <main className="page-width room-loading" role="status">
  <h1>This room was permanently removed.</h1>
  <p>Its invitation, rolls, initiative and notes are no longer available.</p>
  <button type="button" onClick={() => onNavigate('/')}>Return to journal</button>
</main>;
```

In the GM-only `<details className="room-admin">`, append a button to its existing `.button-row`, **outside** the `disabled` guard tied to archived status:

```tsx
<button type="button" className="danger" data-testid="delete-room"
  disabled={!room.connected || busy}
  onClick={() => {
    if (!window.dispatchEvent(new Event('table:navigate', { cancelable: true }))) return;
    if (!window.confirm(`Permanently delete ${snapshot.room.title}? All members lose access. Rolls, notes and initiative are erased. This cannot be undone.`)) return;
    void mutateDelete();
  }}>Delete room</button>
```

Add `mutateDelete` inside `RoomPage`, separate from `mutate` because `mutate` forbids archived rooms:

```ts
async function mutateDelete() {
  if (!room.connected || lock.current || !snapshot || snapshot.room.gmId !== session.id) return;
  lock.current = true; setBusy(true); setError('');
  try {
    await api<void>(`/api/rooms/${encodeURIComponent(roomId)}`, { method: 'DELETE' });
    room.dispatch({ type: 'event', event: { kind: 'room-deleted', roomId } });
  } catch (failure) { setError(errorMessage(failure)); }
  finally { lock.current = false; setBusy(false); }
}
```

`RoomPage` already computes `const snapshot = room.snapshot` before the `if (!snapshot)` branch. Keep the deleted branch after that declaration. Consider unsaved note drafts: show the pre-delete navigation warning **before** destructive confirmation; do not silently discard drafts. Run target (expected PASS), typecheck (0). **Commit if safe:** `git add -- src/client/pages/RoomPage.tsx tests/e2e/permissions.spec.ts && git commit -m "feat: let GMs permanently remove rooms"`.

### 8. Visible GM-only delete from lobby and refresh list

**Files:** `src/client/pages/LobbyPage.tsx`, `src/client/styles/base.css`, `tests/e2e/session.spec.ts`.

**RED:** Append to `tests/e2e/session.spec.ts`, using its existing `guest`, `room`, `join` helpers:

```ts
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
```

Run `npm run test:e2e -- tests/e2e/session.spec.ts -g 'delete room from journal'`; expected FAIL (no button). The archived-room variant is already exercised by Task 7; do not redundantly create another room just for it.

**GREEN:** In `LobbyPage.tsx`, inside `rooms.map`, retain the existing `.journal-entry` navigation button and append a sibling button **only** when `room.gmId === session?.id`:

```tsx
{room.gmId === session?.id && <button type="button" className="quiet danger journal-delete"
  aria-label={`Delete room ${room.title}`} disabled={Boolean(pending)}
  onClick={() => {
    if (!window.confirm(`Permanently delete ${room.title}? Everyone loses access to its rolls and notes. This cannot be undone.`)) return;
    void perform(`room-${room.id}`, async () => {
      await api<void>(`/api/rooms/${encodeURIComponent(room.id)}`, { method: 'DELETE' });
      setRooms(previous => previous.filter(item => item.id !== room.id));
      setFeedback('Room permanently deleted.');
    });
  }}>Delete</button>}
```

Keep the button **outside** the navigation button (no nested buttons). In `base.css` add:

```css
.journal-list li { display: flex; align-items: center; gap: 8px; }
.journal-list .journal-entry { flex: 1; }
.journal-delete { flex: 0 0 auto; min-width: 44px; }
```

Keep the existing mobile width/44px hit targets. Run target (expected PASS). **Commit if safe:** `git add -- src/client/pages/LobbyPage.tsx src/client/styles/base.css tests/e2e/session.spec.ts && git commit -m "feat: expose room deletion in the journal"`.

### 9. Visible character deletion and existing removal paths

**Files:** `src/client/pages/LobbyPage.tsx`, `src/client/pages/CharacterPage.tsx` (only if necessary), `tests/e2e/session.spec.ts`, `tests/server/characters.test.ts` (only if a regression is found).

**RED:** Append to `tests/e2e/session.spec.ts` (its existing `guest`, `room`, `randomUUID` are in scope):

```ts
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
```

Run `npm run test:e2e -- tests/e2e/session.spec.ts -g 'delete character from journal'`; expected FAIL at missing lobby button. After GREEN also run existing `tests/server/characters.test.ts` for preset deletion and sheet tests; if needed, add a separate browser test for the sheet's preexisting Delete button, but do not duplicate the server route.

**GREEN:** In `LobbyPage.tsx` append a sibling button (not nested) beside each character `.journal-entry`:

```tsx
<button type="button" className="quiet danger journal-delete"
  aria-label={`Delete character ${character.name}`} disabled={Boolean(pending)}
  onClick={() => {
    if (!window.confirm(`Delete ${character.name} and all saved actions? The character will leave every room. Past rolls remain. This cannot be undone.`)) return;
    void perform(`character-${character.id}`, async () => {
      await api<void>(`/api/characters/${encodeURIComponent(character.id)}`, { method: 'DELETE' });
      setCharacters(previous => previous.filter(item => item.id !== character.id));
      setFeedback('Character deleted. Past rolls remain.');
    });
  }}>Delete</button>
```

The existing sheet handler in `CharacterPage.tsx` already calls the same DELETE route. Do **not** change `src/server/routes/characters.ts`, preset endpoints or initiative APIs unless the test reveals a specific bug. If the sheet confirmation misstates persistence, change only its prompt to `Delete ${saved.name} and its actions? It leaves all rooms; past rolls remain. This cannot be undone.` Run target (expected PASS), `npm test -- --run tests/server/characters.test.ts` (expected PASS). **Commit if safe:** `git add -- src/client/pages/LobbyPage.tsx tests/e2e/session.spec.ts` (also `src/client/pages/CharacterPage.tsx` only if changed) then `git commit -m "feat: expose safe character removal in journal"`.

### 10. Richer face finish without changing value mapping

**Files:** `src/client/dice/scene.ts`, `tests/client/dice-animation.test.tsx`, `tests/unit/dice-visuals.test.ts` (regression only).

**RED:** In `tests/client/dice-animation.test.tsx`, add `const rim = vi.fn();` beside the existing top-level `canvasLabels` variable; change the existing `getContext('2d')` mock's `strokeRect: vi.fn()` to `strokeRect: rim`, and add `rim.mockClear()` in the existing `beforeEach`. This observes the plain-object mock canvas. Then add inside the existing `describe`:

```tsx
it('physical dice finish has a rim, sheen and distinct discarded material', async () => {
  const dice = [
    { sides: 20, value: 17, kept: true, sign: 1 as const, termIndex: 0 },
    { sides: 20, value: 2, kept: false, sign: 1 as const, termIndex: 0 },
  ];
  const view = render(<DiceTray receipt={makeReceipt('finish', dice)} theme="parchment" enabled />);
  await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
  expect((renderedDice()[0].material as import('three').MeshPhysicalMaterial).clearcoat).toBeGreaterThan(0);
  expect(renderedDice()[1].material).not.toBe(renderedDice()[0].material);
  expect(rim).toHaveBeenCalled();
  for (const theme of ['obsidian', 'verdant', 'arcane', 'frost'] as const) {
    view.rerender(<DiceTray receipt={makeReceipt('finish', dice)} theme={theme} enabled />);
    expect(tray()).toHaveAttribute('data-phase', 'settled');
  }
  expect(rim.mock.calls.length).toBeGreaterThan(20);
});
```

Add `shadowMap = { enabled: false }` to mocked `WebGLRenderer` when production code starts using shadows. Run `npm test -- --run tests/client/dice-animation.test.tsx -t 'physical dice finish'`; expected FAIL at `clearcoat`/rim on current code, not at mock setup.

**GREEN:** In `scene.ts`, import `MeshPhysicalMaterial` instead of `MeshStandardMaterial`; change `Resource.kept`, `Resource.discarded`, floor material cast/disposal consistently to `MeshPhysicalMaterial`. In `createFaceTexture`, **after** the background `fillRect` and **before** text, add:

```ts
context.strokeStyle = PALETTES[theme].edge;
context.lineWidth = 4;
context.strokeRect(5, 5, CELL - 10, CELL - 10);
```

Set kept and discarded materials inside `resourceFor` to:

```ts
kept: new MeshPhysicalMaterial({ map: atlas, roughness: 0.3, metalness: 0.08, clearcoat: 0.55, clearcoatRoughness: 0.19 }),
discarded: new MeshPhysicalMaterial({ map: atlas, color: 0x777777, roughness: 0.7, clearcoat: 0.12 }),
```

In scene setup set `renderer.shadowMap.enabled = true`; set floor `receiveShadow = true`, each die mesh `castShadow = true`, and directional light `castShadow = true; light.shadow.mapSize.set(512, 512)`. Keep light/texture color space explicit, do not clone model geometries just to add fake bevels: that would risk face orientation/UV mapping. If actual WebGL scene looks washed out, reduce the current Hemisphere/Directional intensities in small tested increments; do not claim realism from mocked GPU alone. Run targeted test (expected PASS), `npm test -- --run tests/unit/dice-visuals.test.ts` (expected PASS). **Commit if safe:** `git add -- src/client/dice/scene.ts tests/client/dice-animation.test.tsx tests/unit/dice-visuals.test.ts && git commit -m "feat: add detailed faces and physical dice finish"` (omit unchanged test path).

### 11. Modestly enlarge dice and tray without clipping or overlap

**Files:** `src/client/dice/scene.ts`, `src/client/components/DiceTray.tsx`, `src/client/styles/base.css`, `tests/client/dice-animation.test.tsx`, `tests/e2e/dice-animation.spec.ts`.

**RED:** Add inside the existing `describe` in `tests/client/dice-animation.test.tsx`:

```tsx
it('larger dice keep twenty meshes apart and percentile pairs atomic', async () => {
  const dice = Array.from({ length: 20 }, () => ({ sides: 6, value: 3, kept: true, sign: 1 as const, termIndex: 0 }));
  const view = render(<DiceTray receipt={makeReceipt('many', dice)} theme="parchment" enabled />);
  await waitFor(() => expect(gpu.creates).toBe(1)); frame(1600);
  const meshes = renderedDice();
  expect(meshes).toHaveLength(20);
  expect(meshes[0].scale.x).toBeCloseTo(1.12);
  for (let a = 0; a < meshes.length; a++) for (let b = a + 1; b < meshes.length; b++) {
    const dx = meshes[a].position.x - meshes[b].position.x;
    const dz = meshes[a].position.z - meshes[b].position.z;
    expect(Math.hypot(dx, dz)).toBeGreaterThan(2);
  }
  view.rerender(<DiceTray receipt={makeReceipt('percentile', [
    { sides: 100, value: 100, kept: true, sign: 1, termIndex: 0 },
  ])} theme="parchment" enabled />);
  frame(3200);
  expect(renderedDice()).toHaveLength(2);
});
```

In `tests/e2e/dice-animation.spec.ts` add:

```ts
test('larger tray fits desktop and mobile without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page);
  await page.getByTestId('roll-expression').fill('d20');
  await page.getByTestId('roll-submit').click();
  await expect(page.locator('.dice-tray-canvas')).toBeVisible();
  expect(await page.locator('.dice-tray-canvas').evaluate(el => el.getBoundingClientRect().height)).toBe(280);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator('.dice-tray-canvas').evaluate(el => el.getBoundingClientRect().height)).toBe(260);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
```

Run `npm test -- --run tests/client/dice-animation.test.tsx -t 'larger dice'`; expected FAIL at scale; `npm run test:e2e -- tests/e2e/dice-animation.spec.ts -g 'larger tray'`; expected FAIL at missing canvas class/height.

**GREEN:** In `scene.ts` near `CELL`, define:

```ts
const DIE_SCALE = 1.12;
const DIE_PITCH = 2.8;
```

Change both grid center calculations in `updateLayout()` from multiplication by `2.5` to `DIE_PITCH`; likewise use `columns * DIE_PITCH + 2` and `rows * DIE_PITCH + 2` for floor bounds. In `display()`, after constructing `mesh`, call `mesh.scale.setScalar(DIE_SCALE);`; in the lowest-point loop use:

```ts
lowest = Math.min(lowest, new Vector3().fromBufferAttribute(position, i)
  .multiplyScalar(DIE_SCALE).applyQuaternion(target).y);
```

Keep existing camera aspect calculation and max-20 cap so dense rolls fit; verify actual screenshots. In `DiceTray.tsx` replace inline `height: 240` on `<div ref={host}>` with `className="dice-tray-canvas"`, and remove only that inline `height` property (keep `width` and conditional display). In `base.css` add:

```css
.dice-tray-canvas { height: 280px; }
@media (max-width: 760px) { .dice-tray-canvas { height: 260px; } }
```

Change the empty-tray rule `.room-dice-tray [data-receipt-id=""] > div[aria-hidden="true"]` from `height: 240px !important` to no height declaration: it already uses `.dice-tray-canvas`. Run both targeted commands (expected PASS), and inspect 1 die, 20 dice, d100 and mobile tumble/settled screenshots for clipping or unreadable numbers. **Commit if safe:** `git add -- src/client/dice/scene.ts src/client/components/DiceTray.tsx src/client/styles/base.css tests/client/dice-animation.test.tsx tests/e2e/dice-animation.spec.ts && git commit -m "feat: enlarge dice and responsive tray"`.

### 12. Documentation, full acceptance, and double review

**Files:** `README.md`, any test files above needed for newly discovered regressions. **RED/documentation check:** `README.md` currently promises only Parchment/Obsidian and describes archive but not irreversible deletion. Update its session workflow with the three new themes and a concise “Archive keeps data/read access; GM Delete permanently removes the room and all room records. Character Delete removes its sheet/actions, not prior receipts.” No new dependency or schema migration.

Run these exact commands (each expected exit 0, no failing tests):

```bash
npm test -- --run
npm run lint
npm run typecheck
npm run build
npm run test:e2e
```

Playwright configuration launches its own dev server with a scratch DB. If Chromium is absent, `npx playwright install chromium` is a prerequisite **during execution only**, then rerun; do not claim browser verification if the install/server fails. At real browser width 1280 and 390 (and a 320px overflow check), inspect Parchment, Obsidian, Verdant, Arcane, Frost before/after reload; accept only if buttons/cards/seals **and floor silhouette** visibly differ, dice numbering is legible, no mesh clipping/horizontal overflow, and reduced-motion/WebGL-fallback still show exact accepted receipts. Check fresh room, archived room, player vs GM, two-member live deletion, character selection after delete, and prior receipts after character delete. Do not count screenshots without looking at them.

**Review 1 — correctness:** Tick each of: five persisted themes and shape variants; dice scene matches all themes; GM-only atomic room removal including archives; invite/GET/list revoked; live members see removed state; character removal and existing actions/initiative removal; dice ~12% larger and still truthful; text receipts, reduced motion and fallback unchanged. **Review 2 — code quality:** Check transactional rollback, no deleted-room snapshot after commit, races between socket and HTTP, no private data in deletion event, keyboard/44px controls and 320px overflow, WebGL material/shadow disposal and GPU cost, error handling and legibility. Fix findings and rerun affected checks. Present the corrected version and checklist; nothing is shipped until user approves.

**Final scoped commit if safe:** `git add -- README.md && git commit -m "docs: explain themes and irreversible removal"`; if baseline remains staged, report uncommitted changes instead of making a misleading feature commit.

## Risks, tradeoffs, and open questions

- **Baseline staging is the gating question before code/commits:** 79 staged additions are not in HEAD. Creating a branch does not isolate these automatically. Obtain the owner's decision before implementing or committing; do not reset their index.
- **Deletion is irreversible:** GM permission and a specific confirmation are mandatory; no restore/soft delete. Explicitly back up the SQLite database before deleting valued rooms. The repository manually deletes children in one transaction rather than rebuilding schema/FKs; this is minimal for the current three relevant tables. Revisit if new room-owned tables are later added.
- **Socket/HTTP races:** Broadcast only a `{kind:'room-deleted',roomId}` event after DB commit, then tombstone the client state; do not attempt `repo.snapshot` for deleted rooms. A member viewing a stale direct URL gets 404 and a recovery link instead of a writable phantom room.
- **User's “and so on” is broad:** This plan covers rooms, characters, presets and initiative entries that already exist. It deliberately does not infer account deletion, member eviction, or deleting individual roll receipts; ask before expanding that scope.
- **Realism vs trust/performance:** Preserve existing exact face geometry/labels, no physics authority. Material/shadows add GPU cost; cap 20 meshes, one shared atlas per model, 512px shadow and one renderer. Inspect a real WebGL2 browser and fallbacks before claiming visual acceptance.
- **Theme contrast:** Proposed colors and radii are starting values, not measured WCAG claims; adjust if real screenshots show weak text/focus contrast, especially Arcane's dark controls and Frost's subtle borders.
