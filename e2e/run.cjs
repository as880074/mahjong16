/**
 * 端對端測試(goal.md I1–I3)。對著「打包好的前端 + 真伺服器」跑真瀏覽器:
 *   1. 單人練習:一次點擊開局 → 打完一局 → 結算 → 再來一局;途中重新整理頁面
 *   2. 四個瀏覽器同桌:開房、用連結加入、準備、開打、四家都看到同一份結算
 *   3. 斷網 10 秒後回來,牌局接續
 * 用法:先 pnpm build,再 node e2e/run.cjs [practice|multi|offline ...]
 */
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.E2E_PORT || 3100);
/** 設了 E2E_URL 就不自己開伺服器,直接測那個網址(例如經過 HTTPS 反向代理的部署)。 */
const EXTERNAL = process.env.E2E_URL || null;
const URL = EXTERNAL || `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.E2E_SHOTS || null;
const GPU = ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT: ' + msg);
}

async function startServer() {
  if (EXTERNAL) return { child: { kill() {} }, log: () => '' };
  const child = spawn('node', ['--import', 'tsx', 'src/main.ts'], {
    cwd: path.join(ROOT, 'apps/server'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', BOT_DELAY_MS: process.env.BOT_DELAY_MS || '120' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${URL}/api/health`);
      if (r.ok) return { child, log: () => log };
    } catch {}
    await sleep(100);
  }
  child.kill();
  throw new Error('server did not start:\n' + log);
}

