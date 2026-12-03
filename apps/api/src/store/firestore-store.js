import { STARTING_COINS } from '../constants.js';
import { getDb } from '../db.js';

/**
 * Firestore-backed store used when Firebase credentials are configured.
 */
export function createFirestoreStore() {
  const db = getDb();
  const users = db.collection('users');
  const games = db.collection('games');

  return {
    mode: 'firestore',

    async healthCheck() {
      await users.limit(1).get();
      return { status: 'ok', database: 'firestore' };
    },

    async getUser(userId) {
      const snapshot = await users.doc(userId).get();
      if (!snapshot.exists) return null;
      return { id: snapshot.id, ...snapshot.data() };
    },

    async upsertUser(userId, defaults) {
      const userRef = users.doc(userId);
      await db.runTransaction(async transaction => {
        const current = await transaction.get(userRef);
        if (!current.exists) {
          transaction.create(userRef, {
            email: defaults.email || '',
            name: defaults.name || 'Player',
            avatar: defaults.avatar || '🦁',
            isGuest: Boolean(defaults.isGuest),
            coins: STARTING_COINS,
            wins: 0,
            games: 0,
            captures: 0,
            streak: 0,
            xp: 0,
            createdAt: new Date()
          });
        } else {
          transaction.set(userRef, {
            email: defaults.email || current.data().email || '',
            name: current.data().name || defaults.name,
            avatar: current.data().avatar || defaults.avatar
          }, { merge: true });
        }
      });
      const profile = await userRef.get();
      return { id: profile.id, ...profile.data() };
    },

    async updateUser(userId, patch) {
      const userRef = users.doc(userId);
      const existing = await userRef.get();
      if (!existing.exists) return null;
      await userRef.update(patch);
      const profile = await userRef.get();
      return { id: profile.id, ...profile.data() };
    },

    async getLeaderboard(limit = 50) {
      const snapshot = await users.orderBy('wins', 'desc').limit(100).get();
      return snapshot.docs
        .map(doc => {
          const user = doc.data();
          return {
            name: user.name,
            avatar: user.avatar,
            wins: user.wins || 0,
            games: user.games || 0,
            captures: user.captures || 0,
            points: (user.wins || 0) * 100 + (user.captures || 0)
          };
        })
        .sort((a, b) => b.points - a.points || b.wins - a.wins)
        .slice(0, limit);
    },

    async createGame(id, gameData) {
      const record = { id, ...gameData };
      await games.doc(id).create(record);
      return record;
    },

    async getGame(id) {
      const snapshot = await games.doc(id).get();
      return snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
    },

    async findWaitingGameByCode(roomCode) {
      const normalized = String(roomCode || '').trim().toUpperCase();
      const matching = await games.where('roomCode', '==', normalized).limit(5).get();
      const active = matching.docs.find(doc => doc.data().status !== 'finished');
      return active ? { id: active.id, ...active.data() } : null;
    },

    async runGameTransaction(gameId, handler) {
      const gameRef = games.doc(gameId);
      return db.runTransaction(async transaction => {
        const snapshot = await transaction.get(gameRef);
        const current = snapshot.exists ? { id: snapshot.id, ...snapshot.data() } : null;
        let pendingUpdate = null;
        let pendingAwards = null;
        const result = await handler(current, {
          updateGame(nextData) {
            pendingUpdate = nextData;
          },
          awardPlayers(awards) {
            pendingAwards = awards;
          }
        });
        if (pendingAwards && pendingAwards.length > 0) {
          const userSnapshots = await Promise.all(
            pendingAwards.map(award => transaction.get(users.doc(award.userId)))
          );
          pendingAwards.forEach((award, index) => {
            const userData = userSnapshots[index].data() || {};
            const won = Boolean(award.won);
            transaction.set(users.doc(award.userId), {
              games: (userData.games || 0) + 1,
              wins: (userData.wins || 0) + (won ? 1 : 0),
              captures: (userData.captures || 0) + (award.captured || 0),
              streak: won ? (userData.streak || 0) + 1 : award.draw ? (userData.streak || 0) : 0,
              xp: (userData.xp || 0) + (won ? 50 : 10),
              coins: (userData.coins ?? STARTING_COINS) + (award.captured || 0) + (won ? 30 : 0)
            }, { merge: true });
          });
        }
        if (pendingUpdate) {
          transaction.update(gameRef, pendingUpdate);
        }
        return result;
      });
    },

    async deleteGame(gameId) {
      await games.doc(gameId).delete();
    }
  };
}
