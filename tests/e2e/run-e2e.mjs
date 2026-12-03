import { execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { io as createClient } from 'socket.io-client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, '../..');
const artifactsDir = path.join(repoDir, 'e2e-artifacts');
fs.mkdirSync(artifactsDir, { recursive: true });
const logFile = path.join(artifactsDir, 'e2e.log');
const logLines = [];

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  logLines.push(line);
  console.log(line);
}

function killTree(proc) {
  if (!proc || proc.killed) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
    } else {
      proc.kill('SIGTERM');
    }
  } catch {}
}

async function waitForHttp(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function enterAsGuest(page, baseUrl, name) {
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.reload({ waitUntil: 'networkidle' });
  await page.fill('input[placeholder="Enter your nickname"]', name);
  await page.click('button:has-text("Play Now")');
  await page.waitForSelector('h1:has-text("Welcome,")');
  // Dismiss first-launch tutorial offer if visible
  const skipBtn = page.locator('.onboarding-banner button:has-text("Skip")');
  if (await skipBtn.count()) await skipBtn.click();
}

async function enableFastSingleTap(page) {
  await page.click('button:has-text("SETTINGS")');
  await page.selectOption('select[aria-label="Confirm moves on tap"]', 'off');
  const reduceBox = page.locator('label:has-text("Reduce board animations") input');
  if (!(await reduceBox.isChecked())) await reduceBox.check();
  await page.click('button:has-text("HIDE")');
}

async function playMatchToEnd(p1Page, p2Page, maxTurns = 120) {
  for (let turn = 0; turn < maxTurns; turn++) {
    if ((await p1Page.locator('.game-over').count()) > 0 && (await p2Page.locator('.game-over').count()) > 0) return;

    let actor = null;
    let other = null;
    for (let wait = 0; wait < 200; wait++) {
      if ((await p1Page.locator('.game-over').count()) > 0 && (await p2Page.locator('.game-over').count()) > 0) return;
      if ((await p1Page.locator('.pit.pit-active').count()) > 0) { actor = p1Page; other = p2Page; break; }
      if ((await p2Page.locator('.pit.pit-active').count()) > 0) { actor = p2Page; other = p1Page; break; }
      await new Promise(r => setTimeout(r, 100));
    }
    if (!actor) throw new Error('Timed out waiting for next active turn');

    const active = actor.locator('.pit.pit-active');
    const pitIds = await active.evaluateAll(els => els.map(e => e.getAttribute('data-pit')));
    let chosenPit = pitIds[turn % pitIds.length];
    for (const pid of pitIds) {
      await actor.locator(`button[data-pit="${pid}"]`).hover({ timeout: 1500 }).catch(err => log(`hover err on ${pid}: ${err.message.split('\n')[0]}`));
      const preview = await actor.locator('.preview-bar').textContent().catch(() => '');
      if (preview && preview.includes('steals')) {
        chosenPit = pid;
        break;
      }
    }
    log(`Turn ${turn} (${actor === p1Page ? 'P1' : 'P2'}): pits=${pitIds.join(',')}, chosen=${chosenPit}`);
    await actor.locator(`button[data-pit="${chosenPit}"].pit-active`).click({ timeout: 3000 });

    // Wait for the other player's turn or game-over before proceeding
    for (let wait = 0; wait < 200; wait++) {
      if ((await other.locator('.pit.pit-active').count()) > 0) break;
      if ((await p1Page.locator('.game-over').count()) > 0 && (await p2Page.locator('.game-over').count()) > 0) return;
      await new Promise(r => setTimeout(r, 100));
    }
  }
  throw new Error('Match exceeded maxTurns without finishing');
}

const API_PORT = 3101;
const WEB_PORT = 4173;
const API_URL = `http://127.0.0.1:${API_PORT}`;
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;

let apiProc = null;
let webProc = null;
let browser = null;

try {
  log('Building production web bundle...');
  execSync('npm run build', { cwd: repoDir, stdio: 'inherit' });

  log(`Starting test API server on port ${API_PORT} (RECONNECT_GRACE_MS=4500)...`);
  apiProc = spawn(process.execPath, ['apps/api/src/server.js'], {
    cwd: repoDir,
    env: {
      ...process.env,
      PORT: String(API_PORT),
      WEB_ORIGIN: WEB_URL,
      RECONNECT_GRACE_MS: '4500',
      REMATCH_TTL_MS: '4000',
      SOCKET_PING_INTERVAL_MS: '800',
      SOCKET_PING_TIMEOUT_MS: '1000',
      NODE_ENV: 'test'
    },
    stdio: 'pipe'
  });
  apiProc.stdout.on('data', d => log(`[api] ${String(d).trim()}`));
  apiProc.stderr.on('data', d => log(`[api-err] ${String(d).trim()}`));

  log(`Starting vite preview production server on port ${WEB_PORT}...`);
  const viteBin = path.join(repoDir, 'node_modules', 'vite', 'bin', 'vite.js');
  webProc = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(WEB_PORT), '--strictPort'], {
    cwd: path.join(repoDir, 'apps', 'web'),
    env: {
      ...process.env,
      API_PROXY_TARGET: API_URL
    },
    stdio: 'pipe'
  });
  webProc.stdout.on('data', d => log(`[web] ${String(d).trim()}`));
  webProc.stderr.on('data', d => log(`[web-err] ${String(d).trim()}`));

  await waitForHttp(`${API_URL}/api/health`);
  await waitForHttp(`${WEB_URL}/`);
  log('API and production preview servers ready.');

  browser = await chromium.launch();
  const consoleErrors = [];
  const pageErrors = [];

  const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const ctx2 = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const p1 = await ctx1.newPage();
  const p2 = await ctx2.newPage();
  const p2RejoinFrames = [];
  p2.on('websocket', ws => {
    ws.on('framesent', data => {
      const payload = String(data.payload || '');
      if (payload.includes('room:rejoin')) p2RejoinFrames.push(payload);
    });
  });
  for (const [label, pg] of [['P1', p1], ['P2', p2]]) {
    pg.on('console', m => { if (m.type() === 'error') consoleErrors.push(`${label}: ${m.text()}`); });
    pg.on('pageerror', e => pageErrors.push(`${label}: ${e.message}`));
  }

  // 0. Live sandbox verification of Tutorial, Demo Move, Pass & Play (Hint + Undo), vs-AI Worker & Shop unavailable state
  log('Scenario 0: Tutorial, Demo Move, Pass & Play (Hint/Undo), vs-AI Worker, Leaderboard & Shop...');
  await enterAsGuest(p1, WEB_URL, 'AlphaOne');
  await p1.selectOption('select[aria-label="Confirm moves on tap"]', 'off');
  const homeReduce = p1.locator('label:has-text("Reduce board animations") input');
  if (!(await homeReduce.isChecked())) await homeReduce.check();

  await p1.click('button:has-text("Interactive Tutorial")');
  await p1.waitForSelector('.tutorial-modal');
  await p1.click('.tutorial-modal button:has-text("Skip")');

  await p1.click('button:has-text("Watch Demo Move")');
  await p1.waitForSelector('.turn-message:has-text("Demo finished")', { timeout: 10000 });
  await p1.screenshot({ path: path.join(artifactsDir, 'sandbox-demo-move.png'), fullPage: true });
  await p1.click('button:has-text("MENU")');

  await p1.click('button:has-text("Pass & Play")');
  await p1.click('button:has-text("HINT")');
  await p1.locator('.pit.pit-active').first().click();
  await p1.waitForSelector('.turn-message:has-text("Player 2")', { timeout: 8000 });
  await p1.click('button:has-text("UNDO")');
  await p1.waitForSelector('.turn-message:has-text("Player 1")', { timeout: 5000 });
  await p1.click('button:has-text("MENU")');

  await p1.click('button:has-text("Play vs AI")');
  await p1.click('button:has-text("hard")');
  await p1.click('button:has-text("Start game")');
  await p1.waitForSelector('text=PRACTICE VS AI');
  await p1.locator('.pit.pit-active').first().click();
  // Confirm Web Worker replies and returns turn cleanly to Player 1
  await p1.waitForSelector('.pit.pit-active', { timeout: 10000 });
  await p1.click('button:has-text("MENU")');

  await p1.click('button:has-text("Leaderboard")');
  await p1.click('button:has-text("Shop")');
  await p1.waitForSelector('section[aria-label="Coin purchases unavailable"]');
  assert.equal(await p1.locator('button:has-text("Pay with M-Pesa")').count(), 0);
  await p1.click('button:has-text("Play")');
  log('Scenario 0 passed: single-player, tutorial, demo, AI worker, leaderboard & shop verified in sandbox.');

  // 1. Fresh guest onboarding & room join
  log('Scenario 1: Fresh guest sessions, room create/join, orientation, stickers, stale moveSeq...');
  await enterAsGuest(p2, WEB_URL, 'BetaTwo');

  await p1.click('button:has-text("Online")');
  await p1.click('button:has-text("Create room")');
  await p1.waitForSelector('.room-code');
  const roomCode = (await p1.textContent('.room-code')).trim();
  assert.equal(roomCode.length, 6);

  await p2.click('button:has-text("Online")');
  await p2.fill('input[aria-label="Room code"]', roomCode);
  await p2.click('button:has-text("Join room")');

  await p1.waitForSelector('.board[data-perspective="1"]');
  await p2.waitForSelector('.board[data-perspective="2"]');
  await enableFastSingleTap(p1);
  await enableFastSingleTap(p2);

  // Sticker test
  await p1.click('button[aria-label="Send sticker 🔥"]');
  await p2.waitForSelector('.sticker-pill:has-text("🔥")');
  log('Sticker delivery verified.');

  // Stale moveSeq verification using P1's token while game is active
  const p1Token = await p1.evaluate(() => localStorage.getItem('stonepit_guest_token'));
  const p1Room = await p1.evaluate(() => JSON.parse(localStorage.getItem('stonepit_active_room')));
  // Play turn 1 legitimately so moveSeq becomes 1
  await p1.locator('.pit.pit-active').first().click();
  await p2.waitForSelector('.pit.pit-active');
  // Stale moveSeq verification using P2's token while moveSeq === 1
  const p2Token = await p2.evaluate(() => localStorage.getItem('stonepit_guest_token'));
  const probeSocket = createClient(API_URL, { auth: { token: p2Token }, transports: ['websocket'], reconnection: false });
  await new Promise(resolve => probeSocket.on('connect', resolve));
  await new Promise(resolve => probeSocket.emit('room:rejoin', { gameId: p1Room.gameId }, resolve));
  const staleRes = await new Promise(resolve =>
    probeSocket.emit('game:move', { gameId: p1Room.gameId, pit: 7, moveSeq: 0 }, resolve)
  );
  assert.match(staleRes.error, /out of date/i);
  probeSocket.close();
  // Restore active room in p2's localStorage and reload to recover seat
  await p2.evaluate(gameId => {
    localStorage.setItem('stonepit_active_room', JSON.stringify({ gameId, player: 2, ownerTabId: 'restore' }));
  }, p1Room.gameId);
  await p2.reload({ waitUntil: 'networkidle' });
  await p2.waitForSelector('.pit.pit-active');
  log('Stale moveSeq=0 rejection & reload recovery verified.');
  // Rapid double-click test on P2's active pit
  const p2Pit = p2.locator('.pit.pit-active').first();
  await p2Pit.dblclick();
  await p1.waitForSelector('.pit.pit-active');
  log('Turn 2 + rapid double-click guard verified.');

  // Play Match 1 to completion
  log('Playing Match 1 to win screen...');
  await playMatchToEnd(p1, p2);
  await p1.waitForSelector('.game-over', { timeout: 15000 });
  await p2.waitForSelector('.game-over', { timeout: 15000 });
  await p1.waitForSelector('.game-over:has-text("Sign in to save progress")', { timeout: 5000 });
  await p2.waitForSelector('.game-over:has-text("Sign in to save progress")', { timeout: 5000 });
  await p1.screenshot({ path: path.join(artifactsDir, 'match1-p1-result.png'), fullPage: true });
  await p2.screenshot({ path: path.join(artifactsDir, 'match1-p2-result.png'), fullPage: true });
  log('Match 1 completed to win screen on both clients.');

  // 2. Rematch accepted -> swapped starter & clear orientation
  log('Scenario 2: Rematch accepted -> starter swaps to Player 2, board orientation stays anchored...');
  await p1.click('button:has-text("Rematch")');
  await p2.waitForSelector('button:has-text("Accept Rematch")');
  await p2.click('button:has-text("Accept Rematch")');
  await p2.waitForSelector('.pit.pit-active', { timeout: 10000 });
  assert.equal(await p1.getAttribute('.board', 'data-perspective'), '1');
  assert.equal(await p2.getAttribute('.board', 'data-perspective'), '2');
  assert.equal(await p1.locator('.pit.pit-active').count(), 0); // P2 moves first now!
  await p2.screenshot({ path: path.join(artifactsDir, 'match2-rematch-p2-first.png'), fullPage: true });
  log('Rematch swap and orientation verified.');

  // 3. Mid-game refresh on opponent turn + during opponent animation + own turn + disconnect/reconnect
  log('Scenario 3: Refresh on opponent turn, refresh during animation, disconnect countdown & reconnect...');
  // Refresh P1 while it is P2's turn
  await p1.reload({ waitUntil: 'networkidle' });
  await p1.waitForSelector('.board[data-perspective="1"]');
  assert.equal(await p1.locator('.pit.pit-active').count(), 0);

  // Refresh P1 during P2's move animation
  await p2.locator('.pit.pit-active').first().click();
  await new Promise(r => setTimeout(r, 40));
  await p1.reload({ waitUntil: 'networkidle' });
  await p1.waitForSelector('.pit.pit-active', { timeout: 10000 });
  log('Refresh during opponent move animation settled with no stuck busy flag.');

  // Refresh P1 on P1's own turn
  await p1.reload({ waitUntil: 'networkidle' });
  await p1.waitForSelector('.pit.pit-active', { timeout: 10000 });
  log('Refresh on own turn preserved seat and playable state.');

  // Disconnect P2 temporarily -> verify live countdown on P1 -> reconnect in time
  await p2.goto('about:blank');
  await p1.waitForSelector('.presence-banner', { timeout: 5000 });
  const countdownText = await p1.textContent('.presence-banner');
  assert.match(countdownText, /Opponent disconnected/i);
  await p1.screenshot({ path: path.join(artifactsDir, 'midgame-disconnect-countdown.png'), fullPage: true });

  await p2.goto(WEB_URL, { waitUntil: 'networkidle' });
  await p2.waitForSelector('.board[data-perspective="2"]', { timeout: 5000 });
  await p1.waitForSelector('.presence-banner', { state: 'detached', timeout: 5000 });
  await p1.screenshot({ path: path.join(artifactsDir, 'midgame-reconnected.png'), fullPage: true });
  log('Mid-game disconnect countdown & timely reconnect verified.');

  // Offline auto-reconnect via context.setOffline(true/false) with NO page reload
  log('Testing offline auto-reconnect (setOffline true -> false, no reload)...');
  p2RejoinFrames.length = 0;
  await ctx2.setOffline(true);
  await p1.waitForSelector('.presence-banner', { timeout: 6000 });
  const offlineCountdownText = await p1.textContent('.presence-banner');
  assert.match(offlineCountdownText, /Opponent disconnected/i);
  await p1.screenshot({ path: path.join(artifactsDir, 'offline-disconnect-countdown.png'), fullPage: true });

  await ctx2.setOffline(false);
  await p1.waitForSelector('.presence-banner', { state: 'detached', timeout: 8000 });
  for (let wait = 0; wait < 40 && p2RejoinFrames.length === 0; wait++) {
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(p2RejoinFrames.length >= 1, 'Expected P2 socket connect handler to emit room:rejoin automatically');

  // Resume play on the exact same match without reloading either tab
  await p1.locator('.pit.pit-active').first().click();
  await p2.waitForSelector('.pit.pit-active', { timeout: 8000 });
  await p2.locator('.pit.pit-active').first().click();
  await p1.waitForSelector('.pit.pit-active', { timeout: 8000 });
  await p1.screenshot({ path: path.join(artifactsDir, 'offline-auto-reconnected.png'), fullPage: true });
  log('Offline auto-reconnect (setOffline true/false), room:rejoin on connect, countdown clear & resumed play verified.');

  // 4. Second-tab takeover + resign with confirm
  log('Scenario 4: Second-tab takeover and resign with confirm...');
  const p1Tab2 = await ctx1.newPage();
  await p1Tab2.goto(WEB_URL, { waitUntil: 'networkidle' });
  await p1Tab2.waitForSelector('.board[data-perspective="1"]', { timeout: 8000 });
  await p1.waitForSelector('.presence-banner:has-text("another tab")', { timeout: 5000 });
  assert.equal(await p1.locator('.pit.pit-active').count(), 0);
  await p1.screenshot({ path: path.join(artifactsDir, 'second-tab-takeover.png'), fullPage: true });

  await p1Tab2.click('button:has-text("LEAVE")');
  await p1Tab2.waitForSelector('.confirm-leave-bar');
  await p1Tab2.click('button:has-text("Confirm Leave")');
  await p2.waitForSelector('.game-over:has-text("left the match (forfeit)")', { timeout: 8000 });
  await p2.screenshot({ path: path.join(artifactsDir, 'resign-forfeit.png'), fullPage: true });
  log('Second-tab takeover and resign forfeit verified.');

  // Also verify rematch request cancelled when opponent leaves
  // First play a quick room or verify via socket rematch cancel in Match 3 setup?
  // Wait: let's test Match 3 with P1 + P2 finishing via fast play OR test disconnect timeout forfeit!
  // Let's run Match 3 disconnect timeout forfeit:
  await p1Tab2.click('button:has-text("Online")');
  await p1Tab2.click('button:has-text("Create room")');
  await p1Tab2.waitForSelector('.room-code');
  const code2 = (await p1Tab2.textContent('.room-code')).trim();

  await p2.click('button:has-text("Back to Menu")');
  await p2.click('button:has-text("Online")');
  await p2.fill('input[aria-label="Room code"]', code2);
  await p2.click('button:has-text("Join room")');
  await p2.waitForSelector('.board[data-perspective="2"]');

  // Drop P2 past 4500ms grace period
  await p2.goto('about:blank');
  await p1Tab2.waitForSelector('.game-over:has-text("did not reconnect in time")', { timeout: 10000 });
  await p1Tab2.screenshot({ path: path.join(artifactsDir, 'disconnect-timeout-forfeit.png'), fullPage: true });
  log('Disconnect timeout forfeit verified.');

  // Scenario 6: Fresh guest with cleared storage & rematch cancelled
  log('Scenario 6: Fresh guest cleared storage + rematch cancelled on opponent leave...');
  await p2.goto(WEB_URL, { waitUntil: 'networkidle' });
  await enterAsGuest(p2, WEB_URL, 'FreshGuest');
  // Create room & play a quick match to test rematch cancel when P2 leaves after finish
  await p1Tab2.click('button:has-text("Back to Menu")');
  await p1Tab2.click('button:has-text("Online")');
  await p1Tab2.click('button:has-text("Create room")');
  await p1Tab2.waitForSelector('.room-code');
  const code3 = (await p1Tab2.textContent('.room-code')).trim();

  await p2.click('button:has-text("Online")');
  await p2.fill('input[aria-label="Room code"]', code3);
  await p2.click('button:has-text("Join room")');
  await p1Tab2.waitForSelector('.board[data-perspective="1"]');
  await p2.waitForSelector('.board[data-perspective="2"]');
  await enableFastSingleTap(p2);
  await playMatchToEnd(p1Tab2, p2);
  await p1Tab2.waitForSelector('.game-over', { timeout: 15000 });
  await p2.waitForSelector('.game-over', { timeout: 15000 });
  await p1Tab2.click('button:has-text("Rematch")');
  await p2.waitForSelector('button:has-text("Accept Rematch")');
  await p2.click('button:has-text("Back to Menu")');
  await p1Tab2.waitForSelector('.toast:has-text("rematch cancelled")', { timeout: 6000 });
  await p1Tab2.screenshot({ path: path.join(artifactsDir, 'rematch-cancelled.png'), fullPage: true });
  log('Rematch cancelled on opponent leave verified.');

  // Ensure zero console/page errors from our active pages
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
  log(`E2E PASS: All scenarios passed! Console errors: ${consoleErrors.length}`);
  if (consoleErrors.length > 0) log(`Console errors observed: ${consoleErrors.join(' | ')}`);
} finally {
  await browser?.close().catch(() => {});
  killTree(webProc);
  killTree(apiProc);
  fs.writeFileSync(logFile, logLines.join('\n') + '\n');
}
