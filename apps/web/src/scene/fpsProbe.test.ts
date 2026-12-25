import { describe, expect, it } from 'vitest';
import { FpsProbe } from './fpsProbe';

describe('FpsProbe', () => {
  it('只算動畫進行中的間隔,閒置不算', () => {
    const p = new FpsProbe();
    let t = 0;
    for (let burst = 0; burst < 3; burst++) {
      for (let i = 0; i <= 20; i++) p.frame((t += 20), i < 20);
      t += 5000;
    }
    const s = p.stats()!;
    expect(s.frames).toBe(60);
    expect(s.avg).toBeCloseTo(50, 5);
    expect(s.low).toBeCloseTo(50, 5);
  });

  it('偶發卡頓會反映在最慢 5%;切到背景的間隔不算;樣本太少不給數字', () => {
    const p = new FpsProbe();
    p.frame(0, true);
    expect(p.stats()).toBeNull();
    p.pause();
    let t = 9000;
    p.frame(t, true);
    for (let i = 1; i <= 100; i++) p.frame((t += i % 10 === 0 ? 100 : 20), true);
    const s = p.stats()!;
    expect(s.frames).toBe(100);
    expect(s.low).toBeCloseTo(10, 5);
    expect(s.avg).toBeCloseTo(100000 / 2800, 3);
  });
});
