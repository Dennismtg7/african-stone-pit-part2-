import { randomUUID } from 'node:crypto';
import { chooseAiMove, createGame, playMove } from '@stonepit/game';

export function buildAwards(game, state, winnerOverride = null) {
  const isDraw = !winnerOverride && state.scores[1] === state.scores[2];
  const participants = game.mode === 'ai'
    ? [[1, game.player1Id]]
    : [[1, game.player1Id], [2, game.player2Id]].filter(([, id]) => Boolean(id));

  return participants.map(([player, userId]) => {
    const opponent = player === 1 ? 2 : 1;
    const won = winnerOverride
      ? winnerOverride === player
      : (!isDraw && state.scores[player] > state.scores[opponent]);
    return {
      userId,
      won,
      draw: isDraw,
      captured: state.captured[player] || 0
    };
  });
}

export function publicGame(data) {
  return {
    id: data.id,
    mode: data.mode,
    status: data.status,
    roomCode: data.roomCode || null,
    players: data.players || null,
    moveSeq: data.moveSeq || 0,
    starter: data.starter || 1,
    winner: data.winner ?? null,
    forfeitBy: data.forfeitBy ?? null,
    endReason: data.endReason ?? null,
    awarded: data.awarded ?? null,
    state: data.state
  };
}

export function installGameRoutes(app, { store, authService }) {
  app.post('/api/games', authService.requireAuth, async (req, res, next) => {
    try {
      const difficulty = ['easy', 'medium', 'hard'].includes(req.body?.difficulty)
        ? req.body.difficulty
        : 'easy';
      const id = randomUUID();
      const game = await store.createGame(id, {
        mode: 'ai',
        status: 'active',
        difficulty,
        player1Id: req.userId,
        player2Id: null,
        roomCode: null,
        moveSeq: 0,
        starter: 1,
        state: createGame(),
        createdAt: new Date(),
        updatedAt: new Date()
      });
      res.status(201).json({ game: publicGame(game) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/games/:id/moves', authService.requireAuth, async (req, res, next) => {
    try {
      if (!Number.isInteger(req.body?.pit)) {
        return res.status(400).json({ error: 'Select a valid pit' });
      }
      const result = await store.runGameTransaction(req.params.id, async (game, tx) => {
        if (!game || game.mode !== 'ai' || game.player1Id !== req.userId) {
          throw Object.assign(new Error('Game not found'), { status: 404 });
        }
        if (game.status !== 'active') {
          throw Object.assign(new Error('This game has already ended'), { status: 409 });
        }

        const moves = [{ pit: req.body.pit, player: 1 }];
        let state = playMove(game.state, req.body.pit, 1);
        if (state.status !== 'finished') {
          const aiPit = chooseAiMove(state, game.difficulty || 'easy');
          if (aiPit !== null) {
            moves.push({ pit: aiPit, player: 2 });
            state = playMove(state, aiPit, 2);
          }
        }
        const status = state.status === 'finished' ? 'finished' : 'active';
        const nextGame = {
          ...game,
          state,
          status,
          moveSeq: (game.moveSeq || 0) + moves.length,
          updatedAt: new Date()
        };
        if (status === 'finished') {
          tx.awardPlayers(buildAwards(game, state));
        }
        tx.updateGame(nextGame);
        return { game: publicGame(nextGame), moves };
      });
      res.json(result);
    } catch (error) {
      if (error.code === 'INVALID_MOVE') return res.status(400).json({ error: error.message });
      if (error.status) return res.status(error.status).json({ error: error.message });
      next(error);
    }
  });
}
