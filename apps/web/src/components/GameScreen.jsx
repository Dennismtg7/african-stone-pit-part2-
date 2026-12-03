import { PLAYER_PITS } from '@stonepit/game';
import { getBoardLayout } from '../utils/boardLayout.js';
import { AudioControls } from './AudioControls.jsx';
import { Toast } from './Toast.jsx';

function PitRow({ indices, game, playable, owned, busy, animatedPit, onMove }) {
  return (
    <div className="pit-row">
      {indices.map(index => {
        const count = game.pits[index].count;
        const active = playable && owned.includes(index) && count > 0 && game.status === 'active' && !busy;
        const animationType = animatedPit?.pit === index ? animatedPit.type : '';
        return (
          <button
            key={index}
            data-pit={index}
            aria-label={`Pit ${index + 1}, ${count} stones`}
            className={`pit${active ? ' pit-active' : ''}${animationType ? ` pit-sowing pit-${animationType}` : ''}`}
            onClick={() => active && onMove(index)}
            disabled={!active}
          >
            <span className="stones">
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
  skin,
  busy,
  canUndo,
  animatedPit,
  musicTrack,
  soundEnabled,
  notice,
  onAudioChange,
  onMove,
  onUndo,
  onExit,
  onAgain
}) {
  const currentPlayer = game.currentPlayer;
  const owned = PLAYER_PITS[currentPlayer];
  const isYourTurn = gameMode === 'local' || (gameMode === 'online' ? player === currentPlayer : currentPlayer === 1);
  const perspective = gameMode === 'online' ? player : 1;
  const layout = getBoardLayout(perspective);

  const playerNames = {
    1: gameMode === 'online'
      ? (players?.[1]?.name || (player === 1 ? user.name : 'Player 1'))
      : gameMode === 'local' ? 'Player 1' : user.name,
    2: gameMode === 'ai'
      ? 'AI'
      : gameMode === 'online'
        ? (players?.[2]?.name || (player === 2 ? user.name : 'Opponent'))
        : 'Player 2'
  };

  const playerAvatars = {
    1: gameMode === 'online'
      ? (players?.[1]?.avatar || (player === 1 ? user.avatar : '👤'))
      : gameMode === 'local' ? '👤' : user.avatar,
    2: gameMode === 'ai'
      ? '🤖'
      : gameMode === 'online'
        ? (players?.[2]?.avatar || (player === 2 ? user.avatar : '👤'))
        : '👤'
  };

  const topName = playerNames[layout.topPlayer];
  const bottomName = playerNames[layout.bottomPlayer];
  const topAvatar = playerAvatars[layout.topPlayer];
  const bottomAvatar = playerAvatars[layout.bottomPlayer];

  const winnerName = game.scores[1] === game.scores[2]
    ? null
    : game.scores[1] > game.scores[2] ? playerNames[1] : playerNames[2];

  const turnText = game.status === 'finished'
    ? 'Game finished'
    : gameMode === 'local'
      ? `Player ${currentPlayer} — pick a glowing pit`
      : isYourTurn
        ? 'Your turn — pick a glowing pit'
        : 'Opponent’s turn';

  const topPlayable = gameMode === 'local'
    ? currentPlayer === layout.topPlayer
    : isYourTurn && currentPlayer === layout.topPlayer;
  const bottomPlayable = gameMode === 'local'
    ? currentPlayer === layout.bottomPlayer
    : isYourTurn && currentPlayer === layout.bottomPlayer;

  return (
    <main className={`game-page theme-${skin}`}>
      <header className="game-title">
        <h1>AFRICAN <span>🪨</span> STONE PIT</h1>
        <p>CHAIN CAPTURE GAME 🥳 BY MTG7</p>
      </header>
      <div className="turn-bar">
        <div className={`turn-player ${currentPlayer === layout.bottomPlayer ? 'turn-active' : ''}`}>
          <i />{bottomName}
        </div>
        <div className="turn-message" role="status">{turnText}</div>
        <div className={`turn-player turn-player-two ${currentPlayer === layout.topPlayer ? 'turn-active' : ''}`}>
          <i />{topName}
        </div>
      </div>
      <section className="board" aria-label="Stone Pit game board" data-perspective={perspective}>
        <div className={`board-side board-top ${currentPlayer === layout.topPlayer && game.status === 'active' ? 'side-active' : ''}`}>
          <span>▲</span> {topName} <small>· 8 HOLES</small>
        </div>
        <PitRow indices={layout.topOuter} game={game} playable={topPlayable} owned={owned} busy={busy} animatedPit={animatedPit} onMove={onMove} />
        <PitRow indices={layout.topInner} game={game} playable={topPlayable} owned={owned} busy={busy} animatedPit={animatedPit} onMove={onMove} />
        <div className="board-middle" aria-hidden="true" />
        <PitRow indices={layout.bottomInner} game={game} playable={bottomPlayable} owned={owned} busy={busy} animatedPit={animatedPit} onMove={onMove} />
        <PitRow indices={layout.bottomOuter} game={game} playable={bottomPlayable} owned={owned} busy={busy} animatedPit={animatedPit} onMove={onMove} />
        <div className={`board-side board-bottom ${currentPlayer === layout.bottomPlayer && game.status === 'active' ? 'side-active' : ''}`}>
          <span>▼</span> {bottomName} <small>· 8 HOLES</small>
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
        <button className="secondary" onClick={onExit}>◀ MENU</button>
        {gameMode !== 'online' && (
          <button className="secondary" disabled={!canUndo || busy} onClick={onUndo}>↶ UNDO</button>
        )}
        <button className="primary" onClick={gameMode === 'online' ? onExit : onAgain}>
          {gameMode === 'online' ? '◀ BACK TO MENU' : '↻ RESTART'}
        </button>
      </div>
      <AudioControls track={musicTrack} enabled={soundEnabled} onChange={onAudioChange} />
      <div className="rule-hint">
        <strong>1.</strong> Any row + stones → ⛓ Chain! Keep sowing.{' '}
        <strong>2.</strong> Inner row + empty → if opponent inner pit has stones, capture the column.{' '}
        <strong>3.</strong> Outer row + empty → turn ends (256-chain safety cap also ends the turn cleanly).
      </div>
      {game.status === 'finished' && winnerName && (
        <div className="game-celebration" aria-hidden="true">
          {Array.from({ length: 32 }, (_, index) => (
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
        <div className="game-over panel">
          <h2>{winnerName ? `🏆 ${winnerName} wins!` : '🤝 It’s a draw!'}</h2>
          <p>{playerNames[1]}: {game.scores[1]} points · {playerNames[2]}: {game.scores[2]} points</p>
          <button className="primary" onClick={onAgain}>{gameMode === 'online' ? 'Back to menu' : 'Play again'}</button>
        </div>
      )}
      {notice && <Toast message={notice} />}
    </main>
  );
}
