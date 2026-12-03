import { randomBytes, randomUUID } from 'node:crypto';
import { ALLOWED_AVATARS, sanitizeNickname } from './constants.js';
import { firebaseConfigured, getFirebaseAuth } from './db.js';

/**
 * Auth service supporting instant guest/nickname sessions by default and
 * optional Firebase ID tokens when Firebase credentials are configured.
 */
export function createAuthService({ store, firebaseEnabled = firebaseConfigured } = {}) {
  const guestSessions = new Map();

  async function createGuestSession({ name, avatar = '🦁' } = {}) {
    const cleanName = sanitizeNickname(name) || `Player ${Math.floor(100 + Math.random() * 900)}`;
    if (cleanName.length < 1 || cleanName.length > 18) {
      throw Object.assign(new Error('Name must be 1–18 characters'), { status: 400 });
    }
    const cleanAvatar = ALLOWED_AVATARS.has(avatar) ? avatar : '🦁';
    const userId = `guest_${randomUUID()}`;
    const token = `guest_${randomBytes(24).toString('hex')}`;
    const user = await store.upsertUser(userId, {
      name: cleanName,
      avatar: cleanAvatar,
      isGuest: true
    });
    guestSessions.set(token, { userId, isGuest: true });
    return { token, user };
  }

  async function verifyToken(token) {
    if (!token) {
      throw Object.assign(new Error('Authentication required'), { status: 401 });
    }
    if (token.startsWith('guest_')) {
      const session = guestSessions.get(token);
      if (!session) {
        throw Object.assign(new Error('Guest session expired; please rejoin'), { status: 401 });
      }
      const user = await store.getUser(session.userId);
      if (!user) {
        throw Object.assign(new Error('Guest profile not found'), { status: 401 });
      }
      return {
        userId: user.id,
        email: '',
        name: user.name,
        avatar: user.avatar,
        isGuest: true
      };
    }

    if (!firebaseEnabled) {
      throw Object.assign(new Error('Invalid or expired session'), { status: 401 });
    }
    const identity = await getFirebaseAuth().verifyIdToken(token);
    return {
      userId: identity.uid,
      email: identity.email || '',
      name: identity.name || '',
      avatar: '🦁',
      isGuest: false
    };
  }

  function requireAuth(req, res, next) {
    const token = req.get('authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    verifyToken(token)
      .then(identity => {
        req.userId = identity.userId;
        req.userEmail = identity.email;
        req.userName = identity.name;
        req.isGuest = identity.isGuest;
        next();
      })
      .catch(error => {
        res.status(error.status || 401).json({ error: error.message || 'Invalid or expired session' });
      });
  }

  function socketAuth(socket, next) {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication required'));
    verifyToken(token)
      .then(identity => {
        socket.data.userId = identity.userId;
        socket.data.userName = identity.name;
        socket.data.userAvatar = identity.avatar;
        socket.data.isGuest = identity.isGuest;
        next();
      })
      .catch(() => next(new Error('Invalid or expired session')));
  }

  return { createGuestSession, verifyToken, requireAuth, socketAuth };
}
