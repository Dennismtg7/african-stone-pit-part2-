# African Stone Pit — Chain Capture

African Stone Pit is a real-time African two-row Mancala-family board game built with React, Vite, Express, and Socket.IO. Shared deterministic game rules live in `packages/game`.

## Quick Start (One Command, Zero Config)

- **Requirements:** Node.js `>=20`
- Run `npm install`, then start both API (`:3001`) and Web (`:5173`) with:
  ```bash
  npm run dev
  ```
- Open `http://localhost:5173`. Guest/nickname sessions work immediately for local Pass & Play, vs AI, and real-time online rooms.
- **Note on Default In-Memory Store:** When Firebase credentials are not configured, the API uses an in-memory store for guest sessions, rooms, and leaderboard data. **All in-memory state resets when the server restarts.**
- **Production Reverse Proxy:** When `NODE_ENV=production`, Express enables `app.set('trust proxy', 1)` so per-IP rate limiting uses the forwarded client IP cleanly behind a single reverse proxy (e.g. Render, Fly, Nginx). Do not expose the server directly to untrusted clients with spoofed `X-Forwarded-For` headers in production without a proxy in front.
- **Multiplayer Timers:** `RECONNECT_GRACE_MS` (default `45000` ms) controls active-match reconnect grace before forfeit; `WAITING_RECONNECT_GRACE_MS` (default `180000` ms / 3 minutes, bounded by the waiting-room TTL) controls waiting-room host reconnect grace; `REMATCH_TTL_MS` (default `30000` ms) controls rematch request expiration.

## Optional Firebase & M-Pesa Setup

Firebase Auth, Cloud Firestore, and M-Pesa coin purchases are **optional** and enabled only when credentials are configured in `.env` and `apps/web/.env.local`.

1. In Firebase Console → **Authentication → Sign-in method**, enable **Email/Password**, **Phone**, **Google**, and **Apple**.
2. Create a **Cloud Firestore** database and apply [`firestore.rules`](./firestore.rules).
3. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in your Firebase Web config.
4. Copy `.env.example` to `.env` and set `GOOGLE_APPLICATION_CREDENTIALS` or `FIREBASE_SERVICE_ACCOUNT` (keep private and out of source control).
5. For server-side M-Pesa coin packs (available to signed-in Firebase accounts only), set `INTASEND_SECRET_KEY` and `INTASEND_WEBHOOK_SECRET` on the server; never expose secrets in frontend code.

## Checks

- `npm test` — runs game-rule, API, and web-logic unit tests.
- `npm run build` — builds the web client (`apps/web/dist`).
- `npm run test:e2e` — builds the production web app, launches the API (`RECONNECT_GRACE_MS=3500`) and `vite preview` on isolated test ports, runs two-browser Playwright multiplayer tests, saves artifacts to `e2e-artifacts/`, and tears down all processes cleanly.
- `npm run audit:ci` — runs `npm audit --omit=dev --audit-level=critical` for CI dependency checks.
- `npm run check` — runs build + unit tests.

### Dependency Audit Note (`GHSA-37g9-w4hg-h9qr`)
- Running `npm audit --omit=dev` reports high-severity advisory `GHSA-37g9-w4hg-h9qr` (`"ws: Memory exhaustion DoS via unbounded automatic pong responses"`, affecting `ws` `>= 8.0.0 < 8.23.0`: `"A malicious peer can flood the other peer with Ping frames while stopping reads, forcing it to buffer Pong frames that are automatically sent in response until memory is exhausted, leading to process termination due to OOM"`).
- `npm update socket.io-client` keeps `socket.io-client@4.8.4`, whose transitive `engine.io-client@6.6.8` still specifies `ws@8.21.3` (no newer upstream `engine.io-client` release resolves it without a breaking downgrade to `socket.io-client@4.2.0`).
- **Accepted Risk:** Root `overrides.ws` (`^8.23.1`) patches server `@stonepit/api` (`socket.io` -> `engine.io@6.6.13` & `socket.io-adapter@2.5.9`) to `ws@8.23.1`, and the client `@stonepit/web` Vite bundle uses native browser `WebSocket` (it never bundles or runs Node `ws`). CI gates production dependencies on critical advisories via `npm run audit:ci`.

## Rules of Stone Pit

African Stone Pit is played on a **16-pit board** (2 rows of 4 pits per player, starting with **3 stones per pit**, 48 stones total).

- **Your Side:** You only sow stones counter-clockwise around your own 8 pits (outer row left → right, then inner row right → left).
- **1. Chain (Relay Sowing):** If your last stone lands in a pit that already has stones (count > 1), pick up all stones in that pit and continue sowing.
- **2. Column Capture:** If your last stone lands in an **empty inner pit** (count becomes 1) and the opponent's directly opposite inner pit has stones, you capture **both** their inner pit and outer pit in that column into your score.
- **3. Turn End & Limits:** Landing in an empty outer pit (or an empty inner pit facing an empty opponent inner pit) ends your turn. If a relay enters an endless loop, a 256-chain safety cap stops the move cleanly with stones kept in place and passes the turn. After a 200-ply match limit without an empty side, remaining stones are swept to their owners and the game finishes.
- **Winning:** When either player's 8 pits are empty (or the 200-ply limit is reached), all remaining stones on both sides are swept into their owners' scores. Highest score wins (24–24 draws).

### Worked Chain & Capture Example (Engine Pit IDs `0`–`15`)

Player 1 owns outer row `12, 13, 14, 15` (left → right) and inner row `11, 10, 9, 8` (right → left), sowing along `[12, 13, 14, 15, 11, 10, 9, 8]`. Player 2 owns opposing inner row `4, 5, 6, 7` and outer row `0, 1, 2, 3`, where Player 1's inner **Pit 11** faces Player 2's **Pit 7** (inner-right) and **Pit 3** (outer-right).

Setup: Player 1 holds **Pit 12** = 2 stones and **Pit 14** = 1 stone (all other Player 1 pits = 0). Player 2 holds **Pit 7** = 3 stones, **Pit 3** = 2 stones, and **Pit 4** = 1 stone.

1. Player 1 plays **Pit 12** (outer-left, 2 stones): stones are sown counter-clockwise into **Pit 13** (`0 → 1`) and **Pit 14** (`1 → 2`).
2. Because **Pit 14** now holds **2 stones** (> 1), a **Chain** triggers! Player 1 picks up both stones from **Pit 14** and sows counter-clockwise along `[12, 13, 14, 15, 11, 10, 9, 8]` into **Pit 15** (`0 → 1`) and **Pit 11** (`0 → 1`).
3. **Pit 11** was empty (`count === 1`) and is an inner pit directly facing Player 2's non-empty **Pit 7** (3 stones) and **Pit 3** (2 stones). Player 1 **captures the column (`3 + 2 = 5` stones)** into `scores[1] = 5` (`captured[1] = 5`), **Pit 4** keeps 1 stone, and the turn passes to **Player 2**.
