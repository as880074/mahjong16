import { describe, expect, it } from 'vitest';
import { HIDDEN, applyEvent, createTable, makeFakeGame, viewEvent } from '@mj/rules';
import type { Meld, Seat, TableState } from '@mj/rules';
import { BOTTOM_RESERVE, fitCamera, projectPoint } from './camera';
import {
  RIM_WIDTH,
  TABLE_HALF,
  TILE_D,
  TILE_H,
  layoutTable,
  meldSpec,
  placementBox,
  wallConsumption,
} from './layout';
import type { Placement } from './layout';

const SEATS: Seat[] = [0, 1, 2, 3];
const EPS = 1e-6;

function overlapping(ps: Placement[]): [Placement, Placement] | null {
  const boxes = ps.map(placementBox);
  // 依 x 排序後掃描,避免 O(n²) 全比
  const order = ps.map((_, i) => i).sort((a, b) => boxes[a].min[0] - boxes[b].min[0]);
  for (let i = 0; i < order.length; i++) {
    const a = boxes[order[i]];
    for (let j = i + 1; j < order.length; j++) {
      const b = boxes[order[j]];
      if (b.min[0] >= a.max[0] - EPS) break;
      if (
        a.min[1] < b.max[1] - EPS &&
        b.min[1] < a.max[1] - EPS &&
        a.min[2] < b.max[2] - EPS &&
        b.min[2] < a.max[2] - EPS
      ) {
        return [ps[order[i]], ps[order[j]]];
      }
    }
  }
  return null;
}

function checkState(t: TableState, viewSeat: Seat): Placement[] {
  const ps = layoutTable(t, viewSeat);
  const where = `event ${t.eventCount} view ${viewSeat}`;

  expect(new Set(ps.map((p) => p.key)).size, `unique keys @ ${where}`).toBe(ps.length);

  const count = (pred: (p: Placement) => boolean) => ps.filter(pred).length;
  expect(count((p) => p.kind === 'wall'), `wall @ ${where}`).toBe(t.wallCount);
  for (const s of SEATS) {
    const hand = count((p) => (p.kind === 'hand' || p.kind === 'draw') && p.seat === s);
    const expectHand = s === viewSeat && t.phase !== 'ended' ? 0 : t.hands[s].length;
    expect(hand, `hand ${s} @ ${where}`).toBe(expectHand);
    expect(count((p) => p.kind === 'discard' && p.seat === s), `river ${s} @ ${where}`).toBe(t.discards[s].length);
    expect(count((p) => p.kind === 'flower' && p.seat === s), `flowers ${s} @ ${where}`).toBe(t.flowers[s].length);
    const meldTiles = t.melds[s].reduce((n, m) => n + m.tiles.length, 0);
    expect(count((p) => p.kind === 'meld' && p.seat === s), `melds ${s} @ ${where}`).toBe(meldTiles);
    expect(count((p) => p.kind === 'draw' && p.seat === s), `draw ${s} @ ${where}`).toBeLessThanOrEqual(1);
  }
  expect(count((p) => p.live === true), `live @ ${where}`).toBe(t.lastDiscard ? 1 : 0);

  const bad: string[] = [];
  for (const p of ps) {
    const b = placementBox(p);
    if (b.min[0] < -TABLE_HALF || b.max[0] > TABLE_HALF || b.min[2] < -TABLE_HALF || b.max[2] > TABLE_HALF) {
      bad.push(`${p.key} 出界`);
    }
    if (b.min[1] < -EPS) bad.push(`${p.key} 陷進桌面`);
    // 面朝上/朝下必須和 faceUp 一致:立著或面朝上 → faceUp
    const flatDown = Math.abs(p.rotation[0] - Math.PI / 2) < 1e-9;
    if (p.faceUp === flatDown) bad.push(`${p.key} faceUp 與姿勢不符`);
    // 看不到的牌不會面朝上平放在桌上(只有立著的暗牌例外)
    if (p.tile === HIDDEN && p.kind !== 'hand' && p.kind !== 'draw' && p.faceUp) bad.push(`${p.key} 未知的牌卻面朝上`);
  }
  expect(bad, where).toEqual([]);

  const hit = overlapping(ps);
  expect(hit ? `${hit[0].key} × ${hit[1].key} @ ${where}` : null).toBeNull();
  return ps;
}

