// 產生 PWA 圖示(圖案同 apps/web/src/ui/icons.tsx 的 Logo)。用法:node tools/gen-icons.cjs(需要 Playwright)
const { chromium } = require('playwright');
const path = require('node:path');
const out = path.join(__dirname, '../apps/web/public/icons');
let cells = '';
for (let r = 0; r < 4; r++)
  for (let c = 0; c < 4; c++) {
    const hot = r === 1 && c === 2;
    cells += `<rect x="${5 + c * 14}" y="${5 + r * 14}" width="11" height="11" rx="2.6" fill="${hot ? '#d8492f' : '#f1e8d2'}" opacity="${hot ? 1 : 0.94 - (r + c) * 0.05}"/>`;
  }
// 方塊群範圍是 5..58,中心 31.5
const icon = (bg, scale) => `${bg}<g transform="translate(34 34) scale(${scale}) translate(-31.5 -31.5)">${cells}</g>`;
const rounded = '<rect x=".75" y=".75" width="66.5" height="66.5" rx="15" fill="#123229" stroke="#d9a94a" stroke-opacity=".55" stroke-width="1.5"/>';
const full = '<rect width="68" height="68" fill="#123229"/>';
(async () => {
  const b = await chromium.launch();
  for (const [name, size, body] of [
    ['icon-192', 192, icon(rounded, 1)],
    ['icon-512', 512, icon(rounded, 1)],
    ['maskable-512', 512, icon(full, 0.72)], // 內容留在中央 80% 圓形安全區
    ['apple-touch-icon', 180, icon(full, 0.9)], // iOS 自己裁圓角,不能透明
  ]) {
    const page = await b.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>*{margin:0}svg{display:block}</style><svg width="${size}" height="${size}" viewBox="0 0 68 68">${body}</svg>`);
    await page.screenshot({ path: path.join(out, name + '.png'), omitBackground: true });
    await page.close();
  }
  await b.close();
})();
