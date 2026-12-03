# African Stone Pit — Chain Capture

African Stone Pit is a real-time African two-row Mancala-family strategy game built with React, Vite, Express, and Socket.IO. Deterministic game rules are shared across client and server in [`packages/game`](./packages/game/index.js).

---

## Project Structure

- `apps/web` — React + Vite frontend (`@stonepit/web`), including local Pass & Play, Web Worker vs-AI, Demo Move, interactive tutorial, PWA offline assets, and real-time multiplayer UI.
- `apps/api` — Express + Socket.IO authoritative backend (`@stonepit/api`), handling guest sessions, room matchmaking, reconnection grace timers, leaderboards, and optional Firebase + M-Pesa billing.
- `packages/game` — Shared zero-dependency game engine (`@stonepit/game`).
- `tests/e2e` — Playwright two-browser multiplayer + UI end-to-end test suite.
- `legacy` — Archived original single-file PWA kept for reference.

---

## Quick Start (Local Development, Zero Config)

You can run the full app (Pass & Play, vs AI, Demo Move, Tutorial, and Online Multiplayer rooms) with no external database or API keys.

### Requirements
- **Node.js `>= 20`** and **npm**

### Steps
1. Install dependencies from the repository root:
   ```bash
   npm install
   ```
2. Start both the API server (`http://localhost:3001`) and Vite web dev server (`http://localhost:5173`):
   ```bash
   npm run dev
   ```
3. Open **`http://localhost:5173`** in your browser. Enter a nickname, pick an avatar, and click **Play Now**.

> **In-Memory Store Default:** Without Firebase credentials, the backend uses an in-memory store for guest sessions, rooms, and match state. **All in-memory data resets when the server restarts**, guests are excluded from the leaderboard, and the M-Pesa Coin Shop stays in its **unavailable** state.

---

## Database & Authentication Setup (Optional: Firebase Auth + Cloud Firestore)

Enable Firebase if you want persistent player accounts, saved coins/XP/streaks, ranked leaderboards, and persistent game records.

