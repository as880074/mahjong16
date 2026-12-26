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

/** 按過「先不要」後多久內不再自動跳出。 */
export const SNOOZE_MS = 7 * 24 * 3600 * 1000;
const SNOOZE_KEY = 'mj16.installSnooze';

/** 進大廳時要不要自動跳出安裝視窗:只在手機平板、不是點朋友的房間連結進來、最近沒按過「先不要」。 */
export function shouldAutoOpen(o: { mode: InstallMode; touch: boolean; search: string; snoozedAt: number; now: number }): boolean {
  if (o.mode === 'none' || !o.touch || new URLSearchParams(o.search).has('room')) return false;
  return !(o.snoozedAt > 0 && o.now - o.snoozedAt < SNOOZE_MS);
}

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaState {
  install: InstallMode;
  ios: boolean;
  line: boolean;
  /** 安裝視窗是否打開。 */
  sheet: boolean;
  updateReady: boolean;
}

class Pwa {
  private state: PwaState = { install: 'none', ios: false, line: false, sheet: false, updateReady: false };
  private readonly listeners = new Set<() => void>();
  private promptEvent: InstallPromptEvent | null = null;
  private waiting: ServiceWorker | null = null;
  private sheet = false;
  /** 這次開啟已經自動跳過一次。 */
  private autoOpened = false;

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
    const install = installMode(device);
    if (!this.autoOpened) {
      let snoozedAt = 0;
      try {
        snoozedAt = Number(localStorage.getItem(SNOOZE_KEY)) || 0;
      } catch {
        /* 讀不到就當沒按過 */
      }
      if (shouldAutoOpen({ mode: install, touch: matchMedia('(pointer: coarse)').matches, search: location.search, snoozedAt, now: Date.now() })) {
        this.autoOpened = true;
        this.sheet = true;
      }
    }
    this.state = { install, ios: isIos(device), line: /\bLine\//.test(device.ua), sheet: this.sheet, updateReady: this.waiting !== null };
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

  openSheet(): void {
    this.sheet = true;
    this.refresh();
  }

  dismissSheet(): void {
    this.sheet = false;
    try {
      localStorage.setItem(SNOOZE_KEY, String(Date.now()));
    } catch {
      /* 存不了就下次再問 */
    }
    this.refresh();
  }

  /** LINE 看到 openExternalBrowser=1 會改用手機的預設瀏覽器開啟。 */
  openExternal(): void {
    const url = new URL(location.href);
    url.searchParams.set('openExternalBrowser', '1');
    location.href = url.toString();
  }

  async copyLink(): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(location.href);
      return true;
    } catch {
      window.prompt('請複製這個網址', location.href);
      return false;
    }
  }

  async install(): Promise<void> {
    const e = this.promptEvent;
    if (!e) return;
    this.promptEvent = null; // 同一個事件只能用一次
    await e.prompt();
    const { outcome } = await e.userChoice;
    if (outcome === 'dismissed') return this.dismissSheet();
    this.sheet = false;
    this.refresh();
  }

  applyUpdate(): void {
    if (!this.waiting) return;
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    this.waiting.postMessage('skip-waiting');
  }
}

export const pwa = new Pwa();
