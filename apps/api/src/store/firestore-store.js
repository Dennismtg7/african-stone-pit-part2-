import { COIN_PACKS, STARTING_COINS, parsePaidCents } from '../constants.js';
import { getDb } from '../db.js';

const FINAL_PAYMENT_STATES = new Set(['COMPLETE', 'FAILED', 'CANCELED']);

/**
 * Firestore-backed store used when Firebase credentials are configured.
 */
export function createFirestoreStore({
  db = getDb(),
  waitingTtlMs = 15 * 60 * 1000
} = {}) {
  const users = db.collection('users');
  const games = db.collection('games');
  const payments = db.collection('payments');
  const processedInvoices = db.collection('processed_invoices');

  return {
    mode: 'firestore',
    waitingTtlMs,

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
            points: 0,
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
      const snapshot = await users.orderBy('points', 'desc').limit(Math.max(limit * 4, 200)).get();
      return snapshot.docs
        .map(doc => doc.data())
        .filter(user => !user.isGuest)
        .slice(0, limit)
        .map(user => ({
          name: user.name,
          avatar: user.avatar,
          wins: user.wins || 0,
          games: user.games || 0,
          captures: user.captures || 0,
          points: user.points ?? ((user.wins || 0) * 100 + (user.captures || 0))
        }));
    },

    async findOpenGamesByUser(userId) {
      const [asP1, asP2] = await Promise.all([
        games.where('player1Id', '==', userId).get(),
        games.where('player2Id', '==', userId).get()
      ]);
      const byId = new Map();
      for (const snap of [...asP1.docs, ...asP2.docs]) {
        const data = snap.data();
        if (data.status !== 'finished') {
          byId.set(snap.id, { id: snap.id, ...data });
        }
      }
      return Array.from(byId.values());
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
            const wins = (userData.wins || 0) + (won ? 1 : 0);
            const captures = (userData.captures || 0) + (award.captured || 0);
            transaction.set(users.doc(award.userId), {
              games: (userData.games || 0) + 1,
              wins,
              captures,
              points: wins * 100 + captures,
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
    },

    async recordWebhookPayment({ invoiceId, state, paidValue, currency }) {
      const invoiceKey = String(invoiceId || '').trim();
      const providerState = String(state || '').trim();
      if (!invoiceKey) return { duplicate: false, credited: false, ignored: true };
      if (!FINAL_PAYMENT_STATES.has(providerState)) {
        return { duplicate: false, credited: false, ignored: true, state: providerState };
      }

      const matching = await payments.where('providerInvoiceId', '==', invoiceKey).limit(1).get();
      if (matching.empty) {
        return { duplicate: false, credited: false, ignored: true };
      }
      const paymentRef = matching.docs[0].ref;
      const invoiceRef = processedInvoices.doc(invoiceKey);

      return db.runTransaction(async transaction => {
        const invoiceSnap = await transaction.get(invoiceRef);
        if (invoiceSnap.exists) {
          return { duplicate: true, credited: false };
        }
        const snap = await transaction.get(paymentRef);
        if (!snap.exists || snap.data().status !== 'pending') {
          return { duplicate: true, credited: false };
        }

        const purchase = snap.data();
        if (providerState !== 'COMPLETE') {
          const finalStatus = providerState === 'CANCELED' ? 'canceled' : 'failed';
          transaction.create(invoiceRef, { state: providerState, paymentId: paymentRef.id, processedAt: new Date() });
          transaction.update(paymentRef, { status: finalStatus, processedAt: new Date() });
          return { duplicate: false, credited: false, status: finalStatus };
        }

        const pack = COIN_PACKS.get(purchase.itemId);
        const expectedCents = Number(purchase.price ?? pack?.price ?? 0) * 100;
        const expectedCurrency = String(purchase.currency || 'KES').toUpperCase();
        const paidCents = parsePaidCents(paidValue);
        if (currency && String(currency).trim().toUpperCase() !== expectedCurrency) {
          return { duplicate: false, credited: false, rejected: true, error: 'Payment currency mismatch' };
        }
        if (!pack || expectedCents <= 0 || paidCents === null || paidCents !== expectedCents) {
          return { duplicate: false, credited: false, rejected: true, error: 'Paid amount does not match pack price' };
        }

        const userRef = users.doc(purchase.userId);
        const userSnap = await transaction.get(userRef);
        transaction.create(invoiceRef, {
          state: 'COMPLETE',
          paymentId: paymentRef.id,
          userId: purchase.userId,
          coinAmount: pack.amount,
          paidCents,
          processedAt: new Date()
        });
        transaction.update(paymentRef, { status: 'completed', completedAt: new Date() });
        transaction.set(userRef, { coins: (userSnap.data()?.coins ?? STARTING_COINS) + pack.amount }, { merge: true });
        return { duplicate: false, credited: true, coinAmount: pack.amount };
      });
    }
  };
}
