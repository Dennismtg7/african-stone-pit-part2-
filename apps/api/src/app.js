import http from 'node:http';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import { createAuthService } from './auth.js';
import { firebaseConfigured } from './db.js';
import { installPaymentRoutes } from './payments.js';
import { installGameRoutes } from './routes/game-routes.js';
import { installUserRoutes } from './routes/user-routes.js';
import { installGameSockets } from './sockets/game-sockets.js';
import { createStore } from './store/index.js';

function isAllowedOrigin(origin, configuredOrigin, isProduction) {
  if (!origin) return true;
  if (configuredOrigin && origin === configuredOrigin) return true;
  if (isProduction) return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|172\.\d+\.\d+\.\d+)(:\d+)?$/i.test(origin);
}

export function createApp({
  store = createStore(),
  firebaseEnabled = firebaseConfigured,
  webOrigin = process.env.WEB_ORIGIN || 'http://localhost:5173',
  isProduction = process.env.NODE_ENV === 'production',
  guestRateLimit,
  reconnectGraceMs,
  waitingGraceMs,
  rematchTtlMs,
  roomCreateRateLimit,
  roomJoinRateLimit,
  rateLimitPruneIntervalMs,
  now,
  pingInterval = process.env.SOCKET_PING_INTERVAL_MS ? Number(process.env.SOCKET_PING_INTERVAL_MS) : undefined,
  pingTimeout = process.env.SOCKET_PING_TIMEOUT_MS ? Number(process.env.SOCKET_PING_TIMEOUT_MS) : undefined
} = {}) {
  const app = express();
  if (isProduction) {
    app.set('trust proxy', 1);
  }
  const server = http.createServer(app);
  const corsOptions = {
    origin(origin, callback) {
      callback(null, isAllowedOrigin(origin, webOrigin, isProduction));
    }
  };

  const ioOptions = { cors: corsOptions };
  if (Number.isFinite(pingInterval)) ioOptions.pingInterval = pingInterval;
  if (Number.isFinite(pingTimeout)) ioOptions.pingTimeout = pingTimeout;
  const io = new Server(server, ioOptions);
  const authService = createAuthService({ store, firebaseEnabled });

  app.use(cors(corsOptions));
  app.use(express.json({
    limit: '32kb',
    verify: (req, _res, buf) => { req.rawBody = buf; }
  }));

  app.get('/api/health', async (_req, res) => {
    try {
      const health = await store.healthCheck();
      res.json({
        ...health,
        mode: store.mode,
        firebaseConfigured: firebaseEnabled,
        paymentsEnabled: store.mode === 'firestore'
      });
    } catch (error) {
      console.error('Health check failed:', error);
      res.status(503).json({ status: 'error', database: 'unavailable' });
    }
  });

  installUserRoutes(app, { store, authService, guestRateLimit });
  installGameRoutes(app, { store, authService });
  installPaymentRoutes(app, { store, authService });

  app.use((error, _req, res, _next) => {
    if (error.status === 400 && error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Request body must be valid JSON' });
    }
    console.error(error);
    res.status(500).json({ error: 'An unexpected server error occurred' });
  });

  io.use(authService.socketAuth);
  const cleanupSockets = installGameSockets(io, {
    store,
    reconnectGraceMs,
    waitingGraceMs,
    rematchTtlMs,
    roomCreateRateLimit,
    roomJoinRateLimit,
    rateLimitPruneIntervalMs,
    now
  });
  if (typeof store.setOnExpire === 'function') {
    store.setOnExpire(expiredGameId => cleanupSockets.clearForGame(expiredGameId));
  }

  return { app, server, io, store, cleanupSockets };
}
