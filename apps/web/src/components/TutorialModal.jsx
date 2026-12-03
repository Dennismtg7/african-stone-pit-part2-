import { useEffect, useRef, useState } from 'react';
import { createGame, playMoveWithFrames } from '@stonepit/game';

function makeTutorialStepState(counts, scores = { 1: 0, 2: 0 }) {
  const state = createGame();
  state.pits.forEach((pit, idx) => {
    pit.count = counts[idx] ?? 0;
  });
  state.scores = { ...scores };
  state.currentPlayer = 1;
  return state;
}

const TUTORIAL_STEPS = [
  {
    id: 'sow',
    title: '1. Sow on Your Side',
    instruction: 'You control the bottom 8 pits. Tap Pit 13 to pick up its 2 stones and drop them counter-clockwise along your rows.',
    targetPit: 12,
    hint: 'Outer row sows left-to-right; inner row sows right-to-left.',
    buildState: () => makeTutorialStepState([2, 2, 2, 2, 2, 2, 2, 2, 0, 0, 0, 0, 2, 0, 0, 1])
  },
  {
    id: 'chain',
    title: '2. Chain (Relay) Moves',
    instruction: 'When your last stone lands in a pit that ALREADY has stones, you pick up all stones there and keep sowing! Tap Pit 13 to trigger a chain.',
    targetPit: 12,
    hint: 'Pit 13 has 2 stones → lands in Pit 15 (which already has 1 stone) → chains into Pit 8!',
    buildState: () => makeTutorialStepState([2, 2, 2, 2, 0, 2, 2, 2, 0, 0, 0, 0, 2, 0, 1, 0])
  },
  {
    id: 'capture',
    title: '3. Capture Opponent Columns',
    instruction: 'If your last stone lands in an EMPTY inner pit and the opponent pit directly across has stones, you steal their entire column! Tap Pit 13.',
    targetPit: 12,
    hint: 'Pit 13 sows 4 stones into empty inner Pit 9, capturing opponent pits 5 (inner) and 1 (outer)!',
    buildState: () => makeTutorialStepState([0, 4, 2, 2, 0, 3, 2, 2, 0, 0, 0, 0, 4, 0, 0, 0])
  },
  {
    id: 'end',
    title: '4. Turn End & Winning',
    instruction: 'Landing in an empty outer pit ends your turn. Empty all pits on either side to sweep remaining stones and win! Tap Pit 14 to finish.',
    targetPit: 13,
    hint: '256-chain cap ends endless loops cleanly; matches reaching 200 plies sweep stones to owners and finish.',
    buildState: () => makeTutorialStepState([0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 0, 0, 1, 0, 0], { 1: 18, 2: 14 })
  }
];

export function TutorialModal({ open, onClose, onWatchDemo }) {
  const [stepIndex, setStepIndex] = useState(0);
  const [board, setBoard] = useState(() => TUTORIAL_STEPS[0].buildState());
  const [activePit, setActivePit] = useState(null);
  const [completed, setCompleted] = useState(false);
  const [busy, setBusy] = useState(false);
  const animRef = useRef(0);

  const step = TUTORIAL_STEPS[stepIndex];

  useEffect(() => {
    if (!open) return;
    animRef.current++;
    setBusy(false);
    setActivePit(null);
    setCompleted(false);
    setBoard(TUTORIAL_STEPS[stepIndex].buildState());
  }, [open, stepIndex]);

  if (!open) return null;

  async function runStepMove() {
    if (busy || completed) return;
    const run = ++animRef.current;
    setBusy(true);
    const startState = step.buildState();
    const { state: finalState, frames } = playMoveWithFrames(startState, step.targetPit, 1);
    for (const frame of frames) {
      if (animRef.current !== run) return;
      setBoard(frame.state);
      setActivePit(frame.pit);
      await new Promise(resolve => setTimeout(resolve, frame.type === 'capture' ? 480 : 220));
    }
    if (animRef.current === run) {
      setBoard(finalState);
      setActivePit(null);
      setCompleted(true);
      setBusy(false);
    }
  }

  function renderMiniRow(indices, isPlayerSide) {
    return (
      <div className="tutorial-row">
        {indices.map(index => {
          const count = board.pits[index].count;
          const isTarget = isPlayerSide && !completed && index === step.targetPit;
          const isLit = activePit === index;
          return (
            <button
              key={index}
              type="button"
              disabled={!isTarget || busy}
              onClick={runStepMove}
              className={`tutorial-pit${isTarget ? ' target' : ''}${isLit ? ' lit' : ''}`}
              aria-label={`Tutorial pit ${index + 1}, ${count} stones`}
            >
              <span>{count}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="tutorial-title">
      <div className="panel modal-card tutorial-modal">
        <div className="modal-head">
          <span className="eyebrow">INTERACTIVE TUTORIAL · STEP {stepIndex + 1} OF {TUTORIAL_STEPS.length}</span>
          <button type="button" className="text-button" onClick={onClose}>Skip ✕</button>
        </div>

        <h2 id="tutorial-title">{step.title}</h2>
        <p className="tutorial-copy">{step.instruction}</p>

        <div className="tutorial-board">
          <div className="tutorial-side-lbl">Opponent Side</div>
          {renderMiniRow([0, 1, 2, 3], false)}
          {renderMiniRow([4, 5, 6, 7], false)}
          <div className="tutorial-divider" />
          {renderMiniRow([8, 9, 10, 11], true)}
          {renderMiniRow([12, 13, 14, 15], true)}
          <div className="tutorial-side-lbl">Your Side · Score: {board.scores[1]}</div>
        </div>

        <p className="tutorial-hint">
          {completed ? `✓ Done! ${step.hint}` : `💡 ${step.hint}`}
        </p>

        <div className="modal-actions">
          {!completed ? (
            <button type="button" className="secondary" disabled={busy} onClick={runStepMove}>
              {busy ? 'Playing…' : '▶ Play This Step'}
            </button>
          ) : (
            <button type="button" className="secondary" onClick={() => { setCompleted(false); setBoard(step.buildState()); }}>
              ↻ Replay Step
            </button>
          )}
          {stepIndex < TUTORIAL_STEPS.length - 1 ? (
            <button type="button" className="primary" onClick={() => setStepIndex(i => i + 1)}>
              Next Step →
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              onClick={() => {
                onClose();
                if (onWatchDemo) onWatchDemo();
              }}
            >
              🎬 Watch Full Demo
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
