// PWA 端對端測試:安裝條件、離線開局打完、改版更新、各平台安裝引導。
// 用法:VITE_STATIC=1 pnpm build && node e2e/pwa.cjs   (或 E2E_URL=https://… 只測線上站,略過改版)
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const SHOTS = process.env.E2E_SHOTS;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.mp3': 'audio/mpeg', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

function serve(root) {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x').pathname;
    const f = path.join(root, u.replace(/^\/mahjong16\//, '') || 'index.html');
    if (!u.startsWith('/mahjong16/') || !f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=600' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

async function playHand(page) {
  const end = Date.now() + 240000;
  while (Date.now() < end) {
    if (await page.locator('.result').count()) return page.locator('#result-title').textContent();
    for (const sel of ['.act-win', '.actions[aria-label="回應棄牌"] .act-pass', '.hand-live .hand-tile:not(.hand-no)']) {
      const el = page.locator(sel).last();
      if (await el.count()) {
        await el.click({ timeout: 800 }).catch(() => {});
        if (sel.startsWith('.hand-live')) await el.click({ timeout: 300 }).catch(() => {});
        break;
      }
    }
    await page.waitForTimeout(200);
  }
  throw new Error('hand did not finish');
}

(async () => {
  let base = process.env.E2E_URL;
  let srv, root;
  if (!base) {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-pwa-'));
    fs.cpSync(path.join(__dirname, '../apps/web/dist'), root, { recursive: true });
    srv = await serve(root);
    base = `http://127.0.0.1:${srv.address().port}/mahjong16/`;
  }
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let failed = 0;
  const test = async (name, fn) => {
    try {
      console.log(`PASS ${name}: ${await fn()}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}: ${e.stack}`);
    }
  };
  const phone = { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true };
  const ctx = await browser.newContext(phone);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await test('installable', async () => {
    await page.goto(base);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const cdp = await ctx.newCDPSession(page);
    const m = await cdp.send('Page.getAppManifest');
    assert.deepEqual(m.errors, []);
    // 無痕視窗本來就不能安裝,Playwright 的 context 屬於無痕,排除這一項
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    const left = installabilityErrors.map((e) => e.errorId).filter((id) => id !== 'in-incognito');
    assert.deepEqual(left, []);
    return m.url;
  });

  await test('offline', async () => {
    // 語音在背景補齊(4 秒後開始);要確實等到全部存好才斷線
    let n = 0;
    for (const end = Date.now() + 120000; n < 149; await page.waitForTimeout(500)) {
      if (Date.now() > end) throw new Error(`only ${n} voice clips cached`);
      n = await page.evaluate(async () => {
        const k = (await caches.keys()).find((x) => x.startsWith('mj16-voice-'));
        return k ? (await (await caches.open(k)).keys()).length : 0;
      });
    }
    await ctx.setOffline(true);
    if (srv) {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r)); // 真的把伺服器關掉
    }
    await page.goto(base + '?speed=60');
    assert.equal(await page.evaluate((u) => fetch(u + 'not-cached').then(() => 'online', () => 'offline'), base), 'offline');
    await page.getByRole('button', { name: /馬上開打/ }).click();
    const title = await playHand(page);
    const clip = await page.evaluate(() => fetch('./voice/boss/win-0.mp3').then((r) => r.status));
    assert.equal(clip, 200);
    assert.deepEqual(errors, []);
    return `hand finished offline (${title}), voice cached`;
  });

  if (srv) {
    await test('update', async () => {
      const port = srv.address()?.port ?? Number(new URL(base).port);
      // 模擬發佈新版:首頁與 sw.js 的版本都變
      const idx = path.join(root, 'index.html');
      fs.writeFileSync(idx, fs.readFileSync(idx, 'utf8').replace('<title>', '<meta name="build" content="v2"><title>'));
      const sw = path.join(root, 'sw.js');
      fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace(/mj16-shell-\w+/, 'mj16-shell-v2'));
      srv = http.createServer(srv.listeners('request')[0]);
      await new Promise((r) => srv.listen(port, '127.0.0.1', r));
      await ctx.setOffline(false);
      await page.goto(base);
      assert.equal(await page.locator('meta[name=build]').count(), 0, 'old version keeps running until the player updates');
      await page.locator('.lobby .install button', { hasText: '更新' }).click({ timeout: 15000 });
      await page.waitForSelector('meta[name=build]', { state: 'attached', timeout: 15000 });
      const keys = await page.evaluate(() => caches.keys());
      assert.equal(keys.filter((k) => k.startsWith('mj16-shell-')).join(), 'mj16-shell-v2');
      assert.equal(keys.filter((k) => k.startsWith('mj16-voice-')).length, 1);
      return 'banner shown, reloaded into new version, old cache removed, voice cache kept';
    });
  }
  await ctx.close();

  await test('install-sheet', async () => {
    const seen = [];
    for (const [name, ua, vp, want] of [
      ['ios-landscape', IPHONE, { width: 844, height: 390 }, /加入主畫面/],
      ['ios-se-landscape', IPHONE, { width: 667, height: 375 }, /加入主畫面/],
      ['ios-portrait', IPHONE, { width: 390, height: 844 }, /加入主畫面/],
      ['line', IPHONE + ' Safari Line/14.19.0', { width: 390, height: 844 }, /用瀏覽器開啟/],
      ['android', undefined, { width: 844, height: 390 }, /先不要安裝/],
      ['android-portrait', undefined, { width: 390, height: 844 }, /先不要安裝/],
    ]) {
      const c = await browser.newContext({ ...phone, viewport: vp, userAgent: ua });
      const p = await c.newPage();
      const fire = () =>
        p.evaluate(() => {
          const e = new Event('beforeinstallprompt', { cancelable: true });
          e.prompt = async () => void (window.__prompted = true);
          e.userChoice = Promise.resolve({ outcome: 'accepted' });
          window.dispatchEvent(e);
        });
      const android = name.startsWith('android');
      await p.goto(base);
      if (android) await fire();
      const sheet = p.locator('.sheet');
      await sheet.waitFor({ timeout: 10000 }); // 自動跳出
      assert.match(await sheet.textContent(), want);
      const box = await sheet.boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= vp.height, `${name} fits the screen`);
      if (SHOTS) await p.waitForTimeout(500); // 等淡入結束
      if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `sheet-${name}.png`) });
      if (android) {
        await sheet.getByRole('button', { name: '安裝', exact: true }).click();
        await sheet.waitFor({ state: 'detached' });
        assert.equal(await p.evaluate(() => window.__prompted), true, 'native prompt opened');
      } else if (name === 'line') {
        await sheet.getByRole('button', { name: '用瀏覽器開啟' }).click();
        await p.waitForURL(/openExternalBrowser=1/);
      } else {
        await sheet.getByRole('button', { name: '知道了' }).click();
        await sheet.waitFor({ state: 'detached' });
        await p.reload();
        await p.locator('.install:visible button').waitFor();
        assert.equal(await sheet.count(), 0, 'snoozed after dismissal');
        await p.locator('.install:visible button').click(); // 仍可從大廳手動打開
        await sheet.waitFor();
      }
      seen.push(name);
      await c.close();
    }
    return seen.join(' ');
  });

  await browser.close();
  srv?.close();
  if (root) fs.rmSync(root, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})();
