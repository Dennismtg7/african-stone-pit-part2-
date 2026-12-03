import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, MAX_PLIES, playMoveWithFrames } from '@stonepit/game';

test('local Pass & Play applies 200-ply limit sweep and finishes the match', () => {
  const start = createGame();
  start.pits.forEach(p => { p.count = 0; });
  start.pits[12].count = 1;
  start.pits[8].count = 5;
  start.pits[0].count = 2;
  start.pits[4].count = 4;
  start.plies = MAX_PLIES - 2;
  start.currentPlayer = 1;

  // Player 1 local turn -> ply 199 (stays active, hands turn to Player 2)
  const turn1 = playMoveWithFrames(start, 12, start.currentPlayer);
  assert.equal(turn1.state.status, 'active');
  assert.equal(turn1.state.currentPlayer, 2);
  assert.equal(turn1.maxPliesReached, false);

  // Player 2 local turn -> ply 200 (sweeps remaining stones to owners and finishes)
  const turn2 = playMoveWithFrames(turn1.state, 0, turn1.state.currentPlayer);
  assert.equal(turn2.maxPliesReached, true);
  assert.equal(turn2.state.plies, MAX_PLIES);
  assert.equal(turn2.state.status, 'finished');
  assert.ok(turn2.state.pits.every(p => p.count === 0));
  assert.deepEqual(turn2.state.scores, { 1: 6, 2: 6 });
});

test('vs-AI Web Worker finishes cleanly at 200-ply sweep on both AI reply and player closing ply', async () => {
  const originalSelf = globalThis.self;
  const postedMessages = [];
  globalThis.self = {
    postMessage: payload => postedMessages.push(payload)
  };
  try {
    await import('../workers/ai-worker.js');
    assert.equal(typeof globalThis.self.onmessage, 'function');

    // Case 1: Human move puts match at ply 199, AI worker selects Player 2 move at ply 200 -> sweeps & finishes
    const board = createGame();
    board.pits.forEach(p => { p.count = 0; });
    board.pits[12].count = 1;
    board.pits[8].count = 4;
    board.pits[0].count = 3;
    board.pits[4].count = 2;
    board.plies = MAX_PLIES - 2;
    board.currentPlayer = 1;

    const afterHuman = playMoveWithFrames(board, 12, 1);
    assert.equal(afterHuman.state.status, 'active');
    assert.equal(afterHuman.state.currentPlayer, 2);

    postedMessages.length = 0;
    globalThis.self.onmessage({ data: { id: 1, state: afterHuman.state, difficulty: 'medium' } });
    assert.equal(postedMessages.length, 1);
    const aiPit = postedMessages[0].pit;
    assert.ok(Number.isInteger(aiPit));

    const afterAi = playMoveWithFrames(afterHuman.state, aiPit, 2);
    assert.equal(afterAi.maxPliesReached, true);
    assert.equal(afterAi.state.status, 'finished');
    assert.equal(afterAi.state.plies, MAX_PLIES);
    assert.ok(afterAi.state.pits.every(p => p.count === 0));
    assert.equal(afterAi.state.scores[1] + afterAi.state.scores[2], 10);

    // Case 2: Human move hits ply 200 directly -> finished cleanly before requesting another worker move
    const pre200 = createGame();
    pre200.pits.forEach(p => { p.count = 0; });
    pre200.pits[12].count = 1;
    pre200.pits[0].count = 4;
    pre200.plies = MAX_PLIES - 1;
    pre200.currentPlayer = 1;
    const directFinish = playMoveWithFrames(pre200, 12, 1);
    assert.equal(directFinish.maxPliesReached, true);
    assert.equal(directFinish.state.status, 'finished');
    assert.deepEqual(directFinish.state.scores, { 1: 1, 2: 4 });
  } finally {
    if (originalSelf === undefined) delete globalThis.self;
    else globalThis.self = originalSelf;
  }
});
