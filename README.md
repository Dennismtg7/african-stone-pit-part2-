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

- `npm test` — runs game-rule and API package tests.
- `npm run build` — builds the web client (`apps/web/dist`).
- `npm run check` — runs build + tests.
