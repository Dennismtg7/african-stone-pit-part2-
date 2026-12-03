/**
 * Returns row indices and player numbers oriented so `bottomPlayer` is always
 * seated at the bottom of the screen while preserving vertical capture columns.
 */
export function getBoardLayout(bottomPlayer = 1) {
  if (bottomPlayer === 2) {
    return {
      topPlayer: 1,
      bottomPlayer: 2,
      topOuter: [15, 14, 13, 12],
      topInner: [11, 10, 9, 8],
      bottomInner: [7, 6, 5, 4],
      bottomOuter: [3, 2, 1, 0]
    };
  }
  return {
    topPlayer: 2,
    bottomPlayer: 1,
    topOuter: [0, 1, 2, 3],
    topInner: [4, 5, 6, 7],
    bottomInner: [8, 9, 10, 11],
    bottomOuter: [12, 13, 14, 15]
  };
}
