import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chooseAiMove, createGame, getCaptureColumn, MAX_PLIES, PLAYER_PITS, playMove, playMoveWithFrames } from './index.js';

test('new game starts with three stones in every pit', () => {
  const state = createGame();
  assert.equal(state.pits.length, 16);
  assert.ok(state.pits.every(pit => pit.count === 3));
  assert.equal(state.currentPlayer, 1);
});

test('a valid sow transfers stones and changes turns', () => {
  const state = createGame();
  const next = playMove(state, 12);
  assert.equal(state.pits.reduce((sum, pit) => sum + pit.count, 0), 48);
  assert.equal(next.pits.reduce((sum, pit) => sum + pit.count, 0), 48);
  assert.equal(next.currentPlayer, 2);
});

test('animated sow frames resolve to the same state as a regular move', () => {
  const state = createGame();
  const animated = playMoveWithFrames(state, 12);
  assert.deepEqual(animated.state, playMove(state, 12));
  assert.equal(animated.frames[0].type, 'pick');
  assert.deepEqual(animated.frames.filter(frame => frame.type === 'sow').slice(0, 3).map(frame => frame.pit), [13, 14, 15]);
  assert.ok(animated.frames.some(frame => frame.type === 'chain'));
  assert.equal(animated.frames.at(-1).type, 'turn');
});

test('rejects empty pits and pits owned by the other player', () => {
  const state = createGame();
  assert.throws(() => playMove(state, 0), { code: 'INVALID_MOVE' });
  state.pits[12].count = 0;
  assert.throws(() => playMove(state, 12), { code: 'INVALID_MOVE' });
});

test('maps matching inner and outer capture pits', () => {
  assert.deepEqual(getCaptureColumn(8), { inner: 4, outer: 0 });
  assert.deepEqual(getCaptureColumn(4), { inner: 8, outer: 12 });
  assert.equal(getCaptureColumn(0), null);
});

test('captures the matching opponent column when the last stone lands in an empty inner pit', () => {
  const state = createGame();
  for (const index of [0, 4, 8, 12]) state.pits[index].count = 0;
  state.pits[12].count = 7;
  state.pits[0].count = 2;
  state.pits[4].count = 3;
  const next = playMove(state, 12);
  assert.equal(next.pits[0].count, 0);
  assert.equal(next.pits[4].count, 0);
  assert.equal(next.scores[1], 5);
  assert.equal(next.captured[1], 5);
});

test('ends the game and sweeps remaining stones when a side is empty', () => {
  const state = createGame();
  for (let index = 0; index < 8; index++) state.pits[index].count = 0;
  for (let index = 8; index < 16; index++) state.pits[index].count = 0;
  state.pits[4].count = 1;
  state.pits[0].count = 1;
  state.pits[12].count = 7;
  const next = playMove(state, 12);
  assert.equal(next.status, 'finished');
  assert.equal(next.pits.reduce((sum, pit) => sum + pit.count, 0), 0);
});

test('hard AI looks ahead to avoid a strong opponent capture', () => {
  const state = createGame();
  const counts = [3, 3, 0, 3, 3, 3, 0, 3, 4, 4, 1, 5, 4, 0, 1, 5];
  state.pits.forEach((pit, index) => { pit.count = counts[index]; });
  state.scores[1] = 6;
  state.currentPlayer = 2;

  assert.equal(chooseAiMove(state, 'hard'), 7);
});

test('caps endless chain moves gracefully without throwing and keeps stones in place', () => {
  const state = createGame();
  // Known cyclic configuration on Player 2's side (7 stones, period 32): [2, 1, 0, 1, 2, 0, 1, 0] along PLAYER_PITS[2]
  state.pits.forEach(pit => { pit.count = 0; });
  const cycleCounts = [2, 1, 0, 1, 2, 0, 1, 0];
  PLAYER_PITS[2].forEach((pitIndex, i) => { state.pits[pitIndex].count = cycleCounts[i]; });
  // Give Player 1 at least one stone so finishIfEmpty doesn't end the game immediately
  state.pits[12].count = 3;
  state.currentPlayer = 2;

  const next = playMove(state, PLAYER_PITS[2][4], 2);
  assert.equal(next.status, 'active');
  assert.equal(next.currentPlayer, 1);
  assert.equal(next.pits.reduce((sum, pit) => sum + pit.count, 0), 10);

  const animated = playMoveWithFrames(state, PLAYER_PITS[2][4], 2);
  assert.deepEqual(animated.state, next);
  assert.equal(animated.chainCapped, true);
  assert.equal(animated.frames.at(-1).type, 'turn');
});

