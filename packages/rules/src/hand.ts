import type { Tile } from './types';
import { PLAYABLE_KINDS } from './tiles';

/** 純手牌分析:胡牌判定、拆牌、聽牌、向聽數。都不含花牌,也不看副露內容。 */

export function countTiles(tiles: Tile[]): number[] {
  const c = new Array<number>(PLAYABLE_KINDS).fill(0);
  for (const t of tiles) {
    if (t < 0 || t >= PLAYABLE_KINDS) throw new Error(`not a playable tile: ${t}`);
    c[t]++;
  }
  return c;
}

/** 能接在 i 後面組順子(i, i+1, i+2 同花色)。 */
const canRun = (i: number): boolean => i < 27 && i % 9 <= 6;

function setsOnly(c: number[], from: number): boolean {
  let i = from;
  while (i < PLAYABLE_KINDS && c[i] === 0) i++;
  if (i >= PLAYABLE_KINDS) return true;
  if (c[i] >= 3) {
    c[i] -= 3;
    const ok = setsOnly(c, i);
    c[i] += 3;
    if (ok) return true;
  }
  if (canRun(i) && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--;
    c[i + 1]--;
    c[i + 2]--;
    const ok = setsOnly(c, i);
    c[i]++;
    c[i + 1]++;
    c[i + 2]++;
    if (ok) return true;
  }
  return false;
}

function winningCounts(c: number[]): boolean {
  for (let p = 0; p < PLAYABLE_KINDS; p++) {
    if (c[p] < 2) continue;
    c[p] -= 2;
    const ok = setsOnly(c, 0);
    c[p] += 2;
    if (ok) return true;
  }
  return false;
}

/** tiles 的張數必須是 3n+2;判斷能否拆成 n 組面子(順子/刻子)加一對眼。 */
export function isWinningHand(tiles: Tile[]): boolean {
  if (tiles.length % 3 !== 2) return false;
  return winningCounts(countTiles(tiles));
}

export interface Decomposition {
  pair: Tile;
  /** 每組三張由小到大;刻子是三張相同。 */
  sets: Tile[][];
}

/** 所有拆法(不重複)。算台時要對每種拆法都算,取最高。 */
export function decompose(tiles: Tile[]): Decomposition[] {
  if (tiles.length % 3 !== 2) return [];
  const c = countTiles(tiles);
  const out: Decomposition[] = [];
  const sets: Tile[][] = [];
  const walk = (pair: Tile, from: number): void => {
    let i = from;
    while (i < PLAYABLE_KINDS && c[i] === 0) i++;
    if (i >= PLAYABLE_KINDS) {
      out.push({ pair, sets: sets.map((s) => [...s]) });
      return;
    }
    if (c[i] >= 3) {
      c[i] -= 3;
      sets.push([i, i, i]);
      walk(pair, i);
      sets.pop();
      c[i] += 3;
    }
    if (canRun(i) && c[i + 1] > 0 && c[i + 2] > 0) {
      c[i]--;
      c[i + 1]--;
      c[i + 2]--;
      sets.push([i, i + 1, i + 2]);
      walk(pair, i);
      sets.pop();
      c[i]++;
      c[i + 1]++;
      c[i + 2]++;
    }
  };
  for (let p = 0; p < PLAYABLE_KINDS; p++) {
    if (c[p] < 2) continue;
    c[p] -= 2;
    walk(p, 0);
    c[p] += 2;
  }
  return out;
}

/** 手牌(3n+1 張)聽哪些牌種(由小到大)。已有四張的牌種不算。 */
export function waitingTiles(tiles: Tile[]): Tile[] {
  if (tiles.length % 3 !== 1) return [];
  const c = countTiles(tiles);
  const out: Tile[] = [];
  for (let t = 0; t < PLAYABLE_KINDS; t++) {
    if (c[t] >= 4) continue;
    c[t]++;
    if (winningCounts(c)) out.push(t);
    c[t]--;
  }
  return out;
}

/**
 * 向聽數:-1 已胡、0 聽牌、n 還差 n 張進聽。
 * tiles 為暗牌(3k+1 或 3k+2 張),meldCount 為已副露組數;目標是 5 組面子加一對眼。
 */
export function shanten(tiles: Tile[], meldCount: number): number {
  const c = countTiles(tiles);
  const need = 5 - meldCount;
  let best = 2 * need; // 完全沒有搭子、沒有眼
  // m:完成的面子數,d:搭子數(對子/兩面/嵌張/邊張),pair:是否已保留眼
  const walk = (i: number, m: number, d: number, pair: number): void => {
    while (i < PLAYABLE_KINDS && c[i] === 0) i++;
    if (i >= PLAYABLE_KINDS) {
      const dd = Math.min(d, need - m);
      const s = 2 * need - 2 * m - dd - pair;
      if (s < best) best = s;
      return;
    }
    // 剪枝:即使剩下的牌全部成面子也贏不了目前最佳
    if (m < need) {
      if (c[i] >= 3) {
        c[i] -= 3;
        walk(i, m + 1, d, pair);
        c[i] += 3;
      }
      if (canRun(i) && c[i + 1] > 0 && c[i + 2] > 0) {
        c[i]--;
        c[i + 1]--;
        c[i + 2]--;
        walk(i, m + 1, d, pair);
        c[i]++;
        c[i + 1]++;
        c[i + 2]++;
      }
    }
    if (c[i] >= 2) {
      c[i] -= 2;
      if (!pair) walk(i, m, d, 1);
      if (m + d < need) walk(i, m, d + 1, pair);
      c[i] += 2;
    }
    if (m + d < need && i < 27) {
      const r = i % 9;
      if (r <= 7 && c[i + 1] > 0) {
        c[i]--;
        c[i + 1]--;
        walk(i, m, d + 1, pair);
        c[i]++;
        c[i + 1]++;
      }
      if (r <= 6 && c[i + 2] > 0) {
        c[i]--;
        c[i + 2]--;
        walk(i, m, d + 1, pair);
        c[i]++;
        c[i + 2]++;
      }
    }
    // 這張當孤張
    const keep = c[i];
    c[i] = 0;
    walk(i + 1, m, d, pair);
    c[i] = keep;
  };
  walk(0, 0, 0, 0);
  return best;
}
