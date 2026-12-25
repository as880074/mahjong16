/**
 * 量牌桌動畫的實際幀率。場景是 frameloop="demand"(沒動作就不重繪),
 * 所以只計「上一幀動畫還在進行」時的相鄰兩幀間隔,閒置時間不算。
 */
export interface FpsStats {
  /** 動畫期間的平均幀率。 */
  avg: number;
  /** 最慢 5% 幀的間隔換算成的幀率。 */
  low: number;
  frames: number;
}

export class FpsProbe {
  private gaps: number[] = [];
  private last: number | null = null;

  constructor(private readonly max = 3000) {}

  frame(now: number, moving: boolean): void {
    if (this.last !== null) {
      this.gaps.push(now - this.last);
      if (this.gaps.length > this.max) this.gaps.shift();
    }
    this.last = moving ? now : null;
  }

  /** 分頁被切到背景時,把跨越的那段間隔丟掉。 */
  pause(): void {
    this.last = null;
  }

  stats(): FpsStats | null {
    const n = this.gaps.length;
    if (n < 10) return null;
    const sorted = [...this.gaps].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    return { avg: (1000 * n) / sum, low: 1000 / sorted[Math.min(n - 1, Math.floor(n * 0.95))], frames: n };
  }
}

export const fpsProbe = new FpsProbe();