test('chooseAiMove never causes an error and avoids looping moves when non-looping options exist', () => {
  const state = createGame();
  state.pits.forEach(pit => { pit.count = 0; });
  const cycleCounts = [2, 1, 0, 1, 2, 0, 1, 0];
  PLAYER_PITS[2].forEach((pitIndex, i) => { state.pits[pitIndex].count = cycleCounts[i]; });
  state.pits[12].count = 3;
  state.currentPlayer = 2;

  for (const difficulty of ['easy', 'medium', 'hard']) {
    for (let trial = 0; trial < 20; trial++) {
      const aiPit = chooseAiMove(state, difficulty);
      assert.ok(PLAYER_PITS[2].includes(aiPit));
      assert.notEqual(aiPit, PLAYER_PITS[2][4]);
      const next = playMove(state, aiPit, 2);
      assert.equal(next.currentPlayer, 1);
    }
  }
});

test('does not capture when landing in an empty inner pit whose opponent inner pit is empty', () => {
  const state = createGame();
  state.pits.forEach(pit => { pit.count = 0; });
  state.pits[12].count = 7; // lands on pit 8 (inner)
  state.pits[4].count = 0;  // opponent inner pit is empty
  state.pits[0].count = 5;  // opponent outer pit has stones, must NOT be captured
  const next = playMove(state, 12, 1);
  assert.equal(next.pits[0].count, 5);
  assert.equal(next.scores[1], 0);
  assert.equal(next.captured[1], 0);
});

test('multi-lap sow landing back in the emptied origin inner pit triggers capture', () => {
  const state = createGame();
  state.pits.forEach(pit => { pit.count = 0; });
  state.pits[8].count = 8; // 8 stones around 8-pit loop lands back on pit 8 (now count 1)
  state.pits[4].count = 2;
  state.pits[0].count = 4;
  state.pits[1].count = 1; // keep opponent non-empty so sweep doesn't end game
  const next = playMove(state, 8, 1);
  assert.equal(next.pits[4].count, 0);
  assert.equal(next.pits[0].count, 0);
  assert.equal(next.captured[1], 6);
  assert.equal(next.scores[1], 6);
  assert.equal(next.status, 'active');
});

test('does not mutate the input game state on playMove or playMoveWithFrames', () => {
  const state = createGame();
  const snapshot = structuredClone(state);
  playMove(state, 12, 1);
  playMoveWithFrames(state, 12, 1);
  assert.deepEqual(state, snapshot);
});

test('README worked chain and capture example matches playMoveWithFrames output', () => {
  const readmeText = fs.readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  assert.equal(readmeText.includes('Pit 16'), false);
  assert.match(readmeText, /200-ply/);

  const state = createGame();
  state.pits.forEach(pit => { pit.count = 0; });
  state.pits[12].count = 2;
  state.pits[14].count = 1;
  state.pits[7].count = 3;
  state.pits[3].count = 2;
  state.pits[4].count = 1;

  const outcome = playMoveWithFrames(state, 12, 1);
  assert.deepEqual(
    outcome.frames.map(frame => `${frame.type}@${frame.pit}`),
    ['pick@12', 'sow@13', 'sow@14', 'chain@14', 'pick@14', 'sow@15', 'sow@11', 'capture@11', 'turn@null']
  );
  assert.equal(outcome.state.pits[7].count, 0);
  assert.equal(outcome.state.pits[3].count, 0);
  assert.equal(outcome.state.pits[4].count, 1);
  assert.deepEqual(outcome.state.scores, { 1: 5, 2: 0 });
  assert.deepEqual(outcome.state.captured, { 1: 5, 2: 0 });
  assert.equal(outcome.state.currentPlayer, 2);
  assert.equal(outcome.state.status, 'active');
});

test('maximum-ply limit sweeps remaining stones to owners and finishes the game', () => {
  const state = createGame();
  state.pits.forEach(pit => { pit.count = 0; });
  state.pits[12].count = 1;
  state.pits[8].count = 4;
  state.pits[0].count = 2;
  state.pits[4].count = 3;
  state.plies = MAX_PLIES - 2;
  state.currentPlayer = 1;

  // Ply MAX_PLIES - 1 stays active
  const mid = playMove(state, 12, 1);
  assert.equal(mid.plies, MAX_PLIES - 1);
  assert.equal(mid.status, 'active');
  assert.equal(mid.currentPlayer, 2);

  // Ply MAX_PLIES sweeps stones on both sides to their owners and finishes
  const finalOutcome = playMoveWithFrames(mid, 0, 2);
  assert.equal(finalOutcome.maxPliesReached, true);
  assert.equal(finalOutcome.state.plies, MAX_PLIES);
  assert.equal(finalOutcome.state.status, 'finished');
  assert.ok(finalOutcome.state.pits.every(pit => pit.count === 0));
  assert.deepEqual(finalOutcome.state.scores, { 1: 5, 2: 5 });
});
