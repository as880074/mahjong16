/*
 * 離線快取(Service Worker)。打包時由 pwa/plugin.ts 填入檔案清單與版本。
 * - 外殼(HTML/JS/CSS/圖示):安裝時一次存好,整包一致;新版下載完先等待,玩家按「更新」或下次重開才換。
 * - 語音:獨立快取,內容沒變就跨版本沿用;頁面閒置時在背景補齊。
 * - /api 與 /socket.io 一律不碰。
 */
const SHELL = /*__SHELL__*/ [];
const VOICE = /*__VOICE__*/ [];
const SHELL_CACHE = 'mj16-shell-__SHELL_VERSION__';
const VOICE_CACHE = 'mj16-voice-__VOICE_VERSION__';

const BASE = new URL('./', self.location).href;
const abs = (p) => new URL(p, BASE).href;
const shellUrls = new Set(SHELL.map(abs));
const voiceUrls = new Set(VOICE.map(abs));

self.addEventListener('install', (e) => {
  // cache: 'reload' 繞過瀏覽器的 HTTP 快取,避免新舊檔案混在同一版
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL.map((p) => new Request(abs(p), { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    (async () => {
      // 同一個網域可能還有別的網站,只清自己的舊快取
      for (const k of await caches.keys()) if (k.startsWith('mj16-') && k !== SHELL_CACHE && k !== VOICE_CACHE) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

async function fillVoice() {
  const cache = await caches.open(VOICE_CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  const todo = [...voiceUrls].filter((u) => !have.has(u));
  const worker = async () => {
    for (let u = todo.shift(); u; u = todo.shift()) {
      const res = await fetch(u, { cache: 'no-cache' });
      if (res.ok) await cache.put(u, res);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') self.skipWaiting();
  if (e.data === 'fill-voice') e.waitUntil(fillVoice().catch(() => {}));
});

async function cached(cacheName, url, request) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(url);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.status === 200) await cache.put(url, res.clone()).catch(() => {});
  return res;
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  if (request.mode === 'navigate') {
    if (url.href === BASE || url.href === abs('index.html')) e.respondWith(cached(SHELL_CACHE, abs('index.html'), request));
  } else if (shellUrls.has(url.href)) e.respondWith(cached(SHELL_CACHE, url.href, request));
  else if (voiceUrls.has(url.href)) e.respondWith(cached(VOICE_CACHE, url.href, request));
});
