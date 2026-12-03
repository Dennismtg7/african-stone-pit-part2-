import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHmac } from 'node:crypto';
import { createGame, MAX_PLIES, PLAYER_PITS } from '@stonepit/game';
import { io as createClient } from 'socket.io-client';
import { createApp } from './app.js';
import { MIN_FORFEIT_MOVES } from './constants.js';
import { createFirestoreStore } from './store/firestore-store.js';
import { createMemoryStore } from './store/memory-store.js';

function createFakeFirestore() {
  const collections = new Map();
  const ensureCol = name => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  const makeDocRef = (colName, docId) => ({
    id: docId,
    async get() {
      const data = ensureCol(colName).get(docId);
      return { exists: Boolean(data), id: docId, data: () => (data ? structuredClone(data) : undefined) };
    },
    async create(data) {
      const col = ensureCol(colName);
      if (col.has(docId)) throw new Error(`Document ${colName}/${docId} already exists`);
      col.set(docId, structuredClone(data));
    },
    async set(data, options = {}) {
      const col = ensureCol(colName);
      const prev = options.merge ? (col.get(docId) || {}) : {};
      col.set(docId, structuredClone({ ...prev, ...data }));
    },
    async update(patch) {
      const col = ensureCol(colName);
      if (!col.has(docId)) throw new Error(`Document ${colName}/${docId} not found`);
      col.set(docId, structuredClone({ ...col.get(docId), ...patch }));
    }
  });
  const db = {
    collection(colName) {
      const buildQuery = (queries = [], order = null, lim = null) => ({
        doc: id => makeDocRef(colName, id),
        where: (field, op, val) => buildQuery([...queries, [field, op, val]], order, lim),
        orderBy: (field, dir = 'asc') => buildQuery(queries, [field, dir], lim),
        limit: n => buildQuery(queries, order, n),
        async get() {
          let items = Array.from(ensureCol(colName).entries()).map(([id, data]) => ({
            id,
            data: () => structuredClone(data),
            ref: makeDocRef(colName, id),
            _raw: data
          }));
          for (const [field, op, val] of queries) {
            if (op === '==') items = items.filter(item => item._raw[field] === val);
          }
          if (order) {
            const [field, dir] = order;
            items.sort((a, b) => (dir === 'desc' ? (b._raw[field] || 0) - (a._raw[field] || 0) : (a._raw[field] || 0) - (b._raw[field] || 0)));
          }
          if (lim !== null) items = items.slice(0, lim);
          return { empty: items.length === 0, docs: items };
        }
      });
      return buildQuery();
    },
    async runTransaction(fn) {
      const tx = {
        get: ref => ref.get(),
        create: (ref, data) => ref.create(data),
        set: (ref, data, opts) => ref.set(data, opts),
        update: (ref, patch) => ref.update(patch)
      };
      return fn(tx);
    }
  };
  return db;
}

async function startTestServer({ storeOptions, appOptions } = {}) {
  const store = createMemoryStore(storeOptions);
  const { server, io, cleanupSockets } = createApp({ store, firebaseEnabled: false, ...appOptions });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = async () => {
    cleanupSockets();
    io.close();
    await new Promise(resolve => server.close(resolve));
  };
  return { baseUrl, close, store, cleanupSockets };
}

