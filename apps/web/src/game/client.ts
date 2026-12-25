import { DemoTransport } from './demoTransport';
import { LocalTransport } from './localTransport';
import type { DemoMode } from './demoTransport';
import { SocketTransport } from './socketTransport';
import { GameStore, defaultPace } from './store';

/**
 * 依網址參數建立 store(瀏覽器端的組裝點)。
 *   ?room=1234      連上後自動加入這個房間
 *   ?demo=1         離線示範(不連伺服器);也可用 lobby / claim / result / ron / draw
 *   ?seed=7         示範牌局的亂數種子
 *   ?speed=520      示範牌局每步間隔(毫秒)
 *   ?local=1        單機模式:規則與電腦都在瀏覽器裡跑,不連伺服器
 */

/**
 * 單機版:以 VITE_STATIC=1 打包(純靜態主機,例如 GitHub Pages),或網址帶 ?local=1。
 * 只有單人練習,沒有多人房間。
 */
export function isLocalOnly(search: string = typeof location !== 'undefined' ? location.search : ''): boolean {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return env?.VITE_STATIC === '1' || new URLSearchParams(search).get('local') === '1';
}
export interface Client {
  store: GameStore;
  demo: DemoMode | null;
}

const DEMO_MODES: DemoMode[] = ['play', 'lobby', 'claim', 'result', 'ron', 'draw'];

export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function createClient(search: string = location.search): Client {
  const params = new URLSearchParams(search);
  const demoParam = params.get('demo');
  let demo: DemoMode | null = null;
  if (demoParam !== null) demo = (DEMO_MODES as string[]).includes(demoParam) ? (demoParam as DemoMode) : 'play';

  const num = (key: string): number | undefined => {
    const v = Number(params.get(key));
    return params.has(key) && Number.isFinite(v) && v > 0 ? v : undefined;
  };
  const local = isLocalOnly(search);
  const transport = demo
    ? new DemoTransport({ mode: demo, seed: num('seed'), stepMs: num('speed') })
    : local
      ? new LocalTransport({ botDelayMs: num('speed') })
      : new SocketTransport();
  const store = new GameStore(transport, { pace: reducedMotion() ? null : defaultPace });

  const room = local ? null : params.get('room');
  if (room && /^\d{4}$/.test(room)) store.setAutoJoin(room);
  else if (room) store.joinRoom(room, true); // 格式不對:直接顯示找不到房間
  return { store, demo };
}

/** 把目前房號同步到網址(重新整理或分享時用)。 */
export function syncRoomParam(roomId: string | null): void {
  const url = new URL(location.href);
  const cur = url.searchParams.get('room');
  if (roomId === cur) return;
  if (roomId) url.searchParams.set('room', roomId);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

export function shareLink(roomId: string): string {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', roomId);
  return url.toString();
}
