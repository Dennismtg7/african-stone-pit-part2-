import { ALLOWED_AVATARS } from '../constants.js';

export function installUserRoutes(app, { store, authService }) {
  app.post('/api/guest', async (req, res, next) => {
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
      const name = String(req.body?.name || req.userName || '').trim();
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
      const name = String(req.body?.name || '').trim();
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
