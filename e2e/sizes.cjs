// 各種螢幕的牌面大小與不重疊檢查。用法:VITE_STATIC=1 pnpm build && node e2e/sizes.cjs(或 E2E_URL=…)
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');
const dist = path.join(__dirname, '../apps/web/dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

// [名稱, 寬, 高, 觸控, 手牌最小寬度(px)]
const SCREENS = [
  ['ipad-13', 1366, 1024, true, 72],
  ['ipad-11', 1194, 834, true, 62],
  ['ipad-10', 1080, 810, true, 56],
  ['ipad-mini', 1133, 744, true, 60],
  ['android-tablet', 1280, 800, true, 66],
  ['phone', 844, 390, true, 43],
  ['phone-small', 667, 375, true, 33],
  ['desktop', 1280, 720, false, 62],
];

(async () => {
  let base = process.env.E2E_URL;
  let srv;
  if (!base) {
    srv = http.createServer((q, r) => {
      const f = path.join(dist, new URL(q.url, 'http://x').pathname.slice(1) || 'index.html');
      if (!f.startsWith(dist) || !fs.existsSync(f)) return r.writeHead(404).end();
      r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
      fs.createReadStream(f).pipe(r);
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${srv.address().port}/`;
  }
  const b = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let failed = 0;
  for (const [name, w, h, touch, min] of SCREENS) {
    const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
    const p = await c.newPage();
    try {
      await p.goto(base + '?demo=claim&seed=7');
      await p.locator('.actions').waitFor({ timeout: 30000 });
      await p.waitForTimeout(1000);
      const m = await p.evaluate(() => {
        const box = (e) => (({ left, right, top, bottom, width }) => ({ left, right, top, bottom, width }))(e.getBoundingClientRect());
        return { tiles: [...document.querySelectorAll('.hand-tile')].map(box), actions: box(document.querySelector('.actions')) };
      });
      assert.ok(m.tiles[0].width >= min, `hand tile ${m.tiles[0].width}px < ${min}px`);
      assert.ok(m.tiles[0].left >= 0 && m.tiles.at(-1).right <= w && m.tiles[0].bottom <= h, 'hand stays on screen');
      assert.ok(m.actions.left >= 0 && m.actions.bottom <= m.tiles[0].top, 'action buttons do not cover the hand');
      if (process.env.E2E_SHOTS) await p.screenshot({ path: path.join(process.env.E2E_SHOTS, `size-${name}.png`) });
      console.log(`PASS ${name} ${w}x${h}: hand tile ${m.tiles[0].width.toFixed(0)}px`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name} ${w}x${h}: ${e.message}`);
    }
    await c.close();
  }
  await b.close();
  srv?.close();
  process.exit(failed ? 1 : 0);
})();
