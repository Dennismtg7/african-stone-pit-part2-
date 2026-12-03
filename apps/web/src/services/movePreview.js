import { getCaptureColumn, PLAYER_PITS, playMove, playMoveWithFrames } from '@stonepit/game';

/**
 * Computes an exact ghost-landing preview using playMoveWithFrames so previews
 * always match the canonical game rules.
 */
export function previewMove(state, pit, player = state.currentPlayer) {
  if (!state || state.status !== 'active') return null;
  if (!PLAYER_PITS[player]?.includes(pit) || state.pits[pit]?.count < 1) return null;

  const { state: finalState, frames } = playMoveWithFrames(state, pit, player);
  const sowFrames = frames.filter(frame => frame.type === 'sow');
  const chainCount = frames.filter(frame => frame.type === 'chain').length;
  const captureFrame = frames.find(frame => frame.type === 'capture') || null;
  const landingPit = sowFrames.length > 0 ? sowFrames[sowFrames.length - 1].pit : pit;
  const capturedCount = (finalState.captured[player] || 0) - (state.captured[player] || 0);
  const capturedColumn = captureFrame ? getCaptureColumn(captureFrame.pit) : null;

  return {
    originPit: pit,
    landingPit,
    chainCount,
    capturedCount,
    capturedColumn,
    endsGame: finalState.status === 'finished',
    visitedPits: Array.from(new Set(sowFrames.map(frame => frame.pit)))
  };
}

/**
 * Finds the best legal hint move for any player (`1` or `2`) by scoring
 * resulting captures, wins, and chain depth.
 */
export function getBestHintMove(state, player = state.currentPlayer) {
  if (!state || state.status !== 'active') return null;
  const legalPits = PLAYER_PITS[player]?.filter(pit => state.pits[pit].count > 0) || [];
  if (legalPits.length === 0) return null;

  let bestPit = legalPits[0];
  let bestScore = -Infinity;
  const opponent = player === 1 ? 2 : 1;

  for (const pit of legalPits) {
    const result = playMove(state, pit, player);
    const gain = (result.scores[player] || 0) - (state.scores[player] || 0);
    const winBonus = result.status === 'finished' && result.scores[player] > result.scores[opponent] ? 200 : 0;
    let replyPenalty = 0;
    if (result.status !== 'finished') {
      for (const oppPit of PLAYER_PITS[opponent]) {
        if (result.pits[oppPit].count === 0) continue;
        const reply = playMove(result, oppPit, opponent);
        replyPenalty = Math.max(replyPenalty, (reply.scores[opponent] || 0) - (result.scores[opponent] || 0));
      }
    }
    const score = gain * 12 + winBonus - replyPenalty * 6;
    if (score > bestScore) {
      bestScore = score;
      bestPit = pit;
    }
  }

  return {
    pit: bestPit,
    preview: previewMove(state, bestPit, player)
  };
}
