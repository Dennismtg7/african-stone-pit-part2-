import { useEffect, useMemo, useState } from 'react';
import { PLAYER_PITS } from '@stonepit/game';
import { PRESET_STICKERS } from '../constants.js';
import { getBestHintMove, previewMove } from '../services/movePreview.js';
import { getBoardLayout } from '../utils/boardLayout.js';
import { SettingsPanel } from './SettingsPanel.jsx';
import { Toast } from './Toast.jsx';

function shouldRequireConfirm(confirmSetting) {
  if (confirmSetting === 'on') return true;
  if (confirmSetting === 'off') return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(pointer: coarse)').matches;
  }
  return false;
}

function PitRow({
  indices,
  game,
  playable,
  owned,
  busy,
  animatedPit,
  preview,
  selectedPit,
  hintPit,
  onPitActivate,
  onPitHover
}) {
  return (
    <div className="pit-row">
      {indices.map(index => {
        const count = game.pits[index].count;
        const active = playable && owned.includes(index) && count > 0 && game.status === 'active' && !busy;
        const animationType = animatedPit?.pit === index ? animatedPit.type : '';
        const isOrigin = preview?.originPit === index || selectedPit === index;
        const isPath = preview?.visitedPits.includes(index) && preview.landingPit !== index;
        const isLanding = preview?.landingPit === index;
        const isCaptureTarget = preview?.capturedColumn &&
          (preview.capturedColumn.inner === index || preview.capturedColumn.outer === index);
        const isHint = hintPit === index;

        const classes = [
          'pit',
          active && 'pit-active',
          animationType && `pit-sowing pit-${animationType}`,
          isOrigin && 'pit-preview-origin',
          isPath && 'pit-preview-path',
          isLanding && 'pit-preview-landing',
          isCaptureTarget && 'pit-preview-capture',
          isHint && 'pit-hint'
        ].filter(Boolean).join(' ');

        return (
          <button
            key={index}
            type="button"
            data-pit={index}
            aria-label={`Pit ${index + 1}, ${count} stones${isLanding ? ', projected landing pit' : ''}${isCaptureTarget ? ', projected capture target' : ''}${isHint ? ', recommended hint' : ''}`}
            aria-pressed={selectedPit === index}
            className={classes}
            onClick={() => active && onPitActivate(index)}
            onMouseEnter={() => active && onPitHover(index)}
            onMouseLeave={() => onPitHover(null)}
            onFocus={() => active && onPitHover(index)}
            onBlur={() => onPitHover(null)}
            disabled={!active}
          >
            <span className="pit-badges">
              {isLanding && <em className="pit-badge landing-badge" aria-hidden="true">END</em>}
              {isCaptureTarget && <em className="pit-badge capture-badge" aria-hidden="true">STEAL</em>}
              {isHint && !isLanding && <em className="pit-badge hint-badge" aria-hidden="true">HINT</em>}
            </span>
            <span className="stones" aria-hidden="true">
              {Array.from({ length: Math.min(count, 12) }, (_, n) => (
                <i key={n} className={`stone stone-${index % 4}`} />
              ))}
              {count > 12 && <small>+{count - 12}</small>}
            </span>
            <b>{count}</b>
          </button>
        );
      })}
    </div>
  );
}

