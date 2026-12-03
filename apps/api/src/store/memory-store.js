import { STARTING_COINS } from '../constants.js';

const DEFAULT_MAX_ROOMS = 500;
const DEFAULT_WAITING_TTL_MS = 15 * 60 * 1000;
const DEFAULT_ACTIVE_TTL_MS = 2 * 60 * 60 * 1000;
const DEFAULT_FINISHED_TTL_MS = 30 * 60 * 1000;

/**
 * Creates an in-memory store for users, games, and room codes so the full app
 * runs with zero external configuration. Resets when the server restarts.
 */
export function createMemoryStore({
  maxRooms = DEFAULT_MAX_ROOMS,
  waitingTtlMs = DEFAULT_WAITING_TTL_MS,
  activeTtlMs = DEFAULT_ACTIVE_TTL_MS,
  finishedTtlMs = DEFAULT_FINISHED_TTL_MS,
  now = () => Date.now()
} = {}) {
  const users = new Map();
  const games = new Map();
  const gameLocks = new Map();
  const processedInvoices = new Map();

  function buildUser(id, data) {
    const wins = data.wins || 0;
    const captures = data.captures || 0;
    return {
      id,
      email: data.email || '',
      name: data.name || 'Player',
      avatar: data.avatar || '🦁',
      isGuest: Boolean(data.isGuest),
      coins: data.coins ?? STARTING_COINS,
      wins,
      games: data.games || 0,
      captures,
      points: data.points ?? (wins * 100 + captures),
      streak: data.streak || 0,
      xp: data.xp || 0,
      createdAt: data.createdAt || new Date(now())
    };
  }

  let expireListener = null;

  function sweepExpiredGames(onExpire = expireListener) {
    const currentMs = now();
    for (const [id, game] of games.entries()) {
      const updatedMs = game.updatedAt instanceof Date
        ? game.updatedAt.getTime()
        : new Date(game.updatedAt || game.createdAt || currentMs).getTime();
      const age = currentMs - updatedMs;
      if (
        (game.status === 'waiting' && age >= waitingTtlMs) ||
        (game.status === 'active' && age >= activeTtlMs) ||
        (game.status === 'finished' && age >= finishedTtlMs)
      ) {
        games.delete(id);
        if (onExpire) onExpire(id);
      }
    }
  }

  const sweepTimer = setInterval(() => sweepExpiredGames(), 60_000);
  sweepTimer.unref?.();

  async function withLock(gameId, task) {
    const previous = gameLocks.get(gameId) || Promise.resolve();
    let release;
    const gate = new Promise(resolve => {
      release = resolve;
    });
    gameLocks.set(gameId, gate);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (gameLocks.get(gameId) === gate) {
        gameLocks.delete(gameId);
      }
    }
  }

  return {
    mode: 'memory',

    setOnExpire(fn) {
      expireListener = fn;
    },

    sweepExpiredGames() {
      sweepExpiredGames(expireListener);
    },

    async healthCheck() {
      return { status: 'ok', database: 'memory' };
    },

    async getUser(userId) {
      const user = users.get(userId);
      return user ? structuredClone(user) : null;
    },

    async upsertUser(userId, defaults) {
      const existing = users.get(userId);
      if (!existing) {
        const created = buildUser(userId, defaults);
        users.set(userId, created);
        return structuredClone(created);
      }
      const updated = {
        ...existing,
        email: defaults.email || existing.email,
        name: existing.name || defaults.name,
        avatar: existing.avatar || defaults.avatar
      };
      users.set(userId, updated);
      return structuredClone(updated);
    },

    async updateUser(userId, patch) {
      const existing = users.get(userId);
      if (!existing) return null;
      const updated = { ...existing, ...patch };
      users.set(userId, updated);
      return structuredClone(updated);
    },

    async getLeaderboard(limit = 50) {
      return Array.from(users.values())
        .map(user => ({
          name: user.name,
          avatar: user.avatar,
          wins: user.wins || 0,
          games: user.games || 0,
          captures: user.captures || 0,
          points: user.points ?? ((user.wins || 0) * 100 + (user.captures || 0))
        }))
        .sort((a, b) => b.points - a.points)
        .slice(0, limit);
    },

    async createGame(id, gameData) {
      sweepExpiredGames();
      const openRooms = Array.from(games.values()).filter(g => g.status !== 'finished').length;
      if (openRooms >= maxRooms) {
        throw Object.assign(new Error('Server room capacity reached; try again shortly'), { status: 503 });
      }
      const record = structuredClone({
        id,
        ...gameData,
        createdAt: new Date(now()),
        updatedAt: new Date(now())
      });
      games.set(id, record);
      return structuredClone(record);
    },

    async getGame(id) {
      sweepExpiredGames();
      const game = games.get(id);
      return game ? structuredClone(game) : null;
    },

    async findWaitingGameByCode(roomCode) {
      sweepExpiredGames();
      const normalized = String(roomCode || '').trim().toUpperCase();
      for (const game of games.values()) {
        if (game.roomCode === normalized && game.status !== 'finished') {
          return structuredClone(game);
        }
      }
      return null;
    },

    async runGameTransaction(gameId, handler) {
      return withLock(gameId, async () => {
        sweepExpiredGames();
        const current = games.get(gameId) || null;
        return handler(current ? structuredClone(current) : null, {
          updateGame(nextData) {
            games.set(gameId, structuredClone({ id: gameId, ...nextData, updatedAt: new Date(now()) }));
          },
          awardPlayers(awards) {
            for (const award of awards) {
              const user = users.get(award.userId);
              if (!user) continue;
              const won = Boolean(award.won);
              user.games = (user.games || 0) + 1;
              user.wins = (user.wins || 0) + (won ? 1 : 0);
              user.captures = (user.captures || 0) + (award.captured || 0);
              user.points = user.wins * 100 + user.captures;
              user.streak = won ? (user.streak || 0) + 1 : award.draw ? (user.streak || 0) : 0;
              user.xp = (user.xp || 0) + (won ? 50 : 10);
              user.coins = (user.coins ?? STARTING_COINS) + (award.captured || 0) + (won ? 30 : 0);
            }
          }
        });
      });
    },

    async deleteGame(gameId) {
      games.delete(gameId);
    },

    async recordWebhookPayment({ invoiceId, state, userId, coinAmount = 0 }) {
      const key = String(invoiceId || '');
      if (!key) return { duplicate: false, credited: false };
      if (processedInvoices.has(key)) {
        return { duplicate: true, credited: false };
      }
      processedInvoices.set(key, state);
      if (state === 'completed' && userId && coinAmount > 0) {
        const user = users.get(userId);
        if (user) {
          user.coins = (user.coins ?? STARTING_COINS) + coinAmount;
          return { duplicate: false, credited: true };
        }
      }
      return { duplicate: false, credited: false };
    }
  };
}
