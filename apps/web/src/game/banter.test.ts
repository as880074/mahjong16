import { describe, expect, it } from 'vitest';
import { seededRng } from '@mj/rules';
import { Banter, PERSONAS, personaFor } from './banter';
import type { BanterEvent } from './banter';

const EVENTS: BanterEvent[] = ['start', 'chi', 'pong', 'kong', 'flower', 'win', 'selfDraw', 'dealIn', 'lose', 'robbed', 'hurry', 'idle', 'drawGame'];

describe('垃圾話', () => {
  it('每種個性每個事件都至少兩句,且沒有重複或空白台詞', () => {
    for (const p of PERSONAS) {
      for (const e of EVENTS) {
        const pool = p.lines[e];
        expect(pool.length, `${p.id}/${e}`).toBeGreaterThanOrEqual(2);
        expect(new Set(pool).size).toBe(pool.length);
        for (const t of pool) expect(t.trim().length).toBeGreaterThan(1);
      }
    }
  });

  it('同一個名字永遠是同一種個性', () => {
    expect(personaFor('電腦・阿土')).toBe(personaFor('電腦・阿土'));
    const ids = new Set(['電腦・阿土', '電腦・小滿', '電腦・豆花', '電腦・芋圓', '電腦・茶米', '電腦・阿福', '電腦・大橘'].map((n) => personaFor(n).id));
    expect(ids.size).toBeGreaterThan(1);
  });

  it('一般台詞受冷卻限制;胡牌、放槍、槓不受限制', () => {
    const b = new Banter(() => 0, 2600, 7000);
    expect(b.pick(1, '甲', 'pong', 0)).not.toBeNull();
    expect(b.pick(2, '乙', 'pong', 1000)).toBeNull(); // 全桌冷卻
    expect(b.pick(1, '甲', 'chi', 3000)).toBeNull(); // 同座位冷卻
    expect(b.pick(2, '乙', 'chi', 3000)).not.toBeNull();
    expect(b.pick(1, '甲', 'win', 3100)).not.toBeNull();
    expect(b.pick(2, '乙', 'dealIn', 3100)).not.toBeNull();
  });

  it('同一座位不會連續講同一句', () => {
    const b = new Banter(seededRng(4), 0, 0);
    let prev = '';
    for (let i = 0; i < 200; i++) {
      const line = b.pick(1, '甲', 'hurry', i);
      if (!line) continue;
      expect(line.text).not.toBe(prev);
      prev = line.text;
    }
    expect(prev).not.toBe('');
  });

  it('隨口閒聊的頻率很低', () => {
    const b = new Banter(seededRng(9), 0, 0);
    let n = 0;
    for (let i = 0; i < 1000; i++) if (b.pick(1, '甲', 'idle', i)) n++;
    expect(n).toBeGreaterThan(20);
    expect(n).toBeLessThan(160);
  });
});
