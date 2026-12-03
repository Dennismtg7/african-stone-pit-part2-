import { randomUUID } from 'node:crypto';
import { createGame, playMove } from '@stonepit/game';
import { buildAwards, publicGame } from '../routes/game-routes.js';

function generateRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

export function installGameSockets(io, { store }) {
  io.on('connection', socket => {
    const userId = socket.data.userId;

    async function getPlayerInfo() {
      const user = await store.getUser(userId);
      return {
        id: userId,
        name: user?.name || socket.data.userName || 'Player',
        avatar: user?.avatar || socket.data.userAvatar || '🦁'
      };
    }

    socket.on('room:create', async (ack = () => {}) => {
      try {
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
          state: createGame(),
          createdAt: new Date(),
          updatedAt: new Date()
        });
        socket.join(game.id);
        ack({ game: publicGame(game), player: 1 });
      } catch (error) {
        console.error('Could not create multiplayer room:', error);
        ack({ error: 'Could not create a game room' });
      }
    });

    socket.on('room:join', async ({ code } = {}, ack = () => {}) => {
      try {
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
        socket.join(game.id);
        const payload = { game: publicGame(game) };
        ack({ ...payload, player: 2 });
        io.to(game.id).emit('game:state', payload);
      } catch (error) {
        ack({ error: error.message || 'Could not join that room' });
      }
    });

    socket.on('game:move', async ({ gameId, pit, moveSeq } = {}, ack = () => {}) => {
      try {
        if (!Number.isInteger(pit)) return ack({ error: 'Select a valid pit' });
        const outcome = await store.runGameTransaction(String(gameId || ''), async (current, tx) => {
          if (!current || current.mode !== 'online' || current.status !== 'active') {
            throw new Error('Game is unavailable');
          }
          if (Number.isInteger(moveSeq) && moveSeq !== (current.moveSeq || 0)) {
            throw new Error('Move is out of date');
          }
          const expectedPlayerId = current.state.currentPlayer === 1 ? current.player1Id : current.player2Id;
          if (expectedPlayerId !== userId) throw new Error('It is not your turn');
          const player = current.state.currentPlayer;
          const previousState = current.state;
          const state = playMove(previousState, pit, player);
          const status = state.status === 'finished' ? 'finished' : 'active';
          const next = {
            ...current,
            state,
            status,
            moveSeq: (current.moveSeq || 0) + 1,
            updatedAt: new Date()
          };
          if (status === 'finished') {
            tx.awardPlayers(buildAwards(current, state));
          }
          tx.updateGame(next);
          return { game: next, move: { pit, player, state: previousState } };
        });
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
  });
}