### 1. Create the Firebase Project
1. In the [Firebase Console](https://console.firebase.google.com/), create or select a project.
2. Go to **Authentication → Sign-in method** and enable the providers you want: **Email/Password**, **Phone**, **Google**, and **Apple**.
3. Go to **Firestore Database** and create a database.
4. Apply [`firestore.rules`](./firestore.rules) to your Firestore database (it locks direct browser reads/writes so all mutations go through the Express server via Firebase Admin SDK).
   - Collections used by the API: `users`, `games`, `payments`, and `processed_invoices`.
5. In **Project Settings → Service accounts**, generate a private key JSON for the backend, and copy your Web App config for the frontend.

### 2. Configure Environment Variables
1. **Backend (`.env` in repo root):** copy `.env.example` to `.env`:
   ```bash
   FIREBASE_PROJECT_ID=your-project-id
   # Provide either a file path OR raw JSON string (never commit either):
   GOOGLE_APPLICATION_CREDENTIALS=./serviceAccountKey.json
   # FIREBASE_SERVICE_ACCOUNT={"type":"service_account",...}
   ```
   For local Firebase Emulators instead of cloud credentials:
   ```bash
   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
   ```
2. **Frontend (`apps/web/.env.local`):** copy `apps/web/.env.example` to `apps/web/.env.local` and fill in your Firebase Web config:
   ```bash
   VITE_FIREBASE_API_KEY=your-web-api-key
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project-id
   VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
   VITE_FIREBASE_MESSAGING_SENDER_ID=your-messaging-sender-id
   VITE_FIREBASE_APP_ID=your-web-app-id
   VITE_FIREBASE_MEASUREMENT_ID=your-measurement-id
   VITE_API_URL=http://localhost:3001
   # Optional for Auth Emulator:
   # VITE_FIREBASE_AUTH_EMULATOR_URL=http://127.0.0.1:9099
   ```
3. Keep `.env`, `.env.local`, and `serviceAccountKey.json` out of Git (`.gitignore` already excludes `.env*` files except `.env.example`).

---

## Mobile Money Coin Shop Setup (Optional: IntaSend M-Pesa)

Coin pack purchases (`sc-sm`, `sc-bg`, `sc-xl`) require **Cloud Firestore mode** and signed-in (non-guest) Firebase accounts. Payments are automatically disabled (`503`) when running with the in-memory store.

Add these server-side environment variables to `.env` (never expose them in `apps/web`):
```bash
INTASEND_API_URL=https://sandbox.intasend.com   # Use https://payment.intasend.com in live production
INTASEND_SECRET_KEY=ISSecretKey_...
INTASEND_WEBHOOK_SECRET=your-intasend-webhook-secret
```
Configure your IntaSend dashboard webhook URL to point to:
```text
https://<your-api-domain>/api/payments/webhook
```
- The server verifies `x-intasend-signature` (HMAC-SHA256 over the raw request body) or `challenge`.
- Credits are applied **idempotently** inside a Firestore transaction keyed by `processed_invoices/{providerInvoiceId}`, only on IntaSend's exact final `COMPLETE` state, after matching the paid `value` against the server-stored pack price.

---

## Server Configuration & Timers

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | HTTP & Socket.IO server port |
| `WEB_ORIGIN` | `http://localhost:5173` | Allowed frontend origin in production (`NODE_ENV=production`) |
| `NODE_ENV` | `development` | Set to `production` to enable `trust proxy` (`1`) and strict CORS |
| `RECONNECT_GRACE_MS` | `45000` | Active-match disconnect grace window before forfeit (ms) |
| `WAITING_RECONNECT_GRACE_MS` | `180000` | Waiting-room host disconnect grace window, bounded by waiting TTL |
| `REMATCH_TTL_MS` | `30000` | Pending rematch request expiration window (ms) |
| `SOCKET_PING_INTERVAL_MS` | `25000` | Socket.IO heartbeat interval override (ms) |
| `SOCKET_PING_TIMEOUT_MS` | `20000` | Socket.IO heartbeat timeout override (ms) |

> **Production Reverse Proxy Warning:** When `NODE_ENV=production`, Express enables `app.set('trust proxy', 1)` so rate limiters read the client's forwarded IP behind a reverse proxy (Render, Fly.io, Railway, Nginx). Always run behind a proxy that overwrites `X-Forwarded-For` rather than exposing Node directly on port 3001 to untrusted clients.

---

## Hosting & Production Deployment

Because multiplayer uses persistent **Socket.IO WebSockets**, deploy the backend (`@stonepit/api`) to a long-running Node host and the static frontend (`@stonepit/web`) to a CDN/static host (or serve both behind Nginx).

### Step 1: Deploy the Backend (`apps/api`)
Suitable hosts: **Render Web Service**, **Fly.io**, **Railway**, or a VPS with Node 20+.
- **Root directory:** repository root (`.`) so `@stonepit/game` workspace resolves cleanly.
- **Build command:** `npm ci --omit=dev` (or `npm install`)
- **Start command:** `npm start --workspace @stonepit/api`
- **Health check path:** `/api/health`
- **Required env vars on host:**
  - `NODE_ENV=production`
  - `PORT=3001` (or platform-provided `PORT`)
  - `WEB_ORIGIN=https://<your-frontend-domain>`
  - Firebase & IntaSend variables (if persistent DB / billing enabled)

### Step 2: Deploy the Frontend (`apps/web`)
Suitable hosts: **Vercel**, **Netlify**, **Cloudflare Pages**, or **Firebase Hosting**.
- **Build command:** `npm run build --workspace @stonepit/web`
- **Publish / output directory:** `apps/web/dist`
- **Build-time env vars:**
  - `VITE_API_URL=https://<your-api-domain>`
  - `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID` (if Firebase Auth enabled)
- Ensure your static host rewrites unknown paths (except static assets) or serves `index.html`, and verify `apps/web/dist/manifest.json` + `sw.js` are served at `/` (service worker registration runs only in production builds).

### Step 3: Post-Deploy Verification
1. Open `https://<your-api-domain>/api/health` and confirm HTTP `200` (`status: "ok"`, `mode: "firestore"` or `"memory"`, `paymentsEnabled: true/false`).
2. Open `https://<your-frontend-domain>` in two browser tabs/devices, create an online room, verify the WebSocket connection upgrades cleanly (`wss://`), and confirm Shop state matches `paymentsEnabled`.

---

## Testing, Checks & Security Audit

- `npm test` — runs game engine (`@stonepit/game`), backend/socket lifecycle (`@stonepit/api`), and web logic (`@stonepit/web`) unit tests.
- `npm run build` — builds the production frontend bundle (`apps/web/dist`).
- `npm run check` — runs production build + all unit test suites.
- `npm run test:e2e` — builds the production bundle, launches the API (`RECONNECT_GRACE_MS=4500`) and `vite preview` in isolated processes, runs two Playwright Chromium browsers through full game + multiplayer + offline reconnect scenarios, saves screenshots/logs to `e2e-artifacts/`, and tears down all child processes.
- `npm run audit:ci` — runs `npm audit --omit=dev --audit-level=critical`.

### Dependency Audit Note (`GHSA-37g9-w4hg-h9qr`)
- Running `npm audit --omit=dev` reports high-severity advisory `GHSA-37g9-w4hg-h9qr` (`"ws: Memory exhaustion DoS via unbounded automatic pong responses"`, affecting `ws` `>= 8.0.0 < 8.23.0`: `"A malicious peer can flood the other peer with Ping frames while stopping reads, forcing it to buffer Pong frames that are automatically sent in response until memory is exhausted, leading to process termination due to OOM"`).
- `npm update socket.io-client` keeps `socket.io-client@4.8.4`, whose transitive `engine.io-client@6.6.8` still specifies `ws@8.21.3` (no newer upstream `engine.io-client` release resolves it without a breaking downgrade to `socket.io-client@4.2.0`).
- **Accepted Risk:** Root `overrides.ws` (`^8.23.1`) patches server `@stonepit/api` (`socket.io` -> `engine.io@6.6.13` & `socket.io-adapter@2.5.9`) to `ws@8.23.1`, and the client `@stonepit/web` Vite bundle uses native browser `WebSocket` (it never bundles or runs Node `ws`). CI gates production dependencies on critical advisories via `npm run audit:ci`.

---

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