async function newPlayer(browser, name, viewport = { width: 1280, height: 720 }) {
  const ctx = await browser.newContext({ viewport, ignoreHTTPSErrors: true });
  const page = await ctx.newPage();
  const errors = [];
  const sockets = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED|Failed to load resource|WebSocket connection/.test(m.text())) errors.push(`[${name}] ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`[${name}] PAGEERROR ${e.message}`));
  page.on('websocket', (ws) => sockets.push(ws.url()));
  return { name, ctx, page, errors, sockets, discards: 0, claims: 0 };
}

const handCount = (page) => page.locator('.hand-tile').count();
const resultShown = async (page) => (await page.locator('.result').count()) > 0;

/** 走一步:能胡就胡、有回應就交替碰吃/過、輪到自己就打最右邊那張。回傳是否做了事。 */
async function step(p) {
  const { page } = p;
  const win = page.locator('.act-win:not([disabled])');
  if (await win.count()) {
    await win.first().click().catch(() => {});
    return true;
  }
  const pass = page.locator('.actions[aria-label="回應棄牌"] .act-pass:not([disabled])');
  if (await pass.count()) {
    const meld = page.locator('.act-pong:not([disabled]), .act-chi:not([disabled])');
    if (p.claims % 2 === 0 && (await meld.count())) await meld.first().click().catch(() => {});
    else await pass.click().catch(() => {});
    p.claims++;
    return true;
  }
  const live = page.locator('.hand-live .hand-tile:not(.hand-no)');
  const n = await live.count();
  if (n > 0) {
    const t = live.nth(n - 1);
    await t.click().catch(() => {});
    await t.click({ timeout: 1500 }).catch(() => {});
    p.discards++;
    return true;
  }
  return false;
}

async function playUntilResult(players, { timeoutMs = 300000, onTick } = {}) {
  const t0 = Date.now();
  await Promise.all(
    players.map(async (p) => {
      while (Date.now() - t0 < timeoutMs) {
        if (await resultShown(p.page)) return;
        if (onTick) await onTick(p);
        const acted = await step(p);
        await p.page.waitForTimeout(acted ? 200 : 100);
      }
      throw new Error(`[${p.name}] hand did not finish in ${timeoutMs}ms`);
    }),
  );
}

const shot = async (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, name + '.png') });

// ---------------------------------------------------------------- 1. 單人練習
async function testPractice(browser) {
  const p = await newPlayer(browser, 'solo');
  await p.page.goto(URL);
  await p.page.getByRole('button', { name: /馬上開打/ }).click(); // 進站後 1 次點擊
  await p.page.waitForSelector('.hand-row', { timeout: 15000 });
  await p.page.waitForSelector('canvas');
  let reloaded = false;
  await playUntilResult([p], {
    onTick: async (pl) => {
      if (reloaded || pl.discards < 3) return;
      const live = await pl.page.locator('.hand-live .hand-tile:not(.hand-no)').count();
      if (!live) return;
      reloaded = true;
      const before = await handCount(pl.page);
      await shot(pl.page, 'practice-midgame');
      await pl.page.reload();
      await pl.page.waitForSelector('.hand-row', { timeout: 15000 });
      await pl.page.waitForTimeout(1200);
      const after = await handCount(pl.page);
      assert(before === after, `hand size changed across reload: ${before} -> ${after}`);
      const cancel = pl.page.getByRole('button', { name: '取消託管' });
      if (await cancel.count()) await cancel.click();
    },
  });
  assert(reloaded, 'never reached the mid-hand reload');
  await p.page.waitForTimeout(500);
  await shot(p.page, 'practice-result');
  const title = (await p.page.locator('#result-title').textContent()) || '';
  assert(title.length > 0, 'result title empty');
  await p.page.getByRole('button', { name: '再來一局' }).click();
  await p.page.waitForSelector('.result', { state: 'detached', timeout: 10000 });
  await p.page.waitForSelector('.hand-row');
  assert(p.errors.length === 0, 'console errors: ' + p.errors.join(' | '));
  await p.ctx.close();
  return `result「${title.trim()}」, ${p.discards} discards, ${p.claims} claims, reload kept the hand, rematch started`;
}

// ---------------------------------------------------------------- 2. 四人同桌
async function testMulti(browser) {
  const host = await newPlayer(browser, 'host');
  await host.page.goto(URL);
  await host.page.locator('.btn-brass').click(); // 開房
  const link = await host.page.locator('.share-link').inputValue({ timeout: 10000 });
  const roomId = new globalThis.URL(link).searchParams.get('room');
  assert(/^\d{4}$/.test(roomId || ''), `bad share link ${link}`);
  const guests = [];
  for (const name of ['g1', 'g2', 'g3']) {
    const g = await newPlayer(browser, name, name === 'g3' ? { width: 844, height: 390 } : undefined);
    await g.page.goto(`${URL}/?room=${roomId}`); // 點連結即入座
    await g.page.locator('.btn-wide').waitFor({ timeout: 10000 });
    await g.page.locator('.btn-wide').click(); // 準備
    guests.push(g);
  }
  await shot(host.page, 'multi-waiting');
  const startBtn = host.page.locator('.btn-wide:not([disabled])');
  await startBtn.waitFor({ timeout: 10000 });
  await startBtn.click();
  const all = [host, ...guests];
  await Promise.all(all.map((p) => p.page.waitForSelector('.hand-row', { timeout: 15000 })));
  let shotDone = false;
  await playUntilResult(all, {
    onTick: async (p) => {
      if (!shotDone && p === host && p.discards >= 4) {
        shotDone = true;
        await shot(host.page, 'multi-midgame');
        await shot(guests[2].page, 'multi-midgame-phone');
      }
    },
  });
  await sleep(800);
  await shot(host.page, 'multi-result');
  const titles = await Promise.all(all.map((p) => p.page.locator('#result-title').textContent()));
  const scores = await Promise.all(all.map((p) => p.page.locator('.result-scores').textContent()));
  // 每個人看到的結算以自己為中心排列,所以比較「集合」:四家看到的分數數字應該一樣
  const nums = scores.map((s) => (s.match(/[+-−]?\d[\d,]*/g) || []).map((x) => x.replace(/[,+]/g, '').replace('−', '-')).sort().join(' '));
  assert(new Set(nums).size === 1, 'players disagree on scores: ' + JSON.stringify(scores));
  const errors = all.flatMap((p) => p.errors);
  assert(errors.length === 0, 'console errors: ' + errors.join(' | '));
  for (const p of all) await p.ctx.close();
  return `room ${roomId}, 4 browsers finished the hand; titles ${JSON.stringify([...new Set(titles.map((t) => (t || '').trim()))])}; actions ${all.map((p) => `${p.name}:${p.discards}d/${p.claims}c`).join(' ')}`;
}

// ---------------------------------------------------------------- 3. 斷網 10 秒
async function testOffline(browser) {
  const p = await newPlayer(browser, 'offline');
  await p.page.goto(URL);
  await p.page.getByRole('button', { name: /馬上開打/ }).click();
  await p.page.waitForSelector('.hand-row', { timeout: 15000 });
  let cut = false;
  let socketsBefore = 0;
  await playUntilResult([p], {
    onTick: async (pl) => {
      if (cut || pl.discards < 3) return;
      cut = true;
      socketsBefore = pl.sockets.length;
      const cdp = await pl.ctx.newCDPSession(pl.page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
      await pl.ctx.setOffline(true);
      await sleep(10000);
      await shot(pl.page, 'offline-during');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await pl.ctx.setOffline(false);
      // 等它自己連回來並拿到手牌
      await pl.page.waitForSelector('.hand-row', { timeout: 30000 });
      await sleep(3000);
      const cancel = pl.page.getByRole('button', { name: '取消託管' });
      if (await cancel.count()) await cancel.click();
    },
  });
  assert(cut, 'never reached the offline step');
  const reconnected = p.sockets.length > socketsBefore;
  assert(p.errors.length === 0, 'console errors: ' + p.errors.join(' | '));
  const title = ((await p.page.locator('#result-title').textContent()) || '').trim();
  await p.ctx.close();
  return `10 s offline, ${reconnected ? 'socket was dropped and a new one opened' : 'NOTE: browser kept the same socket (offline emulation did not cut it)'}, hand finished「${title}」`;
}

// ---------------------------------------------------------------- 4. 連打三局(桌機與手機橫向)
async function threeHands(browser, name, viewport) {
  const p = await newPlayer(browser, name, viewport);
  await p.page.goto(URL);
  await p.page.getByRole('button', { name: /馬上開打/ }).click();
  const titles = [];
  const frames = [];
  for (let hand = 1; hand <= 3; hand++) {
    await p.page.waitForSelector('.hand-row', { timeout: 15000 });
    // 量一段動畫期間的畫格率(無頭軟體繪圖,只能當相對參考)
    frames.push(
      await p.page.evaluate(
        () =>
          new Promise((res) => {
            let n = 0;
            const t0 = performance.now();
            const tick = () => {
              n++;
              if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
              else res(Math.round((n * 1000) / (performance.now() - t0)));
            };
            requestAnimationFrame(tick);
          }),
      ),
    );
    await playUntilResult([p]);
    await p.page.waitForTimeout(400);
    titles.push(((await p.page.locator('#result-title').textContent()) || '').trim());
    // 檢查畫面沒有元素超出視窗(手牌列、操作列、結算)
    const overflow = await p.page.evaluate(() => {
      const bad = [];
      for (const el of document.querySelectorAll('.result, .hand-row, .actions, .hud *')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1)) bad.push(el.className);
      }
      return [...new Set(bad)].slice(0, 5);
    });
    assert(overflow.length === 0, `elements outside viewport: ${overflow.join(', ')}`);
    await shot(p.page, `${name}-hand${hand}`);
    await p.page.getByRole('button', { name: '再來一局' }).click();
    await p.page.waitForSelector('.result', { state: 'detached', timeout: 10000 });
  }
  assert(p.errors.length === 0, 'console errors: ' + p.errors.join(' | '));
  await p.ctx.close();
  return `3 hands at ${viewport.width}x${viewport.height}: ${titles.join(' / ')}; ${p.discards} discards, ${p.claims} claims; rAF fps samples ${frames.join(',')} (headless software rendering)`;
}
const testDesktop3 = (b) => threeHands(b, 'desktop3', { width: 1280, height: 720 });
const testPhone3 = (b) => threeHands(b, 'phone3', { width: 844, height: 390 });

(async () => {
  const want = process.argv.slice(2);
  const tests = { practice: testPractice, multi: testMulti, offline: testOffline, desktop3: testDesktop3, phone3: testPhone3 };
  const names = want.length ? want : Object.keys(tests);
  const server = await startServer();
  const browser = await chromium.launch({ args: GPU });
  let failed = 0;
  for (const n of names) {
    const t0 = Date.now();
    try {
      const info = await tests[n](browser);
      console.log(`PASS ${n} (${Math.round((Date.now() - t0) / 1000)}s): ${info}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${n} (${Math.round((Date.now() - t0) / 1000)}s): ${e.message}`);
    }
  }
  await browser.close();
  server.child.kill('SIGTERM');
  await sleep(300);
  const errLines = server.log().split('\n').filter((l) => /error|Error/.test(l));
  if (errLines.length) console.log('server log errors:\n' + errLines.slice(0, 10).join('\n'));
  process.exit(failed ? 1 : 0);
})();
