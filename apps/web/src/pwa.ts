/** 安裝成 App(PWA):註冊離線快取、偵測新版、判斷這台裝置要怎麼安裝。 */

export type InstallMode =
  | 'none' // 已安裝,或這個瀏覽器沒有可引導的安裝方式
  | 'prompt' // 瀏覽器給了安裝事件(Android Chrome、桌機 Chrome/Edge)
  | 'ios' // iPhone / iPad:只能手動「加入主畫面」
  | 'in-app'; // LINE、FB 等 App 內建瀏覽器:要先換到正式瀏覽器

export interface Device {
  ua: string;
  touchPoints: number;
  standalone: boolean;
  canPrompt: boolean;
}

export function isIos(d: Pick<Device, 'ua' | 'touchPoints'>): boolean {
  // iPadOS 預設自稱 Macintosh,靠觸控點數分辨
  return /iPhone|iPad|iPod/.test(d.ua) || (/Macintosh/.test(d.ua) && d.touchPoints > 1);
}

export function installMode(d: Device): InstallMode {
  if (d.standalone) return 'none';
  if (/\bLine\/|FBAN|FBAV|FB_IAB|Instagram|MicroMessenger/.test(d.ua)) return 'in-app';
  if (d.canPrompt) return 'prompt';
  return isIos(d) ? 'ios' : 'none';
}

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  install: InstallMode;
  ios: boolean;
  updateReady: boolean;
}

class Pwa {
  private state: PwaState = { install: 'none', ios: false, updateReady: false };
  private readonly listeners = new Set<() => void>();
  private promptEvent: InstallPromptEvent | null = null;
  private waiting: ServiceWorker | null = null;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): PwaState => this.state;

  private refresh(): void {
    const nav = navigator as Navigator & { standalone?: boolean };
    const device: Device = {
      ua: nav.userAgent,
      touchPoints: nav.maxTouchPoints,
      standalone: nav.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches,
      canPrompt: this.promptEvent !== null,
    };
    this.state = { install: installMode(device), ios: isIos(device), updateReady: this.waiting !== null };
    for (const fn of this.listeners) fn();
  }

  /** 要在畫面渲染前呼叫:安裝事件可能很早就來。 */
  start(): void {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.promptEvent = e as InstallPromptEvent;
      this.refresh();
    });
    window.addEventListener('appinstalled', () => {
      this.promptEvent = null;
      this.refresh();
    });
    this.refresh();
    const dev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV;
    if (!dev && 'serviceWorker' in navigator) window.addEventListener('load', () => void this.register().catch(() => {}));
  }

  private async register(): Promise<void> {
    const reg = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' });
    const track = (w: ServiceWorker | null) => {
      if (!w) return;
      const check = () => {
        // 有 controller 才算「更新」;第一次安裝不用提示
        if (w.state === 'installed' && navigator.serviceWorker.controller) {
          this.waiting = w;
          this.refresh();
        }
      };
      w.addEventListener('statechange', check);
      check();
    };
    track(reg.waiting);
    track(reg.installing);
    reg.addEventListener('updatefound', () => track(reg.installing));
    // 裝成 App 後常常只是切到背景、不會真的關掉,所以切回來時也檢查一次
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void reg.update().catch(() => {});
    });
    const ready = await navigator.serviceWorker.ready;
    const saver = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!saver) setTimeout(() => ready.active?.postMessage('fill-voice'), 4000);
  }

  async install(): Promise<void> {
    const e = this.promptEvent;
    if (!e) return;
    this.promptEvent = null; // 同一個事件只能用一次
    await e.prompt();
    await e.userChoice;
    this.refresh();
  }

  applyUpdate(): void {
    if (!this.waiting) return;
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    this.waiting.postMessage('skip-waiting');
  }
}

export const pwa = new Pwa();
