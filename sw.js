/*
 * 離線快取(Service Worker)。打包時由 pwa/plugin.ts 填入檔案清單與版本。
 * - 外殼(HTML/JS/CSS/圖示):安裝時一次存好,整包一致;新版下載完先等待,玩家按「更新」或下次重開才換。
 * - 語音:獨立快取,內容沒變就跨版本沿用;頁面閒置時在背景補齊。
 * - /api 與 /socket.io 一律不碰。
 */
const SHELL = ["assets/index-BjN2Muqh.css","assets/index-CjXmqEfd.js","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-512.png","icons/maskable-512.png","index.html","manifest.webmanifest"];
const VOICE = ["voice/auntie/chi-0.mp3","voice/auntie/chi-1.mp3","voice/auntie/chi-2.mp3","voice/auntie/dealIn-0.mp3","voice/auntie/dealIn-1.mp3","voice/auntie/dealIn-2.mp3","voice/auntie/drawGame-0.mp3","voice/auntie/drawGame-1.mp3","voice/auntie/flower-0.mp3","voice/auntie/flower-1.mp3","voice/auntie/hurry-0.mp3","voice/auntie/hurry-1.mp3","voice/auntie/hurry-2.mp3","voice/auntie/hurry-3.mp3","voice/auntie/idle-0.mp3","voice/auntie/idle-1.mp3","voice/auntie/idle-2.mp3","voice/auntie/idle-3.mp3","voice/auntie/kong-0.mp3","voice/auntie/kong-1.mp3","voice/auntie/lose-0.mp3","voice/auntie/lose-1.mp3","voice/auntie/lose-2.mp3","voice/auntie/pong-0.mp3","voice/auntie/pong-1.mp3","voice/auntie/pong-2.mp3","voice/auntie/robbed-0.mp3","voice/auntie/robbed-1.mp3","voice/auntie/selfDraw-0.mp3","voice/auntie/selfDraw-1.mp3","voice/auntie/selfDraw-2.mp3","voice/auntie/start-0.mp3","voice/auntie/start-1.mp3","voice/auntie/start-2.mp3","voice/auntie/win-0.mp3","voice/auntie/win-1.mp3","voice/auntie/win-2.mp3","voice/boss/chi-0.mp3","voice/boss/chi-1.mp3","voice/boss/chi-2.mp3","voice/boss/dealIn-0.mp3","voice/boss/dealIn-1.mp3","voice/boss/dealIn-2.mp3","voice/boss/drawGame-0.mp3","voice/boss/drawGame-1.mp3","voice/boss/flower-0.mp3","voice/boss/flower-1.mp3","voice/boss/hurry-0.mp3","voice/boss/hurry-1.mp3","voice/boss/hurry-2.mp3","voice/boss/hurry-3.mp3","voice/boss/idle-0.mp3","voice/boss/idle-1.mp3","voice/boss/idle-2.mp3","voice/boss/idle-3.mp3","voice/boss/kong-0.mp3","voice/boss/kong-1.mp3","voice/boss/kong-2.mp3","voice/boss/lose-0.mp3","voice/boss/lose-1.mp3","voice/boss/lose-2.mp3","voice/boss/pong-0.mp3","voice/boss/pong-1.mp3","voice/boss/pong-2.mp3","voice/boss/robbed-0.mp3","voice/boss/robbed-1.mp3","voice/boss/selfDraw-0.mp3","voice/boss/selfDraw-1.mp3","voice/boss/selfDraw-2.mp3","voice/boss/start-0.mp3","voice/boss/start-1.mp3","voice/boss/start-2.mp3","voice/boss/win-0.mp3","voice/boss/win-1.mp3","voice/boss/win-2.mp3","voice/rookie/chi-0.mp3","voice/rookie/chi-1.mp3","voice/rookie/chi-2.mp3","voice/rookie/dealIn-0.mp3","voice/rookie/dealIn-1.mp3","voice/rookie/dealIn-2.mp3","voice/rookie/drawGame-0.mp3","voice/rookie/drawGame-1.mp3","voice/rookie/flower-0.mp3","voice/rookie/flower-1.mp3","voice/rookie/hurry-0.mp3","voice/rookie/hurry-1.mp3","voice/rookie/hurry-2.mp3","voice/rookie/hurry-3.mp3","voice/rookie/idle-0.mp3","voice/rookie/idle-1.mp3","voice/rookie/idle-2.mp3","voice/rookie/idle-3.mp3","voice/rookie/kong-0.mp3","voice/rookie/kong-1.mp3","voice/rookie/lose-0.mp3","voice/rookie/lose-1.mp3","voice/rookie/lose-2.mp3","voice/rookie/pong-0.mp3","voice/rookie/pong-1.mp3","voice/rookie/pong-2.mp3","voice/rookie/robbed-0.mp3","voice/rookie/robbed-1.mp3","voice/rookie/selfDraw-0.mp3","voice/rookie/selfDraw-1.mp3","voice/rookie/selfDraw-2.mp3","voice/rookie/start-0.mp3","voice/rookie/start-1.mp3","voice/rookie/start-2.mp3","voice/rookie/win-0.mp3","voice/rookie/win-1.mp3","voice/rookie/win-2.mp3","voice/scholar/chi-0.mp3","voice/scholar/chi-1.mp3","voice/scholar/chi-2.mp3","voice/scholar/dealIn-0.mp3","voice/scholar/dealIn-1.mp3","voice/scholar/dealIn-2.mp3","voice/scholar/drawGame-0.mp3","voice/scholar/drawGame-1.mp3","voice/scholar/flower-0.mp3","voice/scholar/flower-1.mp3","voice/scholar/hurry-0.mp3","voice/scholar/hurry-1.mp3","voice/scholar/hurry-2.mp3","voice/scholar/hurry-3.mp3","voice/scholar/idle-0.mp3","voice/scholar/idle-1.mp3","voice/scholar/idle-2.mp3","voice/scholar/idle-3.mp3","voice/scholar/kong-0.mp3","voice/scholar/kong-1.mp3","voice/scholar/lose-0.mp3","voice/scholar/lose-1.mp3","voice/scholar/lose-2.mp3","voice/scholar/pong-0.mp3","voice/scholar/pong-1.mp3","voice/scholar/pong-2.mp3","voice/scholar/robbed-0.mp3","voice/scholar/robbed-1.mp3","voice/scholar/selfDraw-0.mp3","voice/scholar/selfDraw-1.mp3","voice/scholar/selfDraw-2.mp3","voice/scholar/start-0.mp3","voice/scholar/start-1.mp3","voice/scholar/start-2.mp3","voice/scholar/win-0.mp3","voice/scholar/win-1.mp3","voice/scholar/win-2.mp3"];
const SHELL_CACHE = 'mj16-shell-7ce26ae12df3';
const VOICE_CACHE = 'mj16-voice-be8e8f195445';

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
