import test from 'node:test';
import assert from 'node:assert/strict';
import { getCaptureColumn } from '@stonepit/game';
import { getBoardLayout } from './boardLayout.js';

test('board layout aligns opposing capture columns in both Player 1 and Player 2 perspectives', () => {
  for (const perspective of [1, 2]) {
    const layout = getBoardLayout(perspective);
    for (let col = 0; col < 4; col++) {
      const bottomInnerPit = layout.bottomInner[col];
      const capture = getCaptureColumn(bottomInnerPit);
      assert.deepEqual(capture, {
        inner: layout.topInner[col],
        outer: layout.topOuter[col]
      });
    }
  }
});
