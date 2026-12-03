import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { io as createClient } from 'socket.io-client';
import { createApp } from './app.js';
import { createMemoryStore } from './store/memory-store.js';

async function startTestServer({ storeOptions, appOptions } = {}) {
  const store = createMemoryStore(storeOptions);
  const { server, io } = createApp({ store, firebaseEnabled: false, ...appOptions });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = async () => {
    io.close();
    await new Promise(resolve => server.close(resolve));
  };
  return { baseUrl, close, store };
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

    // Stale moveSeq is rejected
    const stale = await new Promise(resolve =>
      s2.emit('game:move', { gameId: created.game.id, pit: 7, moveSeq: 0 }, resolve)
    );
    assert.match(stale.error, /out of date/i);
  } finally {
    s1?.close();
    s2?.close();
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

test('payment webhook fails closed without secret, verifies raw HMAC, and is idempotent on replay', async () => {
  const prevSecret = process.env.INTASEND_WEBHOOK_SECRET;
  const prevKey = process.env.INTASEND_SECRET_KEY;
  delete process.env.INTASEND_WEBHOOK_SECRET;
  delete process.env.INTASEND_SECRET_KEY;

  const srvNoSecret = await startTestServer();
  try {
    const noSecretRes = await fetch(`${srvNoSecret.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invoice_id: 'inv_0', state: 'completed' })
    });
    assert.equal(noSecretRes.status, 503);
  } finally {
    await srvNoSecret.close();
  }

  process.env.INTASEND_WEBHOOK_SECRET = 'test-webhook-secret';
  const srv = await startTestServer();
  try {
    const user = await srv.store.upsertUser('u_pay', { name: 'Buyer', avatar: '🦁' });
    const startCoins = user.coins;

    const payload = JSON.stringify({ invoice_id: 'inv_123', state: 'completed', userId: 'u_pay', itemId: 'sc-sm' });
    const bad = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-intasend-signature': 'bad' },
      body: payload
    });
    assert.equal(bad.status, 401);

    const sig = createHmac('sha256', 'test-webhook-secret').update(payload).digest('hex');
    const first = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-intasend-signature': sig },
      body: payload
    });
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { received: true, duplicate: false, credited: true });
    assert.equal((await srv.store.getUser('u_pay')).coins, startCoins + 500);

    // Replayed webhook must not double-credit
    const replay = await fetch(`${srv.baseUrl}/api/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-intasend-signature': sig },
      body: payload
    });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { received: true, duplicate: true, credited: false });
    assert.equal((await srv.store.getUser('u_pay')).coins, startCoins + 500);
  } finally {
    if (prevSecret === undefined) delete process.env.INTASEND_WEBHOOK_SECRET;
    else process.env.INTASEND_WEBHOOK_SECRET = prevSecret;
    if (prevKey === undefined) delete process.env.INTASEND_SECRET_KEY;
    else process.env.INTASEND_SECRET_KEY = prevKey;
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
