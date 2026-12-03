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
- **Multiplayer Timers:** `RECONNECT_GRACE_MS` (default `45000` ms) controls how long a disconnected player has to rejoin before forfeiting; `REMATCH_TTL_MS` (default `30000` ms) controls rematch request expiration.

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
- `npm run check` — runs build + unit tests.

## Rules of Stone Pit

African Stone Pit is played on a **16-pit board** (2 rows of 4 pits per player, starting with **3 stones per pit**, 48 stones total).

- **Your Side:** You only sow stones counter-clockwise around your own 8 pits (outer row left → right, then inner row right → left).
- **1. Chain (Relay Sowing):** If your last stone lands in a pit that already has stones (count > 1), pick up all stones in that pit and continue sowing.
- **2. Column Capture:** If your last stone lands in an **empty inner pit** (count becomes 1) and the opponent's directly opposite inner pit has stones, you capture **both** their inner pit and outer pit in that column into your score.
- **3. Turn End & 256-Chain Safety Cap:** Landing in an empty outer pit (or an empty inner pit facing an empty opponent inner pit) ends your turn. If a relay enters an endless loop, a 256-chain safety cap stops the move cleanly with stones kept in place and passes the turn.
- **Winning:** When either player's 8 pits are empty, all remaining stones on both sides are swept into their owners' scores. Highest score wins (24–24 draws).

### Worked Chain & Capture Example
1. Suppose Player 1 picks **Pit 13** (outer-left) holding **2 stones**: stones drop into **Pit 14** and **Pit 15** (outer-right-middle).
2. If **Pit 15** already held **1 stone**, its count is now **2** (> 1) — **Chain!** Player 1 picks up both stones from **Pit 15** and sows into **Pit 16** (outer-right) and **Pit 12** (inner-right).
3. If **Pit 12** was **empty** (count becomes 1) and Player 2's opposite inner pit (**Pit 8**) holds **3 stones** while outer **Pit 4** holds **2 stones**, Player 1 **captures the entire column (3 + 2 = 5 stones)** and ends the turn.
