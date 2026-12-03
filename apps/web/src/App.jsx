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
import { TutorialModal } from './components/TutorialModal.jsx';
import { chooseAiMoveAsync } from './services/ai.js';
import { api, getGuestToken, setGuestToken } from './services/api.js';
import { playGameSound, startAudio, stopMusic } from './services/audio.js';
import { auth } from './services/firebase.js';
import { triggerHaptic } from './services/haptics.js';
import { loadPracticeStats, recordPracticeGame } from './services/practiceStats.js';
import { loadSettings, saveSettings } from './services/settings.js';
import { connectSocket } from './services/socket.js';

const TUTORIAL_SEEN_KEY = 'stonepit_tutorial_seen';

function buildDemoBoard() {
  const demo = createGame();
  // Curated board so Pit 13 (index 12) sows 3 -> chains on Pit 16 (index 15, has 1) -> lands empty inner Pit 10 (index 9) -> captures column!
  const counts = [2, 4, 2, 2, 2, 3, 2, 2, 1, 0, 2, 1, 3, 2, 2, 1];
  demo.pits.forEach((pit, index) => { pit.count = counts[index]; });
  return demo;
}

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
  const [demoCaption, setDemoCaption] = useState('');
  const [stickerFeed, setStickerFeed] = useState([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [leaderboard, setLeaderboard] = useState([]);
  const [practiceStats, setPracticeStats] = useState(() => loadPracticeStats());

  const [settings, setSettings] = useState(() => loadSettings());
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [showFirstLaunchOffer, setShowFirstLaunchOffer] = useState(
    () => localStorage.getItem(TUTORIAL_SEEN_KEY) !== 'true'
  );

  const [paymentPhone, setPaymentPhone] = useState('');
  const [paymentId, setPaymentId] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');

  const showError = error => setNotice(error?.message || 'Something went wrong');

  function updateSettings(patch) {
    setSettings(prev => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      if ('musicTrack' in patch || 'soundEnabled' in patch) {
        startAudio(next.musicTrack, next.soundEnabled).catch(() => {});
      }
      return next;
    });
  }

  async function animateMove(state, pit, movingPlayer, onFrameCaption) {
    const run = ++animationRun.current;
    const { state: finalState, frames } = playMoveWithFrames(state, pit, movingPlayer);
    const stepScale = settings.reducedMotion ? 0.35 : 1;

    for (const [index, frame] of frames.entries()) {
      if (animationRun.current !== run) return finalState;
      setGame(frame.state);
      setAnimatedPit({ pit: frame.pit, type: frame.type });
      playGameSound(frame.type, index);
      triggerHaptic(frame.type, settings.hapticsEnabled);
      if (onFrameCaption) onFrameCaption(frame);
      const baseDelay = frame.type === 'chain' ? 420 : frame.type === 'capture' ? 620 : frame.type === 'pick' ? 300 : 250;
      await new Promise(resolve => setTimeout(resolve, Math.round(baseDelay * stepScale)));
    }
    if (animationRun.current === run) {
      setGame(finalState);
      setAnimatedPit(null);
      if (finalState.status === 'finished') {
        playGameSound('win');
        triggerHaptic('win', settings.hapticsEnabled);
      }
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

  function dismissFirstLaunchOffer() {
    localStorage.setItem(TUTORIAL_SEEN_KEY, 'true');
    setShowFirstLaunchOffer(false);
  }

  function openTutorial() {
    dismissFirstLaunchOffer();
    setTutorialOpen(true);
  }

  async function startDemoMove() {
    dismissFirstLaunchOffer();
    startAudio(settings.musicTrack, settings.soundEnabled).catch(() => {});
    animationRun.current++;
    const demoState = buildDemoBoard();
    setGameMode('demo');
    setGame(demoState);
    setUndoStack([]);
    setGameId(null);
    setPlayers(null);
    setPlayer(1);
    setScreen('game');
    setBusy(true);
    setDemoCaption('Demo: Picking up 3 stones from Pit 13…');

    await new Promise(resolve => setTimeout(resolve, 650));
    await animateMove(demoState, 12, 1, frame => {
      if (frame.type === 'pick') setDemoCaption(`Picked up stones from Pit ${frame.pit + 1}`);
      else if (frame.type === 'sow') setDemoCaption(`Sowing counter-clockwise → Pit ${frame.pit + 1}`);
      else if (frame.type === 'chain') setDemoCaption(`⛓ Chain at Pit ${frame.pit + 1}! Pit wasn't empty — keep sowing!`);
      else if (frame.type === 'capture') setDemoCaption(`🎯 Empty inner Pit ${frame.pit + 1} captured the opposite column!`);
      else if (frame.type === 'turn') setDemoCaption('Demo finished! Try a match or replay the Demo Move anytime.');
    });
    setBusy(false);
  }

  function startLocal() {
    startAudio(settings.musicTrack, settings.soundEnabled).catch(() => {});
    animationRun.current++;
    setNotice('');
    setAnimatedPit(null);
    setDemoCaption('');
    setGameMode('local');
    setGame(createGame());
    setUndoStack([]);
    setGameId(null);
    setPlayers(null);
    setPlayer(1);
    setScreen('game');
  }

  function startAi() {
    startAudio(settings.musicTrack, settings.soundEnabled).catch(() => {});
    animationRun.current++;
    setNotice('');
    setAnimatedPit(null);
    setDemoCaption('');
    setGameMode('ai');
    setGame(createGame());
    setUndoStack([]);
    setGameId(null);
    setPlayers(null);
    setPlayer(1);
    setScreen('game');
  }

  async function openSocketConnection() {
    startAudio(settings.musicTrack, settings.soundEnabled).catch(() => {});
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
            setNotice('');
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
            setNotice('');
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
    if (busy || gameMode === 'online' || gameMode === 'demo' || undoStack.length === 0) return;
    animationRun.current++;
    setAnimatedPit(null);
    const previous = undoStack[undoStack.length - 1];
    setUndoStack(prev => prev.slice(0, -1));
    setGame(previous);
    triggerHaptic('tap', settings.hapticsEnabled);
  }

  function pushSticker(emoji, sender) {
    const id = `${Date.now()}-${Math.random()}`;
    setStickerFeed(prev => [...prev.slice(-2), { id, emoji, sender }]);
    setTimeout(() => {
      setStickerFeed(prev => prev.filter(item => item.id !== id));
    }, 2800);
  }

  function sendSticker(emoji) {
    triggerHaptic('tap', settings.hapticsEnabled);
    pushSticker(emoji, user?.name || 'You');
    if (socket?.connected && gameId) {
      socket.emit('game:sticker', { gameId, emoji });
    }
  }

  function playAgain() {
    if (gameMode === 'ai') return startAi();
    if (gameMode === 'local') return startLocal();
    if (gameMode === 'demo') return startDemoMove();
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
        skin={settings.skin}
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
      <>
        <GameScreen
          game={game}
          gameMode={gameMode}
          player={player}
          players={players}
          user={user}
          settings={settings}
          busy={busy}
          canUndo={undoStack.length > 0}
          animatedPit={animatedPit}
          demoCaption={demoCaption}
          stickerFeed={stickerFeed}
          notice={notice}
          onUpdateSettings={updateSettings}
          onMove={makeMove}
          onUndo={handleUndo}
          onStartDemo={startDemoMove}
          onOpenTutorial={openTutorial}
          onSendSticker={sendSticker}
          onExit={() => {
            animationRun.current++;
            setAnimatedPit(null);
            setDemoCaption('');
            stopMusic();
            socket?.disconnect();
            setSocket(null);
            setUndoStack([]);
            setScreen('home');
          }}
          onAgain={playAgain}
        />
        <TutorialModal open={tutorialOpen} onClose={() => setTutorialOpen(false)} onWatchDemo={startDemoMove} />
      </>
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
    <main className={`page theme-${settings.skin}${settings.colorBlindSafe ? ' cb-safe' : ''}`}>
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
          settings={settings}
          onUpdateSettings={updateSettings}
          showFirstLaunchOffer={showFirstLaunchOffer}
          onDismissFirstLaunchOffer={dismissFirstLaunchOffer}
          onOpenTutorial={openTutorial}
          onStartDemo={startDemoMove}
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
      <TutorialModal open={tutorialOpen} onClose={() => setTutorialOpen(false)} onWatchDemo={startDemoMove} />
    </main>
  );
}