describe('layoutTable — 假牌局逐事件', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    it(`seed ${seed}:四個視角的每一步都不重疊、數量正確`, () => {
      const { start, events } = makeFakeGame(seed);
      for (const viewSeat of SEATS) {
        const t = createTable(start, viewSeat);
        checkState(t, viewSeat);
        let prevWall = new Set<string>();
        for (const e of events) {
          applyEvent(t, viewEvent(e, viewSeat));
          const ps = checkState(t, viewSeat);
          // 牌牆只會減少,而且留下來的牌 key 不變(不會有牌「長回來」)
          const wall = new Set(ps.filter((p) => p.kind === 'wall').map((p) => p.key));
          if (e.type !== 'deal') expect([...wall].filter((k) => !prevWall.has(k)), `牌牆長回來 @ ${t.eventCount}`).toEqual([]);
          prevWall = wall;
        }
        expect(t.phase).toBe('ended');
        // 結束後四家手牌都攤開
        const ps = layoutTable(t, viewSeat);
        for (const p of ps) if (p.kind === 'hand') expect(p.tile).not.toBe(HIDDEN);
      }
    });
  }

  it('同一張棄牌、副露在後續狀態維持同一個位置', () => {
    const { start, events } = makeFakeGame(3);
    const t = createTable(start, 0);
    const seen = new Map<string, string>();
    for (const e of events) {
      applyEvent(t, viewEvent(e, 0));
      for (const p of layoutTable(t, 0)) {
        if (p.kind !== 'meld' && !(p.kind === 'discard' && !p.live)) continue;
        const sig = `${p.tile}|${p.position.join(',')}`;
        // 棄牌被吃碰走之後,同一格會換成新的牌;位置仍然固定
        const pos = sig.split('|')[1];
        const prev = seen.get(p.key);
        if (prev) expect(pos).toBe(prev);
        else seen.set(p.key, pos);
      }
    }
  });
});

