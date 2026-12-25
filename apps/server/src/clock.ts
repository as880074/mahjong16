/** 可注入的時鐘/排程器。所有計時(出牌、回應、電腦延遲、房間回收、票券效期)都走這裡,測試可換成假時鐘。 */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

/** 真實時鐘。每次呼叫才查全域函式,所以 vi.useFakeTimers() 也有效。 */
export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** 測試用手動時鐘:advance() 依到期時間順序執行計時器(含執行途中新排的)。 */
export class ManualClock implements Clock {
  private t = 0;
  private nextId = 1;
  private timers = new Map<number, { at: number; fn: () => void }>();

  now(): number {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.set(id, { at: this.t + Math.max(0, ms), fn });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  get pending(): number {
    return this.timers.size;
  }
  /** 往前推 ms 毫秒。maxSteps 防止 0 延遲的無窮迴圈。 */
  advance(ms: number, maxSteps = 100000): void {
    const target = this.t + ms;
    for (let i = 0; i < maxSteps; i++) {
      let bestId = -1;
      let best: { at: number; fn: () => void } | null = null;
      for (const [id, tm] of this.timers) {
        if (tm.at <= target && (best === null || tm.at < best.at || (tm.at === best.at && id < bestId))) {
          best = tm;
          bestId = id;
        }
      }
      if (!best) break;
      this.timers.delete(bestId);
      this.t = Math.max(this.t, best.at);
      best.fn();
    }
    this.t = target;
  }
}
