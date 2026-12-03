import { ALLOWED_AVATARS, sanitizeNickname } from '../constants.js';

function createRateLimiter({ windowMs = 60_000, max = 20, pruneIntervalMs = windowMs, now = () => Date.now() } = {}) {
  const hits = new Map();
  const prune = () => {
    const currentMs = now();
    for (const [ip, timestamps] of hits.entries()) {
      const recent = timestamps.filter(ts => currentMs - ts < windowMs);
      if (recent.length === 0) hits.delete(ip);
      else if (recent.length !== timestamps.length) hits.set(ip, recent);
    }
  };
  const timer = setInterval(prune, pruneIntervalMs);
  timer.unref?.();

  return (req, res, next) => {
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    const currentMs = now();
    const recent = (hits.get(key) || []).filter(ts => currentMs - ts < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return res.status(429).json({ error: 'Too many guest sessions created. Wait a moment and try again.' });
    }
    recent.push(currentMs);
    hits.set(key, recent);
    if (hits.size > 1000) prune();
    next();
  };
}

export function installUserRoutes(app, { store, authService, guestRateLimit }) {
  const limitGuest = createRateLimiter(guestRateLimit);

  app.post('/api/guest', limitGuest, async (req, res, next) => {
    try {
      const { name, avatar } = req.body || {};
      if (avatar !== undefined && !ALLOWED_AVATARS.has(String(avatar))) {
        return res.status(400).json({ error: 'Choose a supported avatar' });
      }
      const session = await authService.createGuestSession({ name, avatar });
      res.status(201).json(session);
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      next(error);
    }
  });

  app.get('/api/me', authService.requireAuth, async (req, res, next) => {
    try {
      const user = await store.getUser(req.userId);
      if (!user) return res.status(404).json({ error: 'Player profile is not set up' });
      res.json({ user: { ...user, email: req.userEmail || user.email || '' } });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/me/sync', authService.requireAuth, async (req, res, next) => {
    try {
      const name = sanitizeNickname(req.body?.name || req.userName);
      const avatar = String(req.body?.avatar || '🦁');
      if (name.length < 1 || name.length > 18) {
        return res.status(400).json({ error: 'Name must be 1–18 characters' });
      }
      if (!ALLOWED_AVATARS.has(avatar)) {
        return res.status(400).json({ error: 'Choose a supported avatar' });
      }
      const user = await store.upsertUser(req.userId, {
        email: req.userEmail,
        name,
        avatar,
        isGuest: req.isGuest
      });
      res.status(200).json({ user: { ...user, email: req.userEmail || user.email || '' } });
    } catch (error) {
      next(error);
    }
  });

  app.patch('/api/me', authService.requireAuth, async (req, res, next) => {
    try {
      const name = sanitizeNickname(req.body?.name);
      const avatar = String(req.body?.avatar || '');
      if (name.length < 1 || name.length > 18) {
        return res.status(400).json({ error: 'Name must be 1–18 characters' });
      }
      if (!ALLOWED_AVATARS.has(avatar)) {
        return res.status(400).json({ error: 'Choose a supported avatar' });
      }
      const user = await store.updateUser(req.userId, { name, avatar });
      if (!user) return res.status(404).json({ error: 'Player profile is not set up' });
      res.json({ user: { ...user, email: req.userEmail || user.email || '' } });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/leaderboard', async (_req, res, next) => {
    try {
      const players = await store.getLeaderboard(50);
      res.json({ players });
    } catch (error) {
      next(error);
    }
  });
}