describe('layoutTable — 人造狀態', () => {
  function baseTable(): TableState {
    const t = createTable({ dealer: 2, roundWind: 1, dealerStreak: 0, dice: [3, 4, 5] }, null);
    t.phase = 'playing';
    t.wallCount = 40;
    return t;
  }

  it('五組副露(含明槓、加槓、暗槓)加滿花牌、滿河不重疊也不出界', () => {
    for (const viewSeat of SEATS) {
      const t = baseTable();
      for (const s of SEATS) {
        const melds: Meld[] = [
          { type: 'kong', tiles: [1, 1, 1, 1], from: ((s + 1) % 4) as Seat, claimed: 1 },
          { type: 'addedKong', tiles: [5, 5, 5, 5], from: ((s + 2) % 4) as Seat, claimed: 5 },
          { type: 'concealedKong', tiles: [9, 9, 9, 9], from: null, claimed: null },
          { type: 'concealedKong', tiles: [HIDDEN, HIDDEN, HIDDEN, HIDDEN], from: null, claimed: null },
          { type: 'chi', tiles: [20, 21, 22], from: ((s + 3) % 4) as Seat, claimed: 21 },
        ];
        t.melds[s] = melds;
        t.hands[s] = [HIDDEN, HIDDEN];
        t.flowers[s] = [34, 35, 36, 37, 38, 39, 40, 41];
        t.discards[s] = Array.from({ length: 40 }, (_, i) => i % 34);
      }
      t.lastDraw = { seat: 1, tile: HIDDEN };
      t.lastDiscard = { seat: 3, tile: t.discards[3][39] };
      const ps = layoutTable(t, viewSeat);
      expect(new Set(ps.map((p) => p.key)).size).toBe(ps.length);
      expect(overlapping(ps)).toBeNull();
      for (const p of ps) {
        const b = placementBox(p);
        for (const i of [0, 2]) {
          expect(b.min[i]).toBeGreaterThanOrEqual(-TABLE_HALF);
          expect(b.max[i]).toBeLessThanOrEqual(TABLE_HALF);
        }
      }
    }
  });

  it('副露的擺法:拿進來的牌橫放,位置代表來源;暗槓兩張蓋著', () => {
    const pongLeft = meldSpec({ type: 'pong', tiles: [3, 3, 3], from: 3, claimed: 3 }, 0);
    expect(pongLeft.map((s) => s.sideways)).toEqual([true, false, false]);
    const pongAcross = meldSpec({ type: 'pong', tiles: [3, 3, 3], from: 2, claimed: 3 }, 0);
    expect(pongAcross.map((s) => s.sideways)).toEqual([false, true, false]);
    const pongRight = meldSpec({ type: 'pong', tiles: [3, 3, 3], from: 1, claimed: 3 }, 0);
    expect(pongRight.map((s) => s.sideways)).toEqual([false, false, true]);

    const chi = meldSpec({ type: 'chi', tiles: [4, 5, 6], from: 0, claimed: 5 }, 1);
    expect(chi.map((s) => s.tile)).toEqual([5, 4, 6]);
    expect(chi[0].claimed).toBe(true);

    const kong = meldSpec({ type: 'kong', tiles: [7, 7, 7, 7], from: 2, claimed: 7 }, 0);
    expect(kong).toHaveLength(4);
    expect(kong[3].stackOn).toBe(1);

    const dark = meldSpec({ type: 'concealedKong', tiles: [8, 8, 8, 8], from: null, claimed: null }, 0);
    expect(dark.filter((s) => !s.faceUp)).toHaveLength(2);
    const unknown = meldSpec({ type: 'concealedKong', tiles: [-1, -1, -1, -1], from: null, claimed: null }, 0);
    expect(unknown.every((s) => !s.faceUp)).toBe(true);

    // 碰升級成加槓時,原本三張的順序不變
    const added = meldSpec({ type: 'addedKong', tiles: [3, 3, 3, 3], from: 3, claimed: 3 }, 0);
    expect(added.slice(0, 3).map((s) => s.sideways)).toEqual(pongLeft.map((s) => s.sideways));
  });

  it('牌牆:花牌與槓從牌尾拿,補牌前後不會多拿或少拿', () => {
    const t = baseTable();
    for (const s of SEATS) t.hands[s] = Array.from({ length: 16 }, () => HIDDEN);
    t.wallCount = 144 - 64;
    expect(wallConsumption(t)).toEqual({ head: 64, tail: 0 });
    // 亮花(還沒補)
    t.hands[1].pop();
    t.flowers[1].push(34);
    expect(wallConsumption(t)).toEqual({ head: 64, tail: 0 });
    // 補牌
    t.hands[1].push(HIDDEN);
    t.wallCount -= 1;
    expect(wallConsumption(t)).toEqual({ head: 64, tail: 1 });
    // 暗槓(還沒補)
    t.hands[2].push(HIDDEN);
    t.wallCount -= 1;
    t.turn = 2;
    t.hands[2].splice(0, 4);
    t.melds[2].push({ type: 'concealedKong', tiles: [-1, -1, -1, -1], from: null, claimed: null });
    expect(wallConsumption(t)).toEqual({ head: 65, tail: 1 });
    t.hands[2].push(HIDDEN);
    t.wallCount -= 1;
    expect(wallConsumption(t)).toEqual({ head: 65, tail: 2 });
  });

  it('牌牆是兩層:下層貼桌面、上層疊在上面', () => {
    const t = createTable({ dealer: 0, roundWind: 0, dealerStreak: 0, dice: [1, 1, 1] }, null);
    const ps = layoutTable(t, 0);
    expect(ps).toHaveLength(144);
    const ys = new Set(ps.map((p) => p.position[1].toFixed(3)));
    expect([...ys].sort()).toEqual([(TILE_D / 2).toFixed(3), (TILE_D * 1.5).toFixed(3)]);
    expect(ps.every((p) => !p.faceUp && p.tile === HIDDEN)).toBe(true);
  });
});

describe('fitCamera', () => {
  const outer = TABLE_HALF + RIM_WIDTH;
  for (const [w, h] of [
    [1280, 720],
    [844, 390],
    [1024, 768],
    [2560, 1080],
    [600, 800],
  ]) {
    it(`${w}×${h}:整桌在畫面內,自己門前在手牌列之上`, () => {
      const aspect = w / h;
      const fit = fitCamera(aspect);
      const pts: [number, number, number][] = [
        [-outer, 0.9, -TABLE_HALF],
        [outer, 0.9, -TABLE_HALF],
        [0, 0, -TABLE_HALF],
        [outer, 0, TABLE_HALF - 1],
        [-outer, 0, TABLE_HALF - 1],
        [0, TILE_H, -36],
      ];
      for (const p of pts) {
        const [x, y] = projectPoint(fit, aspect, p);
        expect(Math.abs(x)).toBeLessThanOrEqual(1);
        expect(y).toBeLessThanOrEqual(1);
      }
      const [, yb] = projectPoint(fit, aspect, [30, 0, TABLE_HALF - 1]);
      expect(yb).toBeGreaterThanOrEqual(-1 + 2 * BOTTOM_RESERVE);
    });
  }
});
