import { STARTING_COINS } from '../constants.js';

/**
 * Creates an in-memory store for users, games, and room codes so the full app
 * runs with zero external configuration.
 */
export function createMemoryStore() {
  const users = new Map();
  const games = new Map();
  const gameLocks = new Map();

  function buildUser(id, data) {
    return {
      id,
      email: data.email || '',
      name: data.name || 'Player',
      avatar: data.avatar || '🦁',
      isGuest: Boolean(data.isGuest),
      coins: data.coins ?? STARTING_COINS,
      wins: data.wins || 0,
      games: data.games || 0,
      captures: data.captures || 0,
      streak: data.streak || 0,
      xp: data.xp || 0,
      createdAt: data.createdAt || new Date()
    };
  }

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
          points: (user.wins || 0) * 100 + (user.captures || 0)
        }))
        .sort((a, b) => b.points - a.points || b.wins - a.wins)
        .slice(0, limit);
    },

    async createGame(id, gameData) {
      const record = structuredClone({ id, ...gameData });
      games.set(id, record);
      return structuredClone(record);
    },

    async getGame(id) {
      const game = games.get(id);
      return game ? structuredClone(game) : null;
    },

    async findWaitingGameByCode(roomCode) {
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
        const current = games.get(gameId) || null;
        const result = await handler(current ? structuredClone(current) : null, {
          updateGame(nextData) {
            games.set(gameId, structuredClone({ id: gameId, ...nextData }));
          },
          awardPlayers(awards) {
            for (const award of awards) {
              const user = users.get(award.userId);
              if (!user) continue;
              const won = Boolean(award.won);
              user.games = (user.games || 0) + 1;
              user.wins = (user.wins || 0) + (won ? 1 : 0);
              user.captures = (user.captures || 0) + (award.captured || 0);
              user.streak = won ? (user.streak || 0) + 1 : award.draw ? (user.streak || 0) : 0;
              user.xp = (user.xp || 0) + (won ? 50 : 10);
              user.coins = (user.coins ?? STARTING_COINS) + (award.captured || 0) + (won ? 30 : 0);
            }
          }
        });
        return result;
      });
    },

    async deleteGame(gameId) {
      games.delete(gameId);
    }
  };
}