async function createGuestClient(baseUrl, name, avatar = '🦁') {
  const res = await fetch(`${baseUrl}/api/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, avatar })
  });
  const { token, user } = await res.json();
  const socket = createClient(baseUrl, { auth: { token }, transports: ['websocket'], reconnection: false });
  await new Promise(resolve => socket.on('connect', resolve));
  return { token, user, socket };
}

test('health endpoint returns ok in default in-memory mode', async () => {
  const srv = await startTestServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.mode, 'memory');
    assert.equal(body.firebaseConfigured, false);
  } finally {
    await srv.close();
  }
});

test('guest session creation, profile get/patch, and validation', async () => {
  const srv = await startTestServer();
  try {
    const unauth = await fetch(`${srv.baseUrl}/api/me`);
    assert.equal(unauth.status, 401);

    const badAvatar = await fetch(`${srv.baseUrl}/api/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Amani', avatar: 'INVALID' })
    });
    assert.equal(badAvatar.status, 400);

    const guestRes = await fetch(`${srv.baseUrl}/api/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Amani', avatar: '🦁' })
    });
    assert.equal(guestRes.status, 201);
    const { token, user } = await guestRes.json();
    assert.ok(token.startsWith('guest_'));
    assert.equal(user.name, 'Amani');

    const patchRes = await fetch(`${srv.baseUrl}/api/me`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ name: 'Amani Pro', avatar: '🐆' })
    });
    assert.equal(patchRes.status, 200);
    const updated = await patchRes.json();
    assert.equal(updated.user.name, 'Amani Pro');
    assert.equal(updated.user.avatar, '🐆');
  } finally {
    await srv.close();
  }
});

test('server AI game route validates moves and returns updated game state', async () => {
  const srv = await startTestServer();
  try {
    const guestRes = await fetch(`${srv.baseUrl}/api/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Zuri', avatar: '🦅' })
    });
    const { token } = await guestRes.json();

    const createRes = await fetch(`${srv.baseUrl}/api/games`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ difficulty: 'medium' })
    });
    assert.equal(createRes.status, 201);
    const { game } = await createRes.json();
    assert.equal(game.mode, 'ai');
    assert.equal(game.status, 'active');

    const invalidMove = await fetch(`${srv.baseUrl}/api/games/${game.id}/moves`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ pit: 0 })
    });
    assert.equal(invalidMove.status, 400);

    const validMove = await fetch(`${srv.baseUrl}/api/games/${game.id}/moves`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ pit: 12 })
    });
    assert.equal(validMove.status, 200);
    const outcome = await validMove.json();
    assert.equal(outcome.moves.length, 2);
    assert.equal(outcome.game.state.currentPlayer, 1);

    const lbRes = await fetch(`${srv.baseUrl}/api/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lb = await lbRes.json();
    assert.ok(Array.isArray(lb.players));
  } finally {
    await srv.close();
  }
});

test('socket multiplayer room create, join, turn validation, and stale moveSeq rejection', async () => {
  const srv = await startTestServer();
  let s1;
  let s2;
  try {
    const g1 = await (await fetch(`${srv.baseUrl}/api/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Host', avatar: '🦁' })
    })).json();
    const g2 = await (await fetch(`${srv.baseUrl}/api/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Guest', avatar: '🐆' })
    })).json();

    s1 = createClient(srv.baseUrl, { auth: { token: g1.token }, transports: ['websocket'] });
    s2 = createClient(srv.baseUrl, { auth: { token: g2.token }, transports: ['websocket'] });
    await Promise.all([
      new Promise(resolve => s1.on('connect', resolve)),
      new Promise(resolve => s2.on('connect', resolve))
    ]);

    const created = await new Promise(resolve => s1.emit('room:create', resolve));
    assert.equal(created.player, 1);
    assert.ok(created.game.roomCode);

    const p2StatePromise = new Promise(resolve => s2.once('game:state', resolve));
    const joined = await new Promise(resolve => s2.emit('room:join', { code: created.game.roomCode }, resolve));
    assert.equal(joined.player, 2);
    assert.equal(joined.game.status, 'active');
    await p2StatePromise;

    // Out-of-turn move by Player 2 is rejected
    const outOfTurn = await new Promise(resolve =>
      s2.emit('game:move', { gameId: created.game.id, pit: 7, moveSeq: 0 }, resolve)
    );
    assert.match(outOfTurn.error, /not your turn/i);

    // Valid move by Player 1
    const moveAck = await new Promise(resolve =>
      s1.emit('game:move', { gameId: created.game.id, pit: 12, moveSeq: 0 }, resolve)
    );
    assert.equal(moveAck.ok, true);
    assert.equal(moveAck.game.state.currentPlayer, 2);
    assert.equal(moveAck.game.moveSeq, 1);

    // Stale moveSeq is rejected and slim payload omits previous full state
    assert.equal(moveAck.move.state, undefined);
    assert.equal(moveAck.move.moveSeq, 1);

    const stale = await new Promise(resolve =>
      s2.emit('game:move', { gameId: created.game.id, pit: 7, moveSeq: 0 }, resolve)
    );
    assert.match(stale.error, /out of date/i);

    const missingSeq = await new Promise(resolve =>
      s2.emit('game:move', { gameId: created.game.id, pit: 7 }, resolve)
    );
    assert.match(missingSeq.error, /sequence/i);
  } finally {
    s1?.close();
    s2?.close();
    await srv.close();
  }
});

test('socket multiplayer disconnect and reconnect in time preserves seat and clears countdown', async () => {
  const srv = await startTestServer({ appOptions: { reconnectGraceMs: 2_000 } });
  let c1;
  let c1Reconnected;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'HostOne', '🦁');
    c2 = await createGuestClient(srv.baseUrl, 'JoinTwo', '🐆');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    const joined = await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));
    assert.equal(joined.player, 2);

    const disconnectPresence = new Promise(resolve => c2.socket.once('room:presence', resolve));
    c1.socket.close();
    const presence = await disconnectPresence;
    assert.equal(presence.disconnectedPlayer, 1);
    assert.ok(presence.deadlineMs > Date.now());

    // Reconnect with same guest token before grace timeout expires
    c1Reconnected = createClient(srv.baseUrl, { auth: { token: c1.token }, transports: ['websocket'], reconnection: false });
    await new Promise(resolve => c1Reconnected.on('connect', resolve));

    const clearedPresence = new Promise(resolve => c2.socket.once('room:presence', resolve));
    const rejoin = await new Promise(resolve =>
      c1Reconnected.emit('room:rejoin', { gameId: created.game.id }, resolve)
    );
    assert.equal(rejoin.ok, true);
    assert.equal(rejoin.player, 1);
    assert.equal(rejoin.game.status, 'active');

    const afterPresence = await clearedPresence;
    assert.equal(afterPresence.disconnectedPlayer, null);

    // Rejoined Player 1 can make a move normally
    const moveAck = await new Promise(resolve =>
      c1Reconnected.emit('game:move', { gameId: created.game.id, pit: 12, moveSeq: 0 }, resolve)
    );
    assert.equal(moveAck.ok, true);
    assert.equal(moveAck.game.state.currentPlayer, 2);
  } finally {
    c1?.socket.close();
    c1Reconnected?.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('socket disconnect grace timeout awards forfeit win to remaining player', async () => {
  const srv = await startTestServer({ appOptions: { reconnectGraceMs: 120 } });
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'Leaver', '🦁');
    c2 = await createGuestClient(srv.baseUrl, 'Winner', '🦅');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));

    const forfeitState = new Promise(resolve => {
      c2.socket.on('game:state', payload => {
        if (payload.game.status === 'finished') resolve(payload.game);
      });
    });

    c1.socket.close();
    const finalGame = await forfeitState;
    assert.equal(finalGame.status, 'finished');
    assert.equal(finalGame.winner, 2);
    assert.equal(finalGame.forfeitBy, 1);
    assert.equal(finalGame.endReason, 'disconnect_timeout');
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('explicit room:leave cancels waiting room or resigns active match immediately', async () => {
  const srv = await startTestServer();
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'HostWait');
    c2 = await createGuestClient(srv.baseUrl, 'Joiner');

    // Waiting-room cancel
    const waiting = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    const leftWaiting = await new Promise(resolve => c1.socket.emit('room:leave', { gameId: waiting.game.id }, resolve));
    assert.equal(leftWaiting.cancelled, true);

    const joinGone = await new Promise(resolve => c2.socket.emit('room:join', { code: waiting.game.roomCode }, resolve));
    assert.match(joinGone.error, /unavailable/i);

    // Active match resign
    const active = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: active.game.roomCode }, resolve));

    const resignState = new Promise(resolve => {
      c1.socket.on('game:state', payload => {
        if (payload.game.status === 'finished') resolve(payload.game);
      });
    });
    const leaveAck = await new Promise(resolve => c2.socket.emit('room:leave', { gameId: active.game.id }, resolve));
    assert.equal(leaveAck.ok, true);

    const resigned = await resignState;
    assert.equal(resigned.winner, 1);
    assert.equal(resigned.forfeitBy, 2);
    assert.equal(resigned.endReason, 'resign');
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('rematch swaps starter when both accept, expires after TTL, and cancels on leave', async () => {
  const srv = await startTestServer({ appOptions: { rematchTtlMs: 180 } });
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'RematchOne');
    c2 = await createGuestClient(srv.baseUrl, 'RematchTwo');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));

    // Finish the game cleanly in store for rematch testing
    await srv.store.runGameTransaction(created.game.id, async (current, tx) => {
      const doneState = createGame();
      doneState.status = 'finished';
      doneState.scores = { 1: 30, 2: 18 };
      doneState.pits.forEach(p => { p.count = 0; });
      tx.updateGame({ ...current, status: 'finished', winner: 1, endReason: 'completed', state: doneState });
    });

    // 1) Rematch expires if second player doesn't accept in time
    const expiredPromise = new Promise(resolve => c1.socket.once('game:rematch_cancelled', resolve));
    await new Promise(resolve => c1.socket.emit('game:rematch', { gameId: created.game.id }, resolve));
    const expired = await expiredPromise;
    assert.equal(expired.reason, 'expired');

    // 2) Both accept -> rematch starts with Player 2 moving first
    const rematchStartedPromise = new Promise(resolve => {
      c2.socket.on('game:state', payload => {
        if (payload.rematchStarted) resolve(payload);
      });
    });
    await new Promise(resolve => c1.socket.emit('game:rematch', { gameId: created.game.id }, resolve));
    const secondVote = await new Promise(resolve => c2.socket.emit('game:rematch', { gameId: created.game.id }, resolve));
    assert.equal(secondVote.rematchStarted, true);
    const restarted = await rematchStartedPromise;
    assert.equal(restarted.game.status, 'active');
    assert.equal(restarted.game.starter, 2);
    assert.equal(restarted.game.state.currentPlayer, 2);

    // Finish again and test rematch cancel on leave
    await srv.store.runGameTransaction(created.game.id, async (current, tx) => {
      const doneState = createGame();
      doneState.status = 'finished';
      doneState.scores = { 1: 24, 2: 24 };
      doneState.pits.forEach(p => { p.count = 0; });
      tx.updateGame({ ...current, status: 'finished', winner: 0, endReason: 'completed', state: doneState });
    });
    const cancelledByLeave = new Promise(resolve => c1.socket.once('game:rematch_cancelled', resolve));
    await new Promise(resolve => c1.socket.emit('game:rematch', { gameId: created.game.id }, resolve));
    await new Promise(resolve => c2.socket.emit('room:leave', { gameId: created.game.id }, resolve));
    const cancelled = await cancelledByLeave;
    assert.equal(cancelled.reason, 'left');
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('stickers enforce whitelist, rate limit, and deliver to opponent', async () => {
  const srv = await startTestServer();
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'StickerSender');
    c2 = await createGuestClient(srv.baseUrl, 'StickerReceiver');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));

    const bad = await new Promise(resolve => c1.socket.emit('game:sticker', { gameId: created.game.id, emoji: '<script>' }, resolve));
    assert.match(bad.error, /Unsupported sticker/i);

    const received = new Promise(resolve => c2.socket.once('game:sticker', resolve));
    for (let i = 0; i < 5; i++) {
      const ok = await new Promise(resolve => c1.socket.emit('game:sticker', { gameId: created.game.id, emoji: '🔥' }, resolve));
      assert.equal(ok.ok, true);
    }
    const stickerMsg = await received;
    assert.equal(stickerMsg.emoji, '🔥');
    assert.equal(stickerMsg.sender, 'StickerSender');

    const throttled = await new Promise(resolve => c1.socket.emit('game:sticker', { gameId: created.game.id, emoji: '👏' }, resolve));
    assert.match(throttled.error, /too fast/i);
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('second-tab takeover supersedes old tab and rejects its moves', async () => {
  const srv = await startTestServer();
  let tab1;
  let tab2;
  let c2;
  try {
    tab1 = await createGuestClient(srv.baseUrl, 'TabPlayer');
    c2 = await createGuestClient(srv.baseUrl, 'OtherPlayer');

    const created = await new Promise(resolve => tab1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));

    tab2 = createClient(srv.baseUrl, { auth: { token: tab1.token }, transports: ['websocket'], reconnection: false });
    await new Promise(resolve => tab2.on('connect', resolve));

    const supersededPromise = new Promise(resolve => tab1.socket.once('room:superseded', resolve));
    const rejoin = await new Promise(resolve => tab2.emit('room:rejoin', { gameId: created.game.id }, resolve));
    assert.equal(rejoin.ok, true);
    const superseded = await supersededPromise;
    assert.match(superseded.message, /another tab/i);

    const oldTabMove = await new Promise(resolve =>
      tab1.socket.emit('game:move', { gameId: created.game.id, pit: 12, moveSeq: 0 }, resolve)
    );
    assert.match(oldTabMove.error, /no longer active/i);

    const newTabMove = await new Promise(resolve =>
      tab2.emit('game:move', { gameId: created.game.id, pit: 12, moveSeq: 0 }, resolve)
    );
    assert.equal(newTabMove.ok, true);
  } finally {
    tab1?.socket.close();
    tab2?.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('both players disconnecting abandons the match with no forfeit win awarded', async () => {
  const srv = await startTestServer({ appOptions: { reconnectGraceMs: 120 } });
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'GhostOne');
    c2 = await createGuestClient(srv.baseUrl, 'GhostTwo');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));

    c1.socket.close();
    c2.socket.close();
    await new Promise(resolve => setTimeout(resolve, 260));

    const finalGame = await srv.store.getGame(created.game.id);
    assert.equal(finalGame.status, 'finished');
    assert.equal(finalGame.endReason, 'abandoned');
    assert.equal(finalGame.winner, null);
    assert.equal(finalGame.forfeitBy, null);
    assert.equal((await srv.store.getUser(c1.user.id)).wins, 0);
    assert.equal((await srv.store.getUser(c2.user.id)).wins, 0);
    assert.equal(srv.cleanupSockets.stats().disconnectTimers, 0);
    assert.equal(srv.cleanupSockets.stats().rematchTimers, 0);
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('all grace and rematch timers clear when a match finishes or expires', async () => {
  let fakeNow = 1_000_000;
  const srv = await startTestServer({
    storeOptions: { activeTtlMs: 5_000, now: () => fakeNow },
    appOptions: { reconnectGraceMs: 60_000, rematchTtlMs: 60_000 }
  });
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'TimerOne');
    c2 = await createGuestClient(srv.baseUrl, 'TimerTwo');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));

    // Trigger a disconnect grace timer for P2, then finish via move before expiry
    c2.socket.close();
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(srv.cleanupSockets.stats().disconnectTimers, 1);

    await srv.store.runGameTransaction(created.game.id, async (current, tx) => {
      const almostDone = createGame();
      almostDone.pits.forEach(p => { p.count = 0; });
      almostDone.pits[8].count = 8;
      almostDone.pits[4].count = 2;
      tx.updateGame({ ...current, state: almostDone });
    });

    const moveAck = await new Promise(resolve =>
      c1.socket.emit('game:move', { gameId: created.game.id, pit: 8, moveSeq: 0 }, resolve)
    );
    assert.equal(moveAck.game.status, 'finished');
    assert.equal(srv.cleanupSockets.stats().disconnectTimers, 0);
    assert.equal(srv.cleanupSockets.stats().rematchTimers, 0);

    // Also verify room expiration clears timers
    const room2 = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    const c3 = await createGuestClient(srv.baseUrl, 'TimerThree');
    await new Promise(resolve => c3.socket.emit('room:join', { code: room2.game.roomCode }, resolve));
    c3.socket.close();
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(srv.cleanupSockets.stats().disconnectTimers, 1);
    fakeNow += 10_000;
    srv.store.sweepExpiredGames();
    assert.equal(srv.cleanupSockets.stats().disconnectTimers, 0);
    assert.equal(srv.cleanupSockets.stats().rematchTimers, 0);
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('online move hitting 256-chain cap signals chainCapped cleanly to server and clients', async () => {
  const srv = await startTestServer();
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'CapOne');
    c2 = await createGuestClient(srv.baseUrl, 'CapTwo');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));

    await srv.store.runGameTransaction(created.game.id, async (current, tx) => {
      const loopState = createGame();
      loopState.pits.forEach(p => { p.count = 0; });
      const cycleCounts = [2, 1, 0, 1, 2, 0, 1, 0];
      PLAYER_PITS[2].forEach((idx, i) => { loopState.pits[idx].count = cycleCounts[i]; });
      loopState.pits[12].count = 3;
      loopState.currentPlayer = 2;
      tx.updateGame({ ...current, state: loopState });
    });

    const p1Broadcast = new Promise(resolve => {
      c1.socket.on('game:state', payload => {
        if (payload.move) resolve(payload);
      });
    });
    const moveAck = await new Promise(resolve =>
      c2.socket.emit('game:move', { gameId: created.game.id, pit: PLAYER_PITS[2][4], moveSeq: 0 }, resolve)
    );
    assert.equal(moveAck.ok, true);
    assert.equal(moveAck.move.chainCapped, true);
    assert.equal(moveAck.game.state.currentPlayer, 1);

    const broadcast = await p1Broadcast;
    assert.equal(broadcast.move.chainCapped, true);
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('sanitizes nicknames, rate limits POST /api/guest, and gates shop for guests', async () => {
  const srv = await startTestServer({ appOptions: { guestRateLimit: { windowMs: 60_000, max: 2 } } });
  try {
    const res1 = await fetch(`${srv.baseUrl}/api/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '  <Amani>\n  Pro  ', avatar: '🦁' })
    });
    assert.equal(res1.status, 201);
    const { token, user } = await res1.json();
    assert.equal(user.name, 'Amani Pro');

    // Guest cannot call payment endpoints
    const payRes = await fetch(`${srv.baseUrl}/api/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ itemId: 'sc-sm', phone: '254712345678' })
    });
    assert.equal(payRes.status, 403);

    const res2 = await fetch(`${srv.baseUrl}/api/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Second' })
    });
    assert.equal(res2.status, 201);

    const limited = await fetch(`${srv.baseUrl}/api/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Third' })
    });
    assert.equal(limited.status, 429);
  } finally {
    await srv.close();
  }
});

test('enforces room cap and expires abandoned waiting rooms', async () => {
  let fakeNow = 1_000_000;
  const store = createMemoryStore({
    maxRooms: 1,
    waitingTtlMs: 5_000,
    now: () => fakeNow
  });
  await store.createGame('g1', {
    mode: 'online',
    status: 'waiting',
    roomCode: 'AAA111',
    createdAt: new Date(fakeNow),
    updatedAt: new Date(fakeNow)
  });

  await assert.rejects(
    () => store.createGame('g2', { mode: 'online', status: 'waiting', roomCode: 'BBB222', updatedAt: new Date(fakeNow) }),
    { status: 503 }
  );

  // Advance clock past waitingTtlMs: abandoned room expires and frees capacity
  fakeNow += 6_000;
  const created = await store.createGame('g2', {
    mode: 'online',
    status: 'waiting',
    roomCode: 'BBB222',
    updatedAt: new Date(fakeNow)
  });
  assert.equal(created.id, 'g2');
  assert.equal(await store.getGame('g1'), null);
});

test('payments are disabled when running with the in-memory store', async () => {
  const prevSecret = process.env.INTASEND_WEBHOOK_SECRET;
  process.env.INTASEND_WEBHOOK_SECRET = 'test-webhook-secret';
  const srv = await startTestServer();
  try {
    const res = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoice_id: 'inv_mem', state: 'COMPLETE' })
    });
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.match(body.error, /in-memory store/i);

    const health = await (await fetch(`${srv.baseUrl}/api/health`)).json();
    assert.equal(health.paymentsEnabled, false);
  } finally {
    if (prevSecret === undefined) delete process.env.INTASEND_WEBHOOK_SECRET;
    else process.env.INTASEND_WEBHOOK_SECRET = prevSecret;
    await srv.close();
  }
});

test('Firestore payments: pending then COMPLETE credits once, duplicate COMPLETE credits once, wrong amount rejected, unknown state ignored', async () => {
  const prevSecret = process.env.INTASEND_WEBHOOK_SECRET;
  const prevKey = process.env.INTASEND_SECRET_KEY;
  delete process.env.INTASEND_SECRET_KEY;

  const db = createFakeFirestore();
  const store = createFirestoreStore({ db });

  // Fails closed without secret
  delete process.env.INTASEND_WEBHOOK_SECRET;
  const noSecretApp = createApp({ store, firebaseEnabled: true });
  await new Promise(resolve => noSecretApp.server.listen(0, '127.0.0.1', resolve));
  const noSecretUrl = `http://127.0.0.1:${noSecretApp.server.address().port}`;
  try {
    const noSecretRes = await fetch(`${noSecretUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoice_id: 'inv_0', state: 'COMPLETE' })
    });
    assert.equal(noSecretRes.status, 503);
  } finally {
    noSecretApp.cleanupSockets();
    noSecretApp.io.close();
    await new Promise(resolve => noSecretApp.server.close(resolve));
  }

  process.env.INTASEND_WEBHOOK_SECRET = 'test-webhook-secret';
  const fsApp = createApp({ store, firebaseEnabled: true });
  await new Promise(resolve => fsApp.server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${fsApp.server.address().port}`;

  const sendSignedWebhook = async bodyObj => {
    const payload = JSON.stringify(bodyObj);
    const sig = createHmac('sha256', 'test-webhook-secret').update(payload).digest('hex');
    return fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-intasend-signature': sig },
      body: payload
    });
  };

  try {
    const user = await store.upsertUser('u_pay', { name: 'Buyer', avatar: '🦁', isGuest: false });
    const startCoins = user.coins;

    // Seed stored pending purchases (source of truth for coinAmount, userId, and price)
    await db.collection('payments').doc('pay_1').create({
      userId: 'u_pay',
      itemId: 'sc-sm', // 500 coins for 50 KES
      price: 50,
      currency: 'KES',
      status: 'pending',
      providerInvoiceId: 'INV_OK_1'
    });
    await db.collection('payments').doc('pay_bad_amt').create({
      userId: 'u_pay',
      itemId: 'sc-xl', // 3000 coins for 200 KES
      price: 200,
      currency: 'KES',
      status: 'pending',
      providerInvoiceId: 'INV_BAD_AMT'
    });

    // Wrong HMAC rejected
    const badSig = await fetch(`${baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-intasend-signature': 'bad' },
      body: JSON.stringify({ invoice_id: 'INV_OK_1', state: 'COMPLETE', value: '50.00' })
    });
    assert.equal(badSig.status, 401);

    // 1) Unknown state or wrong-case state ignored without marking invoice processed
    const unknownRes = await sendSignedWebhook({ invoice_id: 'INV_OK_1', state: 'completed', value: '50.00' });
    assert.equal(unknownRes.status, 200);
    assert.equal((await unknownRes.json()).ignored, true);
    assert.equal((await store.getUser('u_pay')).coins, startCoins);
    assert.equal((await db.collection('processed_invoices').doc('INV_OK_1').get()).exists, false);

    // 2) PENDING then PROCESSING must NOT mark processed or credit coins
    for (const nonFinal of ['PENDING', 'PROCESSING']) {
      const res = await sendSignedWebhook({ invoice_id: 'INV_OK_1', state: nonFinal, value: '50.00' });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).ignored, true);
      assert.equal((await store.getUser('u_pay')).coins, startCoins);
      assert.equal((await db.collection('processed_invoices').doc('INV_OK_1').get()).exists, false);
    }

    // 3) COMPLETE credits once from stored pending purchase (ignores webhook userId/itemId tampering)
    const complete1 = await sendSignedWebhook({
      invoice_id: 'INV_OK_1',
      state: 'COMPLETE',
      value: '50.00',
      currency: 'KES',
      userId: 'attacker',
      itemId: 'sc-xl'
    });
    assert.equal(complete1.status, 200);
    assert.deepEqual(await complete1.json(), { received: true, duplicate: false, credited: true, coinAmount: 500 });
    assert.equal((await store.getUser('u_pay')).coins, startCoins + 500);
    assert.equal((await db.collection('processed_invoices').doc('INV_OK_1').get()).exists, true);

    // 4) Second COMPLETE on same invoice is idempotent and does not double-credit
    const complete2 = await sendSignedWebhook({
      invoice_id: 'INV_OK_1',
      state: 'COMPLETE',
      value: '50.00',
      currency: 'KES'
    });
    assert.equal(complete2.status, 200);
    assert.deepEqual(await complete2.json(), { received: true, duplicate: true, credited: false });
    assert.equal((await store.getUser('u_pay')).coins, startCoins + 500);

    // 5) Paid amount mismatch is rejected and never credits coins
    const wrongAmt = await sendSignedWebhook({
      invoice_id: 'INV_BAD_AMT',
      state: 'COMPLETE',
      value: '50.00',
      currency: 'KES'
    });
    assert.equal(wrongAmt.status, 400);
    const wrongBody = await wrongAmt.json();
    assert.equal(wrongBody.rejected, true);
    assert.equal(wrongBody.credited, false);
    assert.equal((await store.getUser('u_pay')).coins, startCoins + 500);
    assert.equal((await db.collection('processed_invoices').doc('INV_BAD_AMT').get()).exists, false);
  } finally {
    if (prevSecret === undefined) delete process.env.INTASEND_WEBHOOK_SECRET;
    else process.env.INTASEND_WEBHOOK_SECRET = prevSecret;
    if (prevKey === undefined) delete process.env.INTASEND_SECRET_KEY;
    else process.env.INTASEND_SECRET_KEY = prevKey;
    fsApp.cleanupSockets();
    fsApp.io.close();
    await new Promise(resolve => fsApp.server.close(resolve));
  }
});

test('waiting rooms keep seat on temporary host disconnect and clean up bounded by waiting TTL', async () => {
  const srv = await startTestServer({
    storeOptions: { waitingTtlMs: 220 },
    appOptions: { waitingGraceMs: 120 }
  });
  let host;
  let hostBack;
  let joiner;
  try {
    host = await createGuestClient(srv.baseUrl, 'WaitHost');
    joiner = await createGuestClient(srv.baseUrl, 'WaitJoin');

    const created = await new Promise(resolve => host.socket.emit('room:create', resolve));
    const gameId = created.game.id;
    const roomCode = created.game.roomCode;

    // Host disconnects temporarily -> room stays alive within grace period
    host.socket.close();
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.ok(await srv.store.findWaitingGameByCode(roomCode));

    // Host rejoins via room:rejoin and keeps the room
    hostBack = createClient(srv.baseUrl, { auth: { token: host.token }, transports: ['websocket'], reconnection: false });
    await new Promise(resolve => hostBack.on('connect', resolve));
    const rejoined = await new Promise(resolve => hostBack.emit('room:rejoin', { gameId }, resolve));
    assert.equal(rejoined.ok, true);
    assert.equal(rejoined.game.status, 'waiting');

    // Past waiting grace period without rejoining, room is still still alive now then cleans up
    await new Promise(resolve => setTimeout(resolve, 140));
    assert.ok(await srv.store.findWaitingGameByCode(roomCode));

    // Now drop again and let waiting grace period expire -> room deleted
    hostBack.close();
    await new Promise(resolve => setTimeout(resolve, 180));
    assert.equal(await srv.store.findWaitingGameByCode(roomCode), null);
  } finally {
    host?.socket.close();
    hostBack?.close();
    joiner?.socket.close();
    await srv.close();
  }
});

test('waiting-room disconnect grace is bounded by remaining waiting TTL', async () => {
  const srv = await startTestServer({
    storeOptions: { waitingTtlMs: 80 },
    appOptions: { waitingGraceMs: 60_000 }
  });
  let host;
  try {
    host = await createGuestClient(srv.baseUrl, 'BoundedHost');
    const created = await new Promise(resolve => host.socket.emit('room:create', resolve));
    host.socket.close();
    await new Promise(resolve => setTimeout(resolve, 140));
    assert.equal(await srv.store.getGame(created.game.id), null);
  } finally {
    host?.socket.close();
    await srv.close();
  }
});

test('enforces one open game per user, replaces stale waiting room, rate limits rooms, and uses crypto.randomInt', async () => {
  const socketSrc = fs.readFileSync(new URL('./sockets/game-sockets.js', import.meta.url), 'utf8');
  assert.match(socketSrc, /randomInt/);
  assert.equal(socketSrc.includes('Math.random'), false);

  const srv = await startTestServer({
    appOptions: {
      roomCreateRateLimit: { windowMs: 60_000, max: 3 },
      roomJoinRateLimit: { windowMs: 60_000, max: 2 }
    }
  });
  let u1;
  let u2;
  let u3;
  try {
    u1 = await createGuestClient(srv.baseUrl, 'AbuseOne');
    u2 = await createGuestClient(srv.baseUrl, 'AbuseTwo');
    u3 = await createGuestClient(srv.baseUrl, 'AbuseThree');

    // Room 1 created -> replaced cleanly by Room 2 (one open room per user, replacing stale waiting room)
    const r1 = await new Promise(resolve => u1.socket.emit('room:create', resolve));
    assert.match(r1.game.roomCode, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    const r2 = await new Promise(resolve => u1.socket.emit('room:create', resolve));
    assert.equal(await srv.store.getGame(r1.game.id), null);
    assert.ok(await srv.store.getGame(r2.game.id));

    // User with waiting room cannot join another match until leaving their waiting room
    const u3Room = await new Promise(resolve => u3.socket.emit('room:create', resolve));
    const joinWithWaiting = await new Promise(resolve => u1.socket.emit('room:join', { code: u3Room.game.roomCode }, resolve));
    assert.match(joinWithWaiting.error, /waiting room/i);

    // Rate limit on room:join kicks in after max=2 calls
    await new Promise(resolve => u1.socket.emit('room:join', { code: 'BAD111' }, resolve));
    const joinLimited = await new Promise(resolve => u1.socket.emit('room:join', { code: 'BAD222' }, resolve));
    assert.match(joinLimited.error, /too fast/i);

    // Once u2 joins r2 (making it active), u1 cannot create a second room while match is active
    const joined = await new Promise(resolve => u2.socket.emit('room:join', { code: r2.game.roomCode }, resolve));
    assert.equal(joined.player, 2);
    const blockedCreate = await new Promise(resolve => u1.socket.emit('room:create', resolve));
    assert.match(blockedCreate.error, /active match/i);

    // Rate limit on room:create kicks in after max=3 calls (on u3: 1 created above + 2 more = 3, 4th blocked)
    await new Promise(resolve => u3.socket.emit('room:create', resolve));
    await new Promise(resolve => u3.socket.emit('room:create', resolve));
    const createLimited = await new Promise(resolve => u3.socket.emit('room:create', resolve));
    assert.match(createLimited.error, /too fast/i);
  } finally {
    u1?.socket.close();
    u2?.socket.close();
    u3?.socket.close();
    await srv.close();
  }
});

test('leaderboard excludes guests and early forfeit before minimum moves awards no points or coins', async () => {
  const srv = await startTestServer();
  let c1;
  let c2;
  try {
    await srv.store.upsertUser('reg_1', { name: 'RankedStar', avatar: '🦁', isGuest: false, wins: 2, points: 250 });
    c1 = await createGuestClient(srv.baseUrl, 'GuestChamp');
    c2 = await createGuestClient(srv.baseUrl, 'GuestRival');

    // Early forfeit before MIN_FORFEIT_MOVES (moveSeq = 1 < 4) must NOT award coins/points/wins
    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));
    const startCoins = (await srv.store.getUser(c1.user.id)).coins;
    await new Promise(resolve => c1.socket.emit('game:move', { gameId: created.game.id, pit: 12, moveSeq: 0 }, resolve));

    const earlyResign = await new Promise(resolve => c2.socket.emit('room:leave', { gameId: created.game.id }, resolve));
    assert.equal(earlyResign.game.awarded, false);
    const afterEarly = await srv.store.getUser(c1.user.id);
    assert.equal(afterEarly.wins, 0);
    assert.equal(afterEarly.points, 0);
    assert.equal(afterEarly.coins, startCoins);

    // Match with >= MIN_FORFEIT_MOVES (moveSeq >= 4) awards the forfeit win, points, and coins
    const r2 = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: r2.game.roomCode }, resolve));
    await srv.store.runGameTransaction(r2.game.id, async (current, tx) => {
      tx.updateGame({ ...current, moveSeq: MIN_FORFEIT_MOVES });
    });
    const fullResign = await new Promise(resolve => c2.socket.emit('room:leave', { gameId: r2.game.id }, resolve));
    assert.equal(fullResign.game.awarded, true);
    const afterFull = await srv.store.getUser(c1.user.id);
    assert.equal(afterFull.wins, 1);
    assert.ok(afterFull.points >= 100);
    assert.ok(afterFull.coins > startCoins);

    // Even with points > 0, guest user must NEVER appear on /api/leaderboard
    const lbRes = await fetch(`${srv.baseUrl}/api/leaderboard`);
    const lb = await lbRes.json();
    assert.ok(lb.players.some(p => p.name === 'RankedStar'));
    assert.equal(lb.players.some(p => p.name === 'GuestChamp'), false);
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('production CORS rejects arbitrary LAN origin while non-production allows it', async () => {
  const prodSrv = await startTestServer({
    appOptions: { isProduction: true, webOrigin: 'https://stonepit.example' }
  });
  const devSrv = await startTestServer({
    appOptions: { isProduction: false, webOrigin: 'http://localhost:5173' }
  });
  try {
    const prodRes = await fetch(`${prodSrv.baseUrl}/api/health`, {
      headers: { Origin: 'http://192.168.1.50:5173' }
    });
    assert.equal(prodRes.headers.get('access-control-allow-origin'), null);

    const devRes = await fetch(`${devSrv.baseUrl}/api/health`, {
      headers: { Origin: 'http://192.168.1.50:5173' }
    });
    assert.equal(devRes.headers.get('access-control-allow-origin'), 'http://192.168.1.50:5173');
  } finally {
    await prodSrv.close();
    await devSrv.close();
  }
});

test('prunes stickerHits, roomCreateHits, and roomJoinHits maps on periodic timer', async () => {
  let fakeNow = 1_000_000;
  const srv = await startTestServer({
    appOptions: {
      now: () => fakeNow,
      rateLimitPruneIntervalMs: 30
    }
  });
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'PruneOne');
    c2 = await createGuestClient(srv.baseUrl, 'PruneTwo');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));
    await new Promise(resolve => c1.socket.emit('game:sticker', { gameId: created.game.id, emoji: '🔥' }, resolve));

    assert.deepEqual(srv.cleanupSockets.stats().rateLimitKeys, {
      sticker: 1,
      roomCreate: 1,
      roomJoin: 1
    });

    // Advance injected clock past all rate-limit windows (10s & 60s) and let periodic timer prune
    fakeNow += 70_000;
    await new Promise(resolve => setTimeout(resolve, 80));

    assert.deepEqual(srv.cleanupSockets.stats().rateLimitKeys, {
      sticker: 0,
      roomCreate: 0,
      roomJoin: 0
    });
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});

test('user whose game expired or was abandoned can immediately create or join a new room', async () => {
  let fakeNow = 1_000_000;
  const srv = await startTestServer({
    storeOptions: { waitingTtlMs: 200, activeTtlMs: 200, now: () => fakeNow },
    appOptions: { reconnectGraceMs: 80, waitingGraceMs: 5_000 }
  });
  let pA;
  let pB;
  let c3;
  let pARec;
  let pBRec;
  try {
    pA = await createGuestClient(srv.baseUrl, 'SameUserA');
    pB = await createGuestClient(srv.baseUrl, 'SameUserB');
    c3 = await createGuestClient(srv.baseUrl, 'RecycleThree');

    // 1) Active match abandoned when both players disconnect past grace period
    const rA = await new Promise(resolve => pA.socket.emit('room:create', resolve));
    await new Promise(resolve => pB.socket.emit('room:join', { code: rA.game.roomCode }, resolve));
    pA.socket.close();
    pB.socket.close();
    await new Promise(resolve => setTimeout(resolve, 160));
    assert.equal((await srv.store.getGame(rA.game.id)).endReason, 'abandoned');

    pARec = createClient(srv.baseUrl, { auth: { token: pA.token }, transports: ['websocket'], reconnection: false });
    pBRec = createClient(srv.baseUrl, { auth: { token: pB.token }, transports: ['websocket'], reconnection: false });
    await Promise.all([
      new Promise(resolve => pARec.on('connect', resolve)),
      new Promise(resolve => pBRec.on('connect', resolve))
    ]);

    const afterAbandonCreate = await new Promise(resolve => pARec.emit('room:create', resolve));
    assert.ok(afterAbandonCreate.game.roomCode);
    const afterAbandonJoin = await new Promise(resolve => pBRec.emit('room:join', { code: afterAbandonCreate.game.roomCode }, resolve));
    assert.equal(afterAbandonJoin.player, 2);

    // 2) Active match expires cleanly when clock passes activeTtlMs -> same users immediately create or join
    fakeNow += 500;
    srv.store.sweepExpiredGames();
    assert.equal(await srv.store.getGame(afterAbandonCreate.game.id), null);

    const c3Room = await new Promise(resolve => c3.socket.emit('room:create', resolve));
    const afterExpireJoin = await new Promise(resolve => pBRec.emit('room:join', { code: c3Room.game.roomCode }, resolve));
    assert.equal(afterExpireJoin.player, 2);
    const afterExpireCreate = await new Promise(resolve => pARec.emit('room:create', resolve));
    assert.ok(afterExpireCreate.game.roomCode);
  } finally {
    pA?.socket.close();
    pB?.socket.close();
    pARec?.close();
    pBRec?.close();
    c3?.socket.close();
    await srv.close();
  }
});

test('200-ply limit sweeps remaining stones to owners and finishes online match', async () => {
  const srv = await startTestServer();
  let c1;
  let c2;
  try {
    c1 = await createGuestClient(srv.baseUrl, 'PlyOnlineOne');
    c2 = await createGuestClient(srv.baseUrl, 'PlyOnlineTwo');

    const created = await new Promise(resolve => c1.socket.emit('room:create', resolve));
    await new Promise(resolve => c2.socket.emit('room:join', { code: created.game.roomCode }, resolve));

    await srv.store.runGameTransaction(created.game.id, async (current, tx) => {
      const state = createGame();
      state.pits.forEach(p => { p.count = 0; });
      state.pits[12].count = 1;
      state.pits[8].count = 3;
      state.pits[0].count = 2;
      state.plies = MAX_PLIES - 1;
      state.currentPlayer = 1;
      tx.updateGame({ ...current, state });
    });

    const p2StatePromise = new Promise(resolve => c2.socket.once('game:state', resolve));
    const moveAck = await new Promise(resolve =>
      c1.socket.emit('game:move', { gameId: created.game.id, pit: 12, moveSeq: 0 }, resolve)
    );
    assert.equal(moveAck.ok, true);
    assert.equal(moveAck.game.status, 'finished');
    assert.equal(moveAck.game.endReason, 'max_plies');
    assert.equal(moveAck.game.winner, 1);
    assert.equal(moveAck.game.state.plies, MAX_PLIES);
    assert.ok(moveAck.game.state.pits.every(p => p.count === 0));
    assert.deepEqual(moveAck.game.state.scores, { 1: 4, 2: 2 });

    const broadcast = await p2StatePromise;
    assert.equal(broadcast.game.endReason, 'max_plies');
    assert.equal(broadcast.game.status, 'finished');
  } finally {
    c1?.socket.close();
    c2?.socket.close();
    await srv.close();
  }
});
