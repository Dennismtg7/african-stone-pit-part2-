import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '@stonepit/game';
import { getBestHintMove, previewMove } from './movePreview.js';

test('previewMove reports exact landing pit, chain count, and captured column from playMoveWithFrames', () => {
  const state = createGame();
  for (const index of [0, 4, 8, 12]) state.pits[index].count = 0;
  state.pits[12].count = 7;
  state.pits[0].count = 2;
  state.pits[4].count = 3;

  const preview = previewMove(state, 12, 1);
  assert.equal(preview.originPit, 12);
  assert.equal(preview.landingPit, 8);
  assert.equal(preview.capturedCount, 5);
  assert.deepEqual(preview.capturedColumn, { inner: 4, outer: 0 });
});

test('getBestHintMove recommends a winning or capturing pit', () => {
  const state = createGame();
  state.pits.forEach(pit => { pit.count = 0; });
  state.pits[12].count = 7; // captures 0 and 4
  state.pits[13].count = 1; // no capture
  state.pits[0].count = 4;
  state.pits[4].count = 3;
  state.pits[1].count = 2;

  const hint = getBestHintMove(state, 1);
  assert.equal(hint.pit, 12);
  assert.equal(hint.preview.capturedCount, 7);
});
