import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut } from '@firebase/auth';
import { createGame, playMoveWithFrames } from '@stonepit/game';
import { AuthScreen } from './components/AuthScreen.jsx';
import { GameScreen } from './components/GameScreen.jsx';
import { HomeScreen } from './components/HomeScreen.jsx';
import { LeaderboardTab } from './components/LeaderboardTab.jsx';
import { LobbyScreen } from './components/LobbyScreen.jsx';
import { ProfileTab } from './components/ProfileTab.jsx';
import { ShopTab } from './components/ShopTab.jsx';
import { Toast } from './components/Toast.jsx';
import { chooseAiMoveAsync } from './services/ai.js';
import { api, getGuestToken, setGuestToken } from './services/api.js';
import { playGameSound, startAudio, stopMusic } from './services/audio.js';
import { auth } from './services/firebase.js';
import { loadPracticeStats, recordPracticeGame } from './services/practiceStats.js';
import { connectSocket } from './services/socket.js';

export default function App() {
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const pendingProfile = useRef(null);
  const animationRun = useRef(0);

  const [screen, setScreen] = useState('home');
  const [tab, setTab] = useState('game');
  const [game, setGame] = useState(null);
  const [undoStack, setUndoStack] = useState([]);
  const [gameId, setGameId] = useState(null);
  const [moveSeq, setMoveSeq] = useState(0);
  const [player, setPlayer] = useState(1);
  const [players, setPlayers] = useState(null);
  const [gameMode, setGameMode] = useState('local');
  const [difficulty, setDifficulty] = useState('easy');
  const [roomCode, setRoomCode] = useState('');
  const [roomEntry, setRoomEntry] = useState('');
  const [socket, setSocket] = useState(null);
  const [animatedPit, setAnimatedPit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [leaderboard, setLeaderboard] = useState([]);
  const [practiceStats, setPracticeStats] = useState(() => loadPracticeStats());

  const [skin, setSkin] = useState(() => localStorage.getItem('stonepit_skin') || 'wood');
  const [musicTrack, setMusicTrack] = useState(() => localStorage.getItem('stonepit_music') || 'savanna');
  const [soundEnabled, setSoundEnabled] = useState(() => localStorage.getItem('stonepit_sound') !== 'false');
  const [paymentPhone, setPaymentPhone] = useState('');
  const [paymentId, setPaymentId] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');

  const showError = error => setNotice(error?.message || 'Something went wrong');

  async function animateMove(state, pit, movingPlayer) {
    const run = ++animationRun.current;
    const { state: finalState, frames } = playMoveWithFrames(state, pit, movingPlayer);
    for (const [index, frame] of frames.entries()) {
      if (animationRun.current !== run) return finalState;
      setGame(frame.state);
      setAnimatedPit({ pit: frame.pit, type: frame.type });
      playGameSound(frame.type, index);
      const delay = frame.type === 'chain' ? 380 : frame.type === 'capture' ? 600 : frame.type === 'pick' ? 280 : 240;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
    if (animationRun.current === run) {
      setGame(finalState);
      setAnimatedPit(null);
      if (finalState.status === 'finished') playGameSound('win');
    }
    return finalState;
  }

  useEffect(() => {
    let active = true;
    async function restoreGuest() {
      if (!getGuestToken()) {
        if (active) setAuthReady(true);
        return;
      }
      try {
        const { user: restored } = await api('/api/me');
        if (active) setUser(restored);
      } catch {
        setGuestToken(null);
      } finally {
        if (active) setAuthReady(true);
      }
    }

    if (!auth) {
      restoreGuest();
      return () => { active = false; };
    }

    const unsubscribe = onAuthStateChanged(auth, async firebaseUser => {
      if (!firebaseUser) {
        await restoreGuest();
        return;
      }
      try {
        const { user: account } = await api('/api/me/sync', {
          method: 'POST',
          body: JSON.stringify({
            name: pendingProfile.current?.name || firebaseUser.displayName || firebaseUser.email?.split('@')[0] || '',
            avatar: pendingProfile.current?.avatar || '🦁'
          })
        });
        if (active) setUser(account);
      } catch (error) {
        if (active) showError(error);
      } finally {
        if (active) setAuthReady(true);
      }
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => () => socket?.disconnect(), [socket]);

  useEffect(() => {
    if (!paymentId) return undefined;
    let active = true;
    let timer;
    let attempts = 0;
    const poll = async () => {
      try {
        const result = await api(`/api/payments/${encodeURIComponent(paymentId)}`);
        if (!active) return;
        if (result.status === 'completed') {
          setPaymentStatus('Payment confirmed. Coins have been added to your account.');
          const refreshed = await api('/api/me');
          if (active) setUser(refreshed.user);
          return;
        }
        if (result.status === 'failed') {
          setPaymentStatus('Payment was declined. You can try again.');
          return;
        }
        if (++attempts >= 20) {
          setPaymentStatus('Still waiting for confirmation. You can check again later.');
          return;
        }
        timer = setTimeout(poll, 3000);
      } catch (error) {
        if (active) setPaymentStatus(error.message);
      }
    };
    timer = setTimeout(poll, 3000);
    return () => { active = false; clearTimeout(timer); };
  }, [paymentId]);

  function activateAudio(track = musicTrack, enabled = soundEnabled) {
    startAudio(track, enabled).catch(() => {});
  }

  function changeAudioSettings(track, enabled) {
    setMusicTrack(track);
    setSoundEnabled(enabled);
    localStorage.setItem('stonepit_music', track);
    localStorage.setItem('stonepit_sound', String(enabled));
    activateAudio(track, enabled);
  }

  function chooseSkin(id) {
    setSkin(id);
    localStorage.setItem('stonepit_skin', id);
  }

  function startLocal() {
    activateAudio();
    animationRun.current++;
    setAnimatedPit(null);
    setGameMode('local');
    setGame(createGame());
    setUndoStack([]);
    setGameId(null);
    setPlayers(null);
    setPlayer(1);
    setScreen('game');
  }

  function startAi() {
    activateAudio();
    animationRun.current++;
    setAnimatedPit(null);
    setGameMode('ai');
    setGame(createGame());
    setUndoStack([]);
    setGameId(null);
    setPlayers(null);
    setPlayer(1);
    setScreen('game');
  }

  async function openSocketConnection() {
    activateAudio();
    socket?.disconnect();
    const connection = await connectSocket();
    connection.on('connect_error', error => showError(error));
    connection.on('game:state', ({ game: nextGame, move }) => {
      setGameId(nextGame.id);
      setMoveSeq(nextGame.moveSeq || 0);
      setPlayers(nextGame.players || null);
      if (nextGame.status !== 'waiting') setScreen('game');
      if (move) {
        setBusy(true);
        animateMove(move.state, move.pit, move.player)
          .then(() => setGame(nextGame.state))
          .catch(showError)
          .finally(() => {
            setBusy(false);
            if (nextGame.status === 'finished') {
              api('/api/me').then(({ user: refreshed }) => setUser(refreshed)).catch(() => {});
            }
          });
      } else {
        setGame(nextGame.state);
      }
    });
    setSocket(connection);
    return connection;
  }

  async function createOnlineRoom() {
    setBusy(true);
    try {
      const connection = await openSocketConnection();
      await new Promise(resolve => {
        connection.emit('room:create', response => {
          if (response.error) {
            showError(new Error(response.error));
          } else {
            setGameId(response.game.id);
            setMoveSeq(response.game.moveSeq || 0);
            setPlayer(response.player);
            setPlayers(response.game.players || null);
            setGameMode('online');
            setGame(response.game.state);
            setUndoStack([]);
            setRoomCode(response.game.roomCode);
            setScreen('lobby');
          }
          resolve();
        });
      });
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  async function joinOnlineRoom() {
    setBusy(true);
    try {
      const connection = await openSocketConnection();
      await new Promise(resolve => {
        connection.emit('room:join', { code: roomEntry }, response => {
          if (response.error) {
            showError(new Error(response.error));
          } else {
            setGameId(response.game.id);
            setMoveSeq(response.game.moveSeq || 0);
            setPlayer(response.player);
            setPlayers(response.game.players || null);
            setGameMode('online');
            setGame(response.game.state);
            setUndoStack([]);
            setRoomCode(response.game.roomCode);
            setScreen('game');
          }
          resolve();
        });
      });
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  async function makeMove(pit) {
    if (!game || busy || game.status === 'finished') return;
    setBusy(true);
    try {
      if (gameMode === 'ai') {
        const snapshotBeforeTurn = structuredClone(game);
        let updated = await animateMove(game, pit, 1);
        if (updated.status !== 'finished') {
          const [aiPit] = await Promise.all([
            chooseAiMoveAsync(updated, difficulty),
            new Promise(resolve => setTimeout(resolve, 360))
          ]);
          if (aiPit !== null) {
            updated = await animateMove(updated, aiPit, 2);
          }
        }
        setUndoStack(prev => [...prev, snapshotBeforeTurn]);
        setGame(updated);
        if (updated.status === 'finished') {
          setPracticeStats(recordPracticeGame({
            won: updated.scores[1] > updated.scores[2],
            draw: updated.scores[1] === updated.scores[2],
            captured: updated.captured[1]
          }));
        }
      } else if (gameMode === 'online') {
        await new Promise(resolve => {
          socket.emit('game:move', { gameId, pit, moveSeq }, response => {
            if (response?.error) showError(new Error(response.error));
            resolve();
          });
        });
      } else {
        const snapshotBeforeTurn = structuredClone(game);
        const updated = await animateMove(game, pit, game.currentPlayer);
        setUndoStack(prev => [...prev, snapshotBeforeTurn]);
        setGame(updated);
      }
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  function handleUndo() {
    if (busy || gameMode === 'online' || undoStack.length === 0) return;
    animationRun.current++;
    setAnimatedPit(null);
    const previous = undoStack[undoStack.length - 1];
    setUndoStack(prev => prev.slice(0, -1));
    setGame(previous);
  }

  function playAgain() {
    if (gameMode === 'ai') return startAi();
    if (gameMode === 'local') return startLocal();
    socket?.disconnect();
    setSocket(null);
    setGame(null);
    setUndoStack([]);
    setScreen('home');
  }

  async function loadLeaderboard() {
    try {
      const result = await api('/api/leaderboard');
      setLeaderboard(result.players);
      setTab('ranks');
    } catch (error) {
      showError(error);
    }
  }

  async function buyCoins(itemId) {
    try {
      setPaymentStatus('');
      const { paymentId: id } = await api('/api/payments', {
        method: 'POST',
        body: JSON.stringify({ itemId, phone: paymentPhone })
      });
      setPaymentId(id);
      setPaymentStatus('Payment request sent. Approve the prompt on your phone.');
    } catch (error) {
      showError(error);
    }
  }

  function logout() {
    socket?.disconnect();
    setSocket(null);
    setGuestToken(null);
    if (auth) signOut(auth).catch(showError);
    setUser(null);
    setGame(null);
    setUndoStack([]);
    setScreen('home');
    setTab('game');
  }

  if (!authReady) {
    return (
      <main className="auth-page">
        <div className="brand-mark">🪨</div>
        <p className="muted">Loading African Stone Pit…</p>
      </main>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        skin={skin}
        busy={busy}
        setBusy={setBusy}
        notice={notice}
        showError={showError}
        setNotice={setNotice}
        pendingProfile={pendingProfile}
        onSignedIn={(account, message) => {
          setUser(account);
          setScreen('home');
          setTab('game');
          setNotice(message);
        }}
      />
    );
  }

  if (screen === 'game' && game) {
    return (
      <GameScreen
        game={game}
        gameMode={gameMode}
        player={player}
        players={players}
        user={user}
        skin={skin}
        busy={busy}
        canUndo={undoStack.length > 0}
        animatedPit={animatedPit}
        musicTrack={musicTrack}
        soundEnabled={soundEnabled}
        notice={notice}
        onAudioChange={changeAudioSettings}
        onMove={makeMove}
        onUndo={handleUndo}
        onExit={() => {
          animationRun.current++;
          setAnimatedPit(null);
          stopMusic();
          socket?.disconnect();
          setSocket(null);
          setUndoStack([]);
          setScreen('home');
        }}
        onAgain={playAgain}
      />
    );
  }

  if (screen === 'lobby') {
    return (
      <LobbyScreen
        roomCode={roomCode}
        notice={notice}
        onCopy={() => navigator.clipboard?.writeText(roomCode).then(() => setNotice('Room code copied'))}
        onBack={() => {
          socket?.disconnect();
          setSocket(null);
          setScreen('home');
        }}
      />
    );
  }

  return (
    <main className={`page theme-${skin}`}>
      <header className="topbar">
        <a className="brand" href="#" onClick={event => { event.preventDefault(); setScreen('home'); setTab('game'); }}>
          AFRICAN <span>🪨</span> STONE PIT
        </a>
        <div className="account">
          <span>🪙 {user.coins ?? 120}</span>
          <button onClick={logout} title="Sign out" aria-label={`Sign out ${user.name}`}>
            {user.avatar}
          </button>
        </div>
      </header>
      <nav className="tabs">
        <button className={tab === 'game' ? 'active' : ''} onClick={() => { setTab('game'); setScreen('home'); }}>Play</button>
        <button className={tab === 'ranks' ? 'active' : ''} onClick={loadLeaderboard}>Leaderboard</button>
        <button className={tab === 'shop' ? 'active' : ''} onClick={() => setTab('shop')}>Shop</button>
        <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>Profile</button>
      </nav>

      {tab === 'game' && (
        <HomeScreen
          user={user}
          practiceStats={practiceStats}
          screen={screen}
          setScreen={setScreen}
          difficulty={difficulty}
          setDifficulty={setDifficulty}
          roomEntry={roomEntry}
          setRoomEntry={setRoomEntry}
          busy={busy}
          skin={skin}
          chooseSkin={chooseSkin}
          musicTrack={musicTrack}
          soundEnabled={soundEnabled}
          onAudioChange={changeAudioSettings}
          onStartLocal={startLocal}
          onStartAi={startAi}
          onCreateOnlineRoom={createOnlineRoom}
          onJoinOnlineRoom={joinOnlineRoom}
        />
      )}
      {tab === 'ranks' && <LeaderboardTab players={leaderboard} />}
      {tab === 'shop' && (
        <ShopTab
          user={user}
          paymentPhone={paymentPhone}
          setPaymentPhone={setPaymentPhone}
          paymentStatus={paymentStatus}
          onBuyCoins={buyCoins}
        />
      )}
      {tab === 'profile' && (
        <ProfileTab
          user={user}
          practiceStats={practiceStats}
          onSave={async details => {
            try {
              const result = await api('/api/me', { method: 'PATCH', body: JSON.stringify(details) });
              setUser(result.user);
              setNotice('Profile saved');
            } catch (error) {
              showError(error);
            }
          }}
        />
      )}
      {notice && <Toast message={notice} />}
    </main>
  );
}
