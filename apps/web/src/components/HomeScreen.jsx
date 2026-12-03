import { TABLE_SKINS } from '../constants.js';
import { AudioControls } from './AudioControls.jsx';

function Stat({ label, value }) {
  return (
    <div>
      <strong>{value}</strong>
      <small>{label}</small>
    </div>
  );
}

export function HomeScreen({
  user,
  practiceStats,
  screen,
  setScreen,
  difficulty,
  setDifficulty,
  roomEntry,
  setRoomEntry,
  busy,
  skin,
  chooseSkin,
  musicTrack,
  soundEnabled,
  onAudioChange,
  onStartLocal,
  onStartAi,
  onCreateOnlineRoom,
  onJoinOnlineRoom
}) {
  if (screen === 'difficulty') {
    return (
      <section className="panel choice-panel">
        <button className="back" onClick={() => setScreen('home')}>← Back</button>
        <p className="eyebrow">SINGLE PLAYER</p>
        <h2>Choose difficulty</h2>
        <div className="difficulty">
          {['easy', 'medium', 'hard'].map(level => (
            <button
              className={difficulty === level ? 'selected' : ''}
              key={level}
              onClick={() => setDifficulty(level)}
            >
              {level}
            </button>
          ))}
        </div>
        <button className="primary full" disabled={busy} onClick={onStartAi}>Start game</button>
      </section>
    );
  }

  if (screen === 'online') {
    return (
      <section className="panel choice-panel">
        <button className="back" onClick={() => setScreen('home')}>← Back</button>
        <p className="eyebrow">REAL-TIME MATCH</p>
        <h2>Play online</h2>
        <button className="primary full" disabled={busy} onClick={onCreateOnlineRoom}>Create room</button>
        <div className="separator">OR JOIN A ROOM</div>
        <input
          className="code-input"
          aria-label="Room code"
          placeholder="Enter room code"
          maxLength="6"
          value={roomEntry}
          onChange={event => setRoomEntry(event.target.value.toUpperCase())}
        />
        <button className="secondary full" onClick={onJoinOnlineRoom} disabled={busy || roomEntry.length < 6}>
          Join room
        </button>
      </section>
    );
  }

  return (
    <section className="home-content">
      <div className="welcome">
        <div>
          <p className="eyebrow">READY WHEN YOU ARE</p>
          <h1>Welcome, {user.name}</h1>
          <p className="muted">Choose a game mode and make your move.</p>
        </div>
        <div className="welcome-avatar">{user.avatar}</div>
      </div>

      <h2 className="section-title">Choose your game</h2>
      <div className="mode-grid">
        <button className="mode-card" onClick={onStartLocal}>
          <span>👥</span>
          <strong>Pass & Play</strong>
          <small>Two players, one device</small>
        </button>
        <div className="mode-card-wrap">
          <button className="mode-card" onClick={() => setScreen('difficulty')}>
            <span>🤖</span>
            <strong>Play vs AI</strong>
            <small>Practice against the computer (local-only)</small>
          </button>
        </div>
        <button className="mode-card" onClick={() => setScreen('online')}>
          <span>🌐</span>
          <strong>Online</strong>
          <small>Challenge a friend with a room code</small>
        </button>
      </div>

      <section className="panel stats-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
          <h2 style={{ margin: 0 }}>Online ranked stats</h2>
          <span className="practice-badge" title="Practice games vs AI are saved locally and do not affect the online leaderboard">
            🤖 Practice vs AI: {practiceStats?.wins || 0}W / {practiceStats?.games || 0}G (local)
          </span>
        </div>
        <div className="stats-grid">
          <Stat label="Games" value={user.games || 0} />
          <Stat label="Wins" value={user.wins || 0} />
          <Stat label="Captures" value={user.captures || 0} />
          <Stat label="Points" value={user.points ?? ((user.wins || 0) * 100 + (user.captures || 0))} />
        </div>
      </section>

      <section className="skin-picker">
        <h2>🎨 Game Table Skin</h2>
        <div>
          {TABLE_SKINS.map(option => (
            <button
              key={option.id}
              aria-label={option.label}
              title={option.label}
              className={`skin-${option.id}${skin === option.id ? ' selected' : ''}`}
              onClick={() => chooseSkin(option.id)}
            />
          ))}
        </div>
      </section>

      <section className="audio-settings">
        <h2>🎵 Sound & music</h2>
        <AudioControls track={musicTrack} enabled={soundEnabled} onChange={onAudioChange} />
      </section>
    </section>
  );
}
