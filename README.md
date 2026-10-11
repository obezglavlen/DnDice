# DNDice — Table Companion

A browser companion for tabletop sessions: invite-link rooms, manual character sheets, linked roll presets, authoritative shared dice results, GM initiative, private/shared notes, and a themed Three.js dice tray.

## Requirements

- Node.js 26.7 or newer (the verified development runtime is 26.7.0).
- npm; a modern browser. Three.js animations require WebGL2; readable results remain available without it.

## Run locally

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173`. The API listens on port 3001; Vite proxies API and live updates through the browser origin. Create a guest identity, create a room, and share the generated invitation. For a genuinely separate player on one computer, use a private window or another browser profile; normal tabs share their guest cookie.

## Session workflow

1. Enter a display name and create a room or join an invitation.
2. Create a character, enter its modifiers, and attach it to the room.
3. Save named action presets or enter a formula such as `d20+3` or `2d6+1d4+2`.
4. Roll publicly or to the GM. A GM-only result is visible to its author and the GM, not other players.
5. GM manages initiative and the shared session note. Every member has their own private note.
6. Switch among Parchment, Obsidian, Verdant, Arcane and Frost; each theme changes shapes as well as colors. Dice motion can be disabled in personal settings.

Archive keeps the room and its history readable but stops new changes. A GM can instead permanently delete a room, including its invitations, rolls, initiative and notes. Deleting a character removes its sheet and saved actions and detaches it from rooms, but past roll receipts remain.

Characters use explicitly entered values/modifiers; there is no implicit 2014/2024 rules automation. A preset can reference a modifier so future rolls follow saved character changes. Attack and damage steps remain explicit actions. Accepted history is immutable.

## Dice and animation

Expressions are signed sums of dice terms and integers, including `d20`, `2d6+3`, and `d20-2`. Parentheses, multiplication, decimals, exploding dice, and scripting are unsupported. Expressions are limited to 200 characters and 100 dice; sides range from 2 to 1000. Advantage/disadvantage applies to one positive d20 plus constant modifiers.

The server generates and persists dice values. The Three.js tray animates those values; cosmetic motion never determines a roll. Standard dice have numbered meshes; percentile dice and custom side counts have explicit result labels. Large rolls retain every face in the text receipt while the tray limits simultaneous meshes. Reduced-motion, disabled animation, unavailable WebGL2, and renderer failures fall back to readable receipts. Replaying an animation does not create a new roll.

## Persistence and identity

The default SQLite file is `.data/dndice.sqlite`, excluded from Git. Stop the application before copying the database for a simple backup. Tests use separate in-memory/scratch databases.

There are no accounts in this release. A guest session is identified by an opaque HttpOnly cookie. Losing, clearing, or expiring it loses access to that identity's characters and room ownership. There is no cross-device or cookie-loss recovery workflow. Room invitations grant player membership, never GM authority. Rotating an invitation stops new joins using the old link but does not remove existing members. Archived rooms remain readable and reject new gameplay mutations.

## Configuration

See `.env.example`. Set environment variables before running the server; do not assume copying the example automatically loads it.

| Variable | Development default | Purpose |
| --- | --- | --- |
| `APP_ORIGIN` | `http://127.0.0.1:5173` | Trusted browser origin and invitation base URL |
| `PORT` | `3001` | API/production HTTP port |
| `HOST` | `127.0.0.1` | Bind address; loopback by default |
| `DATA_DIR` | `.data` | Persistent database directory |
| `NODE_ENV` | `development` | Production cookie/security policy when set to `production` |

For LAN access, explicitly bind appropriate interfaces, configure Vite and `APP_ORIGIN` to a reachable address, and consider firewall access. `127.0.0.1` invitations work only on the same computer. Do not expose development servers publicly.

## Build and run the production bundle

```bash
npm run typecheck
npm run lint
npm test -- --run
npm run build
npm start
```

`npm start` serves `dist/client` and API/live endpoints together. With no environment overrides, open `http://127.0.0.1:3001`; the built-client mode trusts that local origin and keeps development cookies suitable for local HTTP. Changing `PORT` also changes this loopback origin. For a reachable LAN address, set `APP_ORIGIN` explicitly. For public deployment, use `NODE_ENV=production`, an HTTPS `APP_ORIGIN`, and HTTPS termination; production requires HTTPS and uses Secure cookies. Hosting, certificates, multi-server operation, and public deployment are not configured by this project.

## Browser verification

```bash
npx playwright install chromium
npm run test:e2e
```

Playwright uses isolated guest contexts and a scratch database. Browser tests cover create/join, character-linked rolls, shared public results, GM/private permissions, reconnect/history, session tools, structural themes, mobile layout, reduced motion, and actual 3D rendering. A mocked GPU unit test is not proof of browser-rendered 3D animation. Verification results must come from actual execution, not this README.

## Structure

- `src/shared`: contracts, dice parsing/evaluation, validation, presets, initiative.
- `src/server`: SQLite storage, cookie sessions, authorized APIs and Socket.IO delivery.
- `src/client`: React screens, room state, structural themes, Three.js tray.
- `tests`: core, server, component and real-browser checks.
- `.hermes/plans`: the approved implementation scope.

Work is isolated on `superpowers/table-companion`; no remote, merge, or public deployment is implied.
