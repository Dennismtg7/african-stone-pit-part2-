import { randomInt, randomUUID } from 'node:crypto';
import { createGame, playMoveWithFrames } from '@stonepit/game';
import { ALLOWED_STICKERS, MIN_FORFEIT_MOVES } from '../constants.js';
import { buildAwards, publicGame } from '../routes/game-routes.js';

function generateRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[randomInt(0, alphabet.length)];
  }
  return code;
}

function isRateLimited(hitsMap, key, { windowMs = 60_000, max = 10 } = {}, currentMs = Date.now()) {
  const recent = (hitsMap.get(key) || []).filter(ts => currentMs - ts < windowMs);
  if (recent.length >= max) {
    hitsMap.set(key, recent);
    return true;
  }
  recent.push(currentMs);
  hitsMap.set(key, recent);
  return false;
}

function pruneRateLimitMap(hitsMap, windowMs, currentMs) {
  for (const [key, timestamps] of hitsMap.entries()) {
    const recent = timestamps.filter(ts => currentMs - ts < windowMs);
    if (recent.length === 0) {
      hitsMap.delete(key);
    } else if (recent.length !== timestamps.length) {
      hitsMap.set(key, recent);
    }
  }
}

export function installGameSockets(io, {
  store,
  reconnectGraceMs = Number(process.env.RECONNECT_GRACE_MS || 45_000),
  waitingGraceMs = Number(process.env.WAITING_RECONNECT_GRACE_MS || 180_000),
  rematchTtlMs = Number(process.env.REMATCH_TTL_MS || 30_000),
  roomCreateRateLimit = { windowMs: 60_000, max: 6 },
  roomJoinRateLimit = { windowMs: 60_000, max: 12 },
  rateLimitPruneIntervalMs = 60_000,
  now = () => Date.now()
} = {}) {
  const disconnectTimers = new Map(); // `${gameId}:${player}` -> { timer, deadlineMs }
  const rematchState = new Map();     // gameId -> { votes: Set<number>, timer, expiresAt }
  const activeSockets = new Map();    // userId -> Set<socket>
  const stickerHits = new Map();      // userId -> number[]
  const roomCreateHits = new Map();   // userId -> number[]
  const roomJoinHits = new Map();     // userId -> number[]
  const stickerRateLimit = { windowMs: 10_000, max: 5 };

  function pruneRateLimits() {
    const currentMs = now();
    pruneRateLimitMap(stickerHits, stickerRateLimit.windowMs, currentMs);
    pruneRateLimitMap(roomCreateHits, roomCreateRateLimit.windowMs, currentMs);
    pruneRateLimitMap(roomJoinHits, roomJoinRateLimit.windowMs, currentMs);
  }

  const rateLimitPruneTimer = setInterval(pruneRateLimits, rateLimitPruneIntervalMs);
  rateLimitPruneTimer.unref?.();

  function clearDisconnectTimer(gameId, player) {
    const key = `${gameId}:${player}`;
    const entry = disconnectTimers.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      disconnectTimers.delete(key);
    }
  }

  function clearAllTimersForGame(gameId) {
    clearDisconnectTimer(gameId, 1);
    clearDisconnectTimer(gameId, 2);
    const rematch = rematchState.get(gameId);
    if (rematch) {
      clearTimeout(rematch.timer);
      rematchState.delete(gameId);
    }
  }

  function getPresencePayload(gameId) {
    const d1 = disconnectTimers.get(`${gameId}:1`);
    const d2 = disconnectTimers.get(`${gameId}:2`);
    if (d1) return { disconnectedPlayer: 1, deadlineMs: d1.deadlineMs };
    if (d2) return { disconnectedPlayer: 2, deadlineMs: d2.deadlineMs };
    return { disconnectedPlayer: null, deadlineMs: null };
  }

  function hasActiveSocketInRoom(userId, gameId) {
    const set = activeSockets.get(userId);
    if (!set) return false;
    for (const s of set) {
      if (s.connected && s.rooms.has(gameId)) return true;
    }
    return false;
  }

  function supersedeOlderTabs(userId, gameId, currentSocket) {
    const set = activeSockets.get(userId);
    if (!set) return;
    for (const s of set) {
      if (s !== currentSocket && s.connected && s.rooms.has(gameId)) {
        s.leave(gameId);
        if (s.data.gameId === gameId) s.data.gameId = null;
        s.emit('room:superseded', {
          gameId,
          message: 'You opened this match in another tab. Moves are paused here.'
        });
      }
    }
  }

  async function forfeitGame(gameId, forfeitingPlayer, reason) {
    clearAllTimersForGame(gameId);
    const otherPlayer = forfeitingPlayer === 1 ? 2 : 1;
    const finished = await store.runGameTransaction(gameId, async (current, tx) => {
      if (!current || current.mode !== 'online' || current.status !== 'active') return null;
      const otherId = otherPlayer === 1 ? current.player1Id : current.player2Id;
      const bothDisconnected = reason === 'disconnect_timeout' && !hasActiveSocketInRoom(otherId, gameId);
      const awarded = !bothDisconnected && (current.moveSeq || 0) >= MIN_FORFEIT_MOVES;
      const nextState = { ...current.state, status: 'finished' };
      const next = {
        ...current,
        state: nextState,
        status: 'finished',
        winner: bothDisconnected ? null : otherPlayer,
        forfeitBy: bothDisconnected ? null : forfeitingPlayer,
        endReason: bothDisconnected ? 'abandoned' : reason,
        awarded,
        updatedAt: new Date()
      };
        if (awarded) {
          tx.awardPlayers(buildAwards(current, nextState, otherPlayer));
        }
        tx.updateGame(next);
        return next;
      });
    if (finished) {
      io.to(gameId).emit('room:presence', { disconnectedPlayer: null, deadlineMs: null });
      io.to(gameId).emit('game:state', { game: publicGame(finished) });
    }
    return finished;
  }

  function startActiveDisconnectTimer(gameId, seat) {
    clearDisconnectTimer(gameId, seat);
    const deadlineMs = Date.now() + reconnectGraceMs;
    const timer = setTimeout(() => {
      forfeitGame(gameId, seat, 'disconnect_timeout').catch(() => { });
    }, reconnectGraceMs);
    timer.unref?.();
    disconnectTimers.set(`${gameId}:${seat}`, { timer, deadlineMs });
  }

  function detachUserSocketsFromRoom(userId, gameId) {
    const set = activeSockets.get(userId);
    if (!set) return;
    for (const s of set) {
      if (s.rooms.has(gameId)) s.leave(gameId);
      if (s.data.gameId === gameId) s.data.gameId = null;
    }
  }

  function cancelRematch(gameId, reason) {
    const entry = rematchState.get(gameId);
    if (!entry) return;
    clearTimeout(entry.timer);
    rematchState.delete(gameId);
    io.to(gameId).emit('game:rematch_cancelled', { reason });
  }

  io.on('connection', socket => {
    const userId = socket.data.userId;
    if (!activeSockets.has(userId)) activeSockets.set(userId, new Set());
    activeSockets.get(userId).add(socket);

    async function getPlayerInfo() {
      const user = await store.getUser(userId);
      return {
        id: userId,
        name: user?.name || socket.data.userName || 'Player',
        avatar: user?.avatar || socket.data.userAvatar || '🦁'
      };
    }

    socket.on('room:create', async (ack = () => { }) => {
      try {
        if (isRateLimited(roomCreateHits, userId, roomCreateRateLimit, now())) {
          return ack({ error: 'Creating rooms too fast. Wait a moment and try again.' });
        }

        const openGames = ((await store.findOpenGamesByUser?.(userId)) || []).filter(g => g.mode === 'online');
        const activeMatch = openGames.find(g => g.status === 'active');
        if (activeMatch) {
          return ack({ error: 'You already have an active match in progress' });
        }
        for (const stale of openGames) {
          if (stale.status === 'waiting' && stale.player1Id === userId) {
            clearAllTimersForGame(stale.id);
            detachUserSocketsFromRoom(userId, stale.id);
            await store.deleteGame(stale.id);
          }
        }

        const player1 = await getPlayerInfo();
        let roomCode = generateRoomCode();
        for (let attempt = 0; attempt < 5; attempt++) {
          const conflict = await store.findWaitingGameByCode(roomCode);
          if (!conflict) break;
          roomCode = generateRoomCode();
        }
        const game = await store.createGame(randomUUID(), {
          mode: 'online',
          status: 'waiting',
          difficulty: null,
          player1Id: userId,
          player2Id: null,
          players: { 1: player1, 2: null },
          roomCode,
          moveSeq: 0,
          starter: 1,
          winner: null,
          forfeitBy: null,
          endReason: null,
          awarded: null,
          state: createGame(),
          createdAt: new Date(),
          updatedAt: new Date()
        });
        socket.join(game.id);
        socket.data.gameId = game.id;
        ack({ game: publicGame(game), player: 1 });
      } catch (error) {
        console.error('Could not create multiplayer room:', error);
        ack({ error: error.message || 'Could not create a game room' });
      }
    });

    socket.on('room:join', async ({ code } = {}, ack = () => { }) => {
      try {
        if (isRateLimited(roomJoinHits, userId, roomJoinRateLimit, now())) {
          return ack({ error: 'Joining rooms too fast. Wait a moment and try again.' });
        }

        const openGames = ((await store.findOpenGamesByUser?.(userId)) || []).filter(g => g.mode === 'online');
        if (openGames.length > 0) {
          const hasActive = openGames.some(g => g.status === 'active');
          return ack({
            error: hasActive
              ? 'Finish or leave your active match before joining another room'
              : 'Leave your waiting room before joining another match'
          });
        }

        const matching = await store.findWaitingGameByCode(code);
        if (!matching) return ack({ error: 'Room is unavailable' });
        const player2 = await getPlayerInfo();
        const game = await store.runGameTransaction(matching.id, async (current, tx) => {
          if (!current || current.status !== 'waiting' || current.player1Id === userId) {
            throw new Error('Room is unavailable');
          }
          const next = {
            ...current,
            player2Id: userId,
            players: { ...(current.players || {}), 2: player2 },
            status: 'active',
            updatedAt: new Date()
          };
          tx.updateGame(next);
          return next;
        });
        clearDisconnectTimer(game.id, 1);
        socket.join(game.id);
        socket.data.gameId = game.id;
        supersedeOlderTabs(userId, game.id, socket);
        const payload = { game: publicGame(game) };
        ack({ ...payload, player: 2 });
        io.to(game.id).emit('game:state', payload);
        if (!hasActiveSocketInRoom(game.player1Id, game.id)) {
          startActiveDisconnectTimer(game.id, 1);
          io.to(game.id).emit('room:presence', getPresencePayload(game.id));
        }
      } catch (error) {
        ack({ error: error.message || 'Could not join that room' });
      }
    });

    socket.on('room:rejoin', async ({ gameId } = {}, ack = () => { }) => {
      try {
        const cleanId = String(gameId || '');
        if (!cleanId) return ack({ error: 'Invalid room' });
        const game = await store.getGame(cleanId);
        if (!game || game.mode !== 'online') {
          clearAllTimersForGame(cleanId);
          return ack({ error: 'Match no longer exists' });
        }
        const seat = game.player1Id === userId ? 1 : game.player2Id === userId ? 2 : null;
        if (!seat) {
          return ack({ error: 'You are not a player in this match' });
        }
        supersedeOlderTabs(userId, game.id, socket);
        socket.join(game.id);
        socket.data.gameId = game.id;
        clearDisconnectTimer(game.id, seat);
        io.to(game.id).emit('room:presence', getPresencePayload(game.id));
        const rematch = rematchState.get(game.id);
        ack({
          ok: true,
          game: publicGame(game),
          player: seat,
          presence: getPresencePayload(game.id),
          rematch: rematch ? { votes: [...rematch.votes], expiresAt: rematch.expiresAt } : null
        });
      } catch (error) {
        ack({ error: error.message || 'Could not rejoin match' });
      }
    });

    socket.on('room:leave', async ({ gameId } = {}, ack = () => { }) => {
      try {
        const cleanId = String(gameId || socket.data.gameId || '');
        if (!cleanId) return ack({ ok: true });
        const game = await store.getGame(cleanId);
        socket.leave(cleanId);
        if (socket.data.gameId === cleanId) socket.data.gameId = null;
        if (!game) {
          clearAllTimersForGame(cleanId);
          return ack({ ok: true });
        }

        const seat = game.player1Id === userId ? 1 : game.player2Id === userId ? 2 : null;
        if (!seat) return ack({ ok: true });

        if (game.status === 'waiting' && seat === 1) {
          clearAllTimersForGame(cleanId);
          await store.deleteGame(cleanId);
          return ack({ ok: true, cancelled: true });
        }
        if (game.status === 'active') {
          const updated = await forfeitGame(cleanId, seat, 'resign');
          return ack({ ok: true, game: updated ? publicGame(updated) : null });
        }
        if (game.status === 'finished') {
          cancelRematch(cleanId, 'left');
        }
        ack({ ok: true });
      } catch (error) {
        ack({ error: error.message || 'Could not leave room' });
      }
    });

    socket.on('game:move', async ({ gameId, pit, moveSeq } = {}, ack = () => { }) => {
      try {
        const cleanId = String(gameId || '');
        if (!socket.rooms.has(cleanId)) {
          return ack({ error: 'This tab is no longer active for this match' });
        }
        if (!Number.isInteger(pit)) return ack({ error: 'Select a valid pit' });
        if (!Number.isInteger(moveSeq)) return ack({ error: 'Move sequence is required' });

        const outcome = await store.runGameTransaction(cleanId, async (current, tx) => {
          if (!current || current.mode !== 'online' || current.status !== 'active') {
            clearAllTimersForGame(cleanId);
            throw new Error('Game is unavailable');
          }
          if (moveSeq !== (current.moveSeq || 0)) {
            throw new Error('Move is out of date');
          }
          const expectedPlayerId = current.state.currentPlayer === 1 ? current.player1Id : current.player2Id;
          if (expectedPlayerId !== userId) throw new Error('It is not your turn');
          const player = current.state.currentPlayer;
          const { state: nextGameState, chainCapped, maxPliesReached } = playMoveWithFrames(current.state, pit, player);
          const status = nextGameState.status === 'finished' ? 'finished' : 'active';
          const nextMoveSeq = (current.moveSeq || 0) + 1;
          const winner = status === 'finished'
            ? (nextGameState.scores[1] === nextGameState.scores[2]
              ? 0
              : nextGameState.scores[1] > nextGameState.scores[2] ? 1 : 2)
            : null;
          const next = {
            ...current,
            state: nextGameState,
            status,
            winner,
            endReason: status === 'finished' ? (maxPliesReached ? 'max_plies' : 'completed') : null,
            awarded: status === 'finished' ? true : null,
            moveSeq: nextMoveSeq,
            updatedAt: new Date()
          };
          if (status === 'finished') {
            tx.awardPlayers(buildAwards(current, nextGameState));
          }
          tx.updateGame(next);
          return { game: next, move: { pit, player, moveSeq: nextMoveSeq, chainCapped } };
        });

        if (outcome.game.status === 'finished') {
          clearAllTimersForGame(outcome.game.id);
        }

        const payload = {
          game: publicGame(outcome.game),
          move: outcome.move
        };
        io.to(outcome.game.id).emit('game:state', payload);
        ack({ ok: true, ...payload });
      } catch (error) {
        ack({ error: error.message || 'Move failed' });
      }
    });

    socket.on('game:sticker', async ({ gameId, emoji } = {}, ack = () => { }) => {
      try {
        const cleanEmoji = String(emoji || '');
        if (!ALLOWED_STICKERS.has(cleanEmoji)) {
          return ack({ error: 'Unsupported sticker' });
        }
        if (isRateLimited(stickerHits, userId, stickerRateLimit, now())) {
          return ack({ error: 'Sending stickers too fast' });
        }

          const game = await store.getGame(String(gameId || ''));
          if (!game || game.mode !== 'online') return ack({ error: 'Game not found' });
          const seat = game.player1Id === userId ? 1 : game.player2Id === userId ? 2 : null;
          if (!seat) return ack({ error: 'Not a participant' });

          const sender = game.players?.[seat]?.name || socket.data.userName || 'Opponent';
          socket.to(game.id).emit('game:sticker', { emoji: cleanEmoji, player: seat, sender });
          ack({ ok: true });
        } catch (error) {
          ack({ error: error.message || 'Sticker failed' });
        }
      });

    socket.on('game:rematch', async ({ gameId } = {}, ack = () => { }) => {
      try {
        const cleanId = String(gameId || '');
        const game = await store.getGame(cleanId);
        if (!game || game.mode !== 'online' || game.status !== 'finished') {
          return ack({ error: 'Rematch is only available after a match ends' });
        }
        const seat = game.player1Id === userId ? 1 : game.player2Id === userId ? 2 : null;
        if (!seat) return ack({ error: 'Not a participant' });
        const otherSeat = seat === 1 ? 2 : 1;
        const otherId = otherSeat === 1 ? game.player1Id : game.player2Id;
        if (!hasActiveSocketInRoom(otherId, cleanId)) {
          return ack({ error: 'Opponent has left the room' });
        }

        let entry = rematchState.get(cleanId);
        if (!entry) {
          const expiresAt = Date.now() + rematchTtlMs;
          const timer = setTimeout(() => cancelRematch(cleanId, 'expired'), rematchTtlMs);
          timer.unref?.();
          entry = { votes: new Set(), timer, expiresAt };
          rematchState.set(cleanId, entry);
        }
        entry.votes.add(seat);

        if (entry.votes.size < 2) {
          const payload = { votes: [...entry.votes], expiresAt: entry.expiresAt };
          io.to(cleanId).emit('game:rematch_state', payload);
          return ack({ ok: true, ...payload });
        }

        clearTimeout(entry.timer);
        rematchState.delete(cleanId);

        const nextGame = await store.runGameTransaction(cleanId, async (current, tx) => {
          if (!current || current.status !== 'finished') throw new Error('Match cannot restart');
          const nextStarter = (current.starter || 1) === 1 ? 2 : 1;
          const freshState = createGame();
          freshState.currentPlayer = nextStarter;
          const next = {
            ...current,
            status: 'active',
            starter: nextStarter,
            winner: null,
            forfeitBy: null,
            endReason: null,
            moveSeq: 0,
            state: freshState,
            updatedAt: new Date()
          };
          tx.updateGame(next);
          return next;
        });

        const payload = { game: publicGame(nextGame), rematchStarted: true };
        io.to(cleanId).emit('game:state', payload);
        ack({ ok: true, ...payload });
      } catch (error) {
        ack({ error: error.message || 'Rematch failed' });
      }
    });

    socket.on('disconnect', async () => {
      const set = activeSockets.get(userId);
      if (set) {
        set.delete(socket);
        if (set.size === 0) activeSockets.delete(userId);
      }

      const gameId = socket.data.gameId;
      if (!gameId) return;
      if (hasActiveSocketInRoom(userId, gameId)) return;

      try {
        const game = await store.getGame(gameId);
        if (!game || game.mode !== 'online') {
          clearAllTimersForGame(gameId);
          return;
        }
        const seat = game.player1Id === userId ? 1 : game.player2Id === userId ? 2 : null;
        if (!seat) return;

        if (game.status === 'waiting' && seat === 1) {
          clearDisconnectTimer(gameId, 1);
          const waitingTtlMs = Number(process.env.WAITING_ROOM_TTL_MS || store.waitingTtlMs || 15 * 60 * 1000);
          const updatedAtMs = new Date(game.updatedAt || game.createdAt || Date.now()).getTime();
          const remainingTtlMs = Math.max(0, waitingTtlMs - Math.max(0, Date.now() - updatedAtMs));
          const effectiveGraceMs = Math.min(waitingGraceMs, remainingTtlMs);
          if (effectiveGraceMs <= 0) {
            clearAllTimersForGame(gameId);
            await store.deleteGame(gameId);
            return;
          }
          const deadlineMs = Date.now() + effectiveGraceMs;
          const timer = setTimeout(async () => {
            disconnectTimers.delete(`${gameId}:1`);
            try {
              const latest = await store.getGame(gameId);
              if (latest && latest.mode === 'online' && latest.status === 'waiting' && !hasActiveSocketInRoom(latest.player1Id, gameId)) {
                clearAllTimersForGame(gameId);
                await store.deleteGame(gameId);
              }
            } catch {
              // Ignore cleanup errors
            }
          }, effectiveGraceMs);
          timer.unref?.();
          disconnectTimers.set(`${gameId}:1`, { timer, deadlineMs });
          return;
        }

        if (game.status === 'finished') {
          cancelRematch(gameId, 'left');
          return;
        }

        if (game.status === 'active') {
          startActiveDisconnectTimer(gameId, seat);
          io.to(gameId).emit('room:presence', getPresencePayload(gameId));
        }
      } catch {
        // Ignore cleanup errors on shutdown
      }
    });
  });

  function cleanupSockets() {
    clearInterval(rateLimitPruneTimer);
    for (const entry of disconnectTimers.values()) clearTimeout(entry.timer);
    disconnectTimers.clear();
    for (const entry of rematchState.values()) clearTimeout(entry.timer);
    rematchState.clear();
  }
  cleanupSockets.stats = () => ({
    disconnectTimers: disconnectTimers.size,
    rematchTimers: rematchState.size,
    rateLimitKeys: {
      sticker: stickerHits.size,
      roomCreate: roomCreateHits.size,
      roomJoin: roomJoinHits.size
    }
  });
  cleanupSockets.clearForGame = clearAllTimersForGame;
  cleanupSockets.pruneRateLimits = pruneRateLimits;

  return cleanupSockets;
}