export function GameScreen({
  game,
  gameMode,
  player,
  players,
  user,
  settings,
  busy,
  canUndo,
  animatedPit,
  demoCaption,
  stickerFeed,
  opponentDeadlineMs,
  rematchState,
  supersededMessage,
  matchOutcome,
  notice,
  onUpdateSettings,
  onMove,
  onUndo,
  onStartDemo,
  onOpenTutorial,
  onSendSticker,
  onRematch,
  onExit,
  onAgain
}) {
  const [hoveredPit, setHoveredPit] = useState(null);
  const [selectedPit, setSelectedPit] = useState(null);
  const [hintInfo, setHintInfo] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(null);

  const currentPlayer = game.currentPlayer;
  const owned = PLAYER_PITS[currentPlayer];
  const isDemo = gameMode === 'demo';
  const isYourTurn = !isDemo && !supersededMessage && (gameMode === 'local' || (gameMode === 'online' ? player === currentPlayer : currentPlayer === 1));
  const perspective = gameMode === 'online' ? player : 1;
  const layout = getBoardLayout(perspective);
  const confirmOnTap = shouldRequireConfirm(settings.confirmMoves);

  useEffect(() => {
    setHoveredPit(null);
    setSelectedPit(null);
    setHintInfo(null);
  }, [game.currentPlayer, game.status, gameMode, busy]);

  useEffect(() => {
    if (!opponentDeadlineMs) {
      setSecondsLeft(null);
      return undefined;
    }
    const update = () => {
      const remaining = Math.max(0, Math.ceil((opponentDeadlineMs - Date.now()) / 1000));
      setSecondsLeft(remaining);
    };
    update();
    const timer = setInterval(update, 500);
    return () => clearInterval(timer);
  }, [opponentDeadlineMs]);

  const activePreviewPit = selectedPit ?? hoveredPit ?? hintInfo?.pit ?? null;
  const preview = useMemo(() => {
    if (activePreviewPit === null || busy || game.status !== 'active' || isDemo) return null;
    return previewMove(game, activePreviewPit, currentPlayer);
  }, [activePreviewPit, busy, game, currentPlayer, isDemo]);

  const playerNames = {
    1: gameMode === 'online'
      ? (players?.[1]?.name || (player === 1 ? user.name : 'Player 1'))
      : gameMode === 'local' ? 'Player 1' : user.name,
    2: gameMode === 'ai'
      ? 'AI'
      : gameMode === 'demo'
        ? 'Demo Opponent'
        : gameMode === 'online'
          ? (players?.[2]?.name || (player === 2 ? user.name : 'Opponent'))
          : 'Player 2'
  };

  const playerAvatars = {
    1: gameMode === 'online'
      ? (players?.[1]?.avatar || (player === 1 ? user.avatar : '👤'))
      : gameMode === 'local' ? '👤' : user.avatar,
    2: gameMode === 'ai' || gameMode === 'demo'
      ? '🤖'
      : gameMode === 'online'
        ? (players?.[2]?.avatar || (player === 2 ? user.avatar : '👤'))
        : '👤'
  };

  const topName = playerNames[layout.topPlayer];
  const bottomName = playerNames[layout.bottomPlayer];
  const topAvatar = playerAvatars[layout.topPlayer];
  const bottomAvatar = playerAvatars[layout.bottomPlayer];

  const winnerPlayer = matchOutcome?.winner === 1 || matchOutcome?.winner === 2
    ? matchOutcome.winner
    : matchOutcome?.winner === 0
      ? null
      : game.scores[1] === game.scores[2]
        ? null
        : game.scores[1] > game.scores[2] ? 1 : 2;
  const winnerName = winnerPlayer ? playerNames[winnerPlayer] : null;
  const youPerspectiveWon = winnerPlayer !== null && winnerPlayer === perspective;

  const turnText = isDemo
    ? (demoCaption || 'Demo Move playing…')
    : game.status === 'finished'
      ? 'Game finished'
      : gameMode === 'local'
        ? `Player ${currentPlayer} — pick a pit`
        : isYourTurn
          ? (selectedPit !== null ? `Pit ${selectedPit + 1} selected — tap again to sow` : 'Your turn — pick a pit')
          : 'Opponent’s turn…';

  const topPlayable = gameMode === 'local'
    ? currentPlayer === layout.topPlayer
    : isYourTurn && currentPlayer === layout.topPlayer;
  const bottomPlayable = gameMode === 'local'
    ? currentPlayer === layout.bottomPlayer
    : isYourTurn && currentPlayer === layout.bottomPlayer;

  function handlePitActivate(pit) {
    if (busy || isDemo || game.status !== 'active') return;
    if (confirmOnTap && selectedPit !== pit) {
      setSelectedPit(pit);
      return;
    }
    setSelectedPit(null);
    setHoveredPit(null);
    onMove(pit);
  }

  function handleRequestHint() {
    if (busy || isDemo || gameMode === 'online' || game.status !== 'active') return;
    const best = getBestHintMove(game, currentPlayer);
    if (best) {
      setHintInfo(best);
      setSelectedPit(confirmOnTap ? best.pit : null);
    }
  }

  function handleLeaveClick() {
    if (gameMode === 'online' && game.status === 'active') {
      setConfirmLeave(true);
      return;
    }
    onExit();
  }

  const rootClasses = [
    'game-page',
    `theme-${settings.skin}`,
    settings.colorBlindSafe && 'cb-safe',
    settings.reducedMotion && 'reduce-motion'
  ].filter(Boolean).join(' ');

  let resultHeadline = '🤝 It’s a Draw!';
  if (winnerPlayer) {
    if (gameMode === 'local') resultHeadline = `🏆 ${winnerName} Wins!`;
    else if (youPerspectiveWon) resultHeadline = '🏆 You Win!';
    else resultHeadline = `😔 ${winnerName} Wins`;
  }

  const forfeitNote = matchOutcome?.endReason === 'resign'
    ? `${playerNames[matchOutcome.forfeitBy]} left the match (forfeit).`
    : matchOutcome?.endReason === 'disconnect_timeout'
      ? `${playerNames[matchOutcome.forfeitBy]} did not reconnect in time (forfeit).`
      : matchOutcome?.endReason === 'abandoned'
        ? 'Both players disconnected — match abandoned with no forfeit awarded.'
        : matchOutcome?.endReason === 'max_plies'
          ? '200-ply move limit reached — remaining stones swept to owners.'
          : null;

  const forfeitEnd = ['resign', 'disconnect_timeout', 'abandoned'].includes(matchOutcome?.endReason);
  const hasVotedRematch = Boolean(rematchState?.votes?.includes(player));
  const opponentVotedRematch = Boolean(rematchState?.votes?.includes(player === 1 ? 2 : 1));

  return (
    <main className={rootClasses}>
      <header className="game-title">
        <h1>AFRICAN <span>🪨</span> STONE PIT</h1>
        <p>
          {isDemo
            ? 'DEMO MOVE MODE · WATCH & LEARN'
            : gameMode === 'ai'
              ? 'PRACTICE VS AI (LOCAL-ONLY)'
              : 'CHAIN CAPTURE GAME · BY MTG7'}
        </p>
      </header>

      {supersededMessage && (
        <div className="presence-banner" role="alert">
          ⚠️ {supersededMessage}
        </div>
      )}

      {secondsLeft !== null && game.status === 'active' && (
        <div className="presence-banner" role="alert">
          ⚠️ Opponent disconnected — forfeit win in <strong>{secondsLeft}s</strong>
        </div>
      )}

      {confirmLeave && (
        <div className="panel confirm-leave-bar" role="alertdialog" aria-label="Confirm leaving match">
          <span>Leaving an active online match counts as a forfeit. Leave now?</span>
          <div className="confirm-leave-actions">
            <button type="button" className="secondary" onClick={() => setConfirmLeave(false)}>Cancel</button>
            <button type="button" className="primary" onClick={() => { setConfirmLeave(false); onExit(); }}>Confirm Leave</button>
          </div>
        </div>
      )}

      <div className="turn-bar">
        <div className={`turn-player ${currentPlayer === layout.bottomPlayer ? 'turn-active' : ''}`}>
          <i aria-hidden="true" /><span>{bottomName}</span>
        </div>
        <div className="turn-message" role="status" aria-live="polite">{turnText}</div>
        <div className={`turn-player turn-player-two ${currentPlayer === layout.topPlayer ? 'turn-active' : ''}`}>
          <i aria-hidden="true" /><span>{topName}</span>
        </div>
      </div>

      <div className="preview-bar" role="status" aria-live="polite">
        {preview ? (
          <span>
            <strong>Pit {preview.originPit + 1}</strong> → lands on <strong>Pit {preview.landingPit + 1}</strong>
            {preview.chainCount > 0 ? ` · ⛓ ${preview.chainCount} chain${preview.chainCount > 1 ? 's' : ''}` : ''}
            {preview.capturedCount > 0 ? ` · 🎯 steals ${preview.capturedCount} stones!` : ' · turn ends'}
          </span>
        ) : (
          <span className="muted">
            {isDemo
              ? 'Watch how relay chains and inner-column captures work.'
              : confirmOnTap
                ? 'Tap a glowing pit to preview its landing; tap again to play.'
                : 'Hover or focus a pit to preview landing & captures.'}
          </span>
        )}
      </div>

      <section className="board" aria-label="Stone Pit game board" data-perspective={perspective}>
        <div className={`board-side board-top ${currentPlayer === layout.topPlayer && game.status === 'active' ? 'side-active' : ''}`}>
          <span aria-hidden="true">▲</span> {topName} <small>· 8 HOLES</small>
        </div>
        <PitRow indices={layout.topOuter} game={game} playable={topPlayable} owned={owned} busy={busy} animatedPit={animatedPit} preview={preview} selectedPit={selectedPit} hintPit={hintInfo?.pit ?? null} onPitActivate={handlePitActivate} onPitHover={setHoveredPit} />
        <PitRow indices={layout.topInner} game={game} playable={topPlayable} owned={owned} busy={busy} animatedPit={animatedPit} preview={preview} selectedPit={selectedPit} hintPit={hintInfo?.pit ?? null} onPitActivate={handlePitActivate} onPitHover={setHoveredPit} />
        <div className="board-middle" aria-hidden="true" />
        <PitRow indices={layout.bottomInner} game={game} playable={bottomPlayable} owned={owned} busy={busy} animatedPit={animatedPit} preview={preview} selectedPit={selectedPit} hintPit={hintInfo?.pit ?? null} onPitActivate={handlePitActivate} onPitHover={setHoveredPit} />
        <PitRow indices={layout.bottomOuter} game={game} playable={bottomPlayable} owned={owned} busy={busy} animatedPit={animatedPit} preview={preview} selectedPit={selectedPit} hintPit={hintInfo?.pit ?? null} onPitActivate={handlePitActivate} onPitHover={setHoveredPit} />
        <div className={`board-side board-bottom ${currentPlayer === layout.bottomPlayer && game.status === 'active' ? 'side-active' : ''}`}>
          <span aria-hidden="true">▼</span> {bottomName} <small>· 8 HOLES</small>
        </div>
      </section>

      <div className="scoreboard">
        <div className={`score score-two ${currentPlayer === layout.topPlayer ? 'active-score' : ''}`}>
          <span>{topAvatar}</span><small>{topName}</small><strong>{game.scores[layout.topPlayer]}</strong>
        </div>
        <div className={`score score-one ${currentPlayer === layout.bottomPlayer ? 'active-score' : ''}`}>
          <span>{bottomAvatar}</span><small>{bottomName}</small><strong>{game.scores[layout.bottomPlayer]}</strong>
        </div>
      </div>

      <div className="game-actions">
        <button type="button" className="secondary" onClick={handleLeaveClick}>◀ MENU</button>
        {gameMode !== 'online' && gameMode !== 'demo' && (
          <>
            <button type="button" className="secondary" disabled={!canUndo || busy} onClick={onUndo}>↶ UNDO</button>
            <button type="button" className="secondary" disabled={busy || game.status !== 'active'} onClick={handleRequestHint}>💡 HINT</button>
          </>
        )}
        <button type="button" className="secondary" onClick={() => setShowSettings(s => !s)}>
          ⚙️ {showSettings ? 'HIDE' : 'SETTINGS'}
        </button>
        {gameMode !== 'demo' && (
          <button type="button" className="primary" onClick={gameMode === 'online' ? handleLeaveClick : onAgain}>
            {gameMode === 'online' ? '◀ LEAVE' : '↻ RESTART'}
          </button>
        )}
      </div>

      {gameMode === 'online' && (
        <section className="panel sticker-bar" aria-label="Preset stickers">
          <div className="sticker-list">
            {PRESET_STICKERS.map(sticker => (
              <button
                key={sticker}
                type="button"
                className="sticker-btn"
                aria-label={`Send sticker ${sticker}`}
                onClick={() => onSendSticker(sticker)}
              >
                {sticker}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="text-button mute-stickers-btn"
            aria-pressed={settings.muteStickers}
            onClick={() => onUpdateSettings({ muteStickers: !settings.muteStickers })}
          >
            {settings.muteStickers ? '🔇 Opponent stickers muted' : '🔔 Mute opponent stickers'}
          </button>
        </section>
      )}

      {stickerFeed.length > 0 && (
        <div className="sticker-feed" aria-live="polite">
          {stickerFeed.map(item => (
            <div key={item.id} className="sticker-pill">
              <span>{item.emoji}</span>
              <small>{item.sender}</small>
            </div>
          ))}
        </div>
      )}

      {showSettings && (
        <SettingsPanel settings={settings} onUpdateSettings={onUpdateSettings} compact />
      )}

      <section className="rule-hint" aria-label="Game rules">
        <div className="rule-hint-head">
          <strong>📜 How to Play</strong>
          <div className="rule-hint-actions">
            <button type="button" className="text-button" onClick={onOpenTutorial}>🎓 Tutorial</button>
            <button type="button" className="text-button" disabled={busy} onClick={onStartDemo}>🎬 Demo Move</button>
          </div>
        </div>
        <div>
          <strong>1. Chain:</strong> Landing on a pit with stones picks them up and keeps sowing counter-clockwise.{' '}
          <strong>2. Capture:</strong> Landing in an empty inner pit facing a non-empty opponent inner pit steals their entire column.{' '}
          <strong>3. Turn End &amp; Limits:</strong> Landing in an empty outer pit ends the turn (a 256-chain safety cap stops endless relays cleanly, and matches reaching 200 plies sweep remaining stones to owners).
        </div>
      </section>

      {game.status === 'finished' && winnerPlayer && (
        <div className="game-celebration" aria-hidden="true">
          {Array.from({ length: 28 }, (_, index) => (
            <i
              key={index}
              style={{
                left: `${(index * 37) % 100}%`,
                animationDelay: `${(index % 6) * 0.17}s`,
                '--confetti-duration': `${1.6 + (index % 4) * 0.28}s`,
                background: ['#ffc94d', '#4fd8c4', '#c8372d', '#1f8a55'][index % 4]
              }}
            />
          ))}
        </div>
      )}

      {game.status === 'finished' && (
        <div className="game-over panel" role="region" aria-label="Match result">
          <h2>{resultHeadline}</h2>
          {forfeitNote && (
            <p className="muted">
              {forfeitNote}
              {forfeitEnd && matchOutcome?.awarded === false ? ' No ranked points or coins awarded for early forfeit.' : ''}
            </p>
          )}
          <p className="result-scores">
            <strong>{playerNames[1]}: {game.scores[1]} pts</strong> (captured {game.captured[1]}) ·{' '}
            <strong>{playerNames[2]}: {game.scores[2]} pts</strong> (captured {game.captured[2]})
          </p>
          <p className="muted small">
            {gameMode === 'ai'
              ? 'Practice match — saved to local Practice vs AI stats only.'
              : gameMode === 'online'
                ? (opponentVotedRematch && !hasVotedRematch
                  ? 'Opponent wants a rematch! Click Rematch to swap sides and play.'
                  : hasVotedRematch
                    ? 'Waiting for opponent to accept rematch…'
                    : 'Online ranked match completed.')
                : 'Local Pass & Play match completed.'}
          </p>
          {user?.isGuest && (
            <p className="muted small guest-save-note">
              Sign in to save progress and leaderboard rank.
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="secondary" onClick={onExit}>◀ Back to Menu</button>
            {gameMode === 'online' ? (
              <button
                type="button"
                className="primary"
                disabled={hasVotedRematch || forfeitEnd}
                onClick={onRematch}
              >
                {hasVotedRematch ? '⏳ Rematch Requested' : opponentVotedRematch ? '✓ Accept Rematch' : '↻ Rematch'}
              </button>
            ) : (
              <button type="button" className="primary" onClick={onAgain}>↻ Play Again</button>
            )}
          </div>
        </div>
      )}

      {notice && <Toast message={notice} />}
    </main>
  );
}
