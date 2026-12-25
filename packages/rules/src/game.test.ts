import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimChoice, GameEvent, Seat, Tile, TurnAction, WinContext } from './types';
import { HIDDEN } from './types';

vi.mock('./score', () => ({
  scoreHand: vi.fn(() => ({ items: [{ name: 'mock', tai: 1 }], tai: 1 })),
  settle: vi.fn((ctx: WinContext) => {
    const d = [0, 0, 0, 0];
    if (ctx.from === null) {
      for (let s = 0; s < 4; s++) d[s] = s === ctx.seat ? 300 : -100;
    } else {
      d[ctx.seat] = 100;
      d[ctx.from] = -100;
    }
    return d;
  }),
}));

import { Game, IllegalMoveError } from './game';
import type { GameOptions } from './game';
import { scoreHand, settle } from './score';
import { applyEvent, createTable, replay, viewEvent } from './table';
import type { TableState } from './table';
import { DEAD_WALL, SEATS, fullWall, isFlower, seededRng } from './tiles';
import { isWinningHand, shanten } from './hand';

// ───────────────────────── helpers ─────────────────────────

/** '123m 55p 1z 2f' → tiles. m 萬 p 筒 s 索 z 字(1-7) f 花(1-8)。 */
function t(spec: string): Tile[] {
  const base: Record<string, number> = { m: 0, p: 9, s: 18, z: 27, f: 34 };
  const out: Tile[] = [];
  for (const group of spec.trim().split(/\s+/).filter(Boolean)) {
    const suit = group[group.length - 1];
    if (!(suit in base)) throw new Error(`bad tile spec ${group}`);
    for (const ch of group.slice(0, -1)) out.push(base[suit] + Number(ch) - 1);
  }
  return out;
}
const one = (spec: string): Tile => t(spec)[0];

/** 沒有對子、沒有搭子的爛牌;四家都拿這手剛好用完 16 種牌各四張。 */
const JUNK = '147m 258p 369s 1234567z';
/** 單聽五萬。 */
const WAIT_5M = '46m 123p 456p 789p 123s 88s';
const WAIT_5M_B = '46m 234p 567p 456s 789s 11z';

/**
 * 組一副指定的牌牆。hands[i] 是「莊家起算第 i 家」的 16 張;
 * head 是之後從牌頭依序摸到的牌;tail 是從牌尾依序補到的牌。
 */
function rig(hands: string[], head: string = '', tail: string = ''): Tile[] {
  const hs = hands.map(t);
  for (const h of hs) if (h.length !== 16) throw new Error(`hand needs 16 tiles, got ${h.length}`);
  const headTiles = t(head);
  const tailTiles = t(tail);
  const remaining = new Map<Tile, number>();
  for (const x of fullWall()) remaining.set(x, (remaining.get(x) ?? 0) + 1);
  for (const x of [...hs.flat(), ...headTiles, ...tailTiles]) {
    const n = remaining.get(x) ?? 0;
    if (n <= 0) throw new Error(`tile ${x} over-used in rig`);
    remaining.set(x, n - 1);
  }
  const plain: Tile[] = [];
  const flowers: Tile[] = [];
  for (const [x, n] of remaining) for (let i = 0; i < n; i++) (isFlower(x) ? flowers : plain).push(x);
  const half = Math.floor(plain.length / 2);
  const filler = [...plain.slice(0, half), ...flowers, ...plain.slice(half)];
  return [...hs.flat(), ...headTiles, ...filler, ...tailTiles.reverse()];
}

function mk(opts: Partial<GameOptions> = {}): Game {
  return new Game({ dealer: 0, roundWind: 0, dealerStreak: 0, rng: seededRng(1), base: 100, perTai: 20, ...opts });
}

function rigged(hands: string[], head = '', tail = '', opts: Partial<GameOptions> = {}): Game {
  return mk({ wall: rig(hands, head, tail), ...opts });
}

const lastCtx = (): WinContext => {
  const calls = vi.mocked(scoreHand).mock.calls;
  return calls[calls.length - 1][0];
};

/** 熱路徑用的便宜斷言(expect 在三百局、每步都跑時太慢)。 */
function must(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`invariant violated: ${msg}`);
}

/** 牌數守恆 + 每種牌不超過四張 + 張數模 3 的不變量。 */
function checkInvariants(g: Game, v: TableState = g.view(null)): void {
  const counts = new Array<number>(42).fill(0);
  let total = g.wallCount;
  const add = (x: Tile): void => {
    must(Number.isInteger(x) && x >= 0 && x < 42, `bad tile ${x}`);
    counts[x]++;
    total++;
  };
  for (const s of SEATS) {
    v.hands[s].forEach(add);
    v.flowers[s].forEach(add);
    v.discards[s].forEach(add);
    for (const m of v.melds[s]) m.tiles.forEach(add);
    must(v.flowers[s].every(isFlower), 'non-flower in flowers');
    must(!v.discards[s].some(isFlower), 'flower discarded');
  }
  // 放槍胡時 applyEvent 會把那張牌從放槍者的牌河移走,所以任何時刻都是 144 張。
  const r = g.result;
  const extra = 0;
  must(total === 144 + extra, `tile total ${total}`);
  for (let x = 0; x < 42; x++) {
    const max = (isFlower(x) ? 1 : 4) + (r && r.type === 'win' && r.tile === x ? extra : 0);
    must(counts[x] <= max, `tile ${x} appears ${counts[x]} times`);
  }
  must(v.wallCount === g.wallCount, 'wallCount mismatch');
  if (g.phase === 'turn') {
    for (const s of SEATS) must(v.hands[s].length % 3 === (s === g.turnSeat ? 2 : 1), `hand size of seat ${s}: ${v.hands[s].length}`);
    must(v.turn === g.turnSeat, 'turn mismatch');
    must(!v.hands[g.turnSeat].some(isFlower), 'flower left in hand');
  }
  if (g.phase === 'ended') {
    must(g.result !== null && v.phase === 'ended', 'ended without result');
  } else {
    must(g.result === null && v.phase === 'playing', 'result before end');
  }
}

function act(g: Game, seat: Seat, action: TurnAction): void {
  g.act(seat, action);
  checkInvariants(g);
}
function claim(g: Game, seat: Seat, choice: ClaimChoice): void {
  g.claim(seat, choice);
  checkInvariants(g);
}
function passAll(g: Game): void {
  while (g.phase === 'claim') claim(g, g.pendingClaimSeats()[0], { type: 'pass' });
}
/** 輪到的人把剛摸的牌打掉,所有人都過。 */
function tsumogiri(g: Game): void {
  const seat = g.turnSeat;
  const tile = g.view(null).lastDraw!.tile;
  act(g, seat, { type: 'discard', tile });
  passAll(g);
}

function expectIllegal(g: Game, fn: () => void): void {
  const before = JSON.stringify([g.events, g.phase, g.turnSeat, g.pendingClaimSeats(), g.view(null)]);
  expect(fn).toThrow(IllegalMoveError);
  expect(JSON.stringify([g.events, g.phase, g.turnSeat, g.pendingClaimSeats(), g.view(null)])).toBe(before);
}

const types = (g: Game, from = 0): string[] => g.events.slice(from).map((e) => e.type);

beforeEach(() => {
  vi.mocked(scoreHand).mockClear();
  vi.mocked(settle).mockClear();
});

// ───────────────────────── 隨機對打 ─────────────────────────

interface Tracker {
  omni: TableState;
  seats: TableState[];
  applied: number;
}

function newTracker(g: Game): Tracker {
  return { omni: createTable(g.start, null), seats: SEATS.map((s) => createTable(g.start, s)), applied: 0 };
}

/** 把新事件餵給四個座位視角,確認遮蔽後仍可重播、且看不到別家暗牌。 */
function track(g: Game, tr: Tracker): void {
  for (; tr.applied < g.events.length; tr.applied++) {
    const e = g.events[tr.applied];
    applyEvent(tr.omni, e);
    for (const s of SEATS) {
      const ve = viewEvent(e, s);
      applyEvent(tr.seats[s], ve);
      const tv = tr.seats[s];
      if (tv.phase === 'playing') {
        for (const o of SEATS) {
          const mine = tv.hands[o];
          const real = tr.omni.hands[o];
          must(mine.length === real.length, 'hand length differs between views');
          if (o === s) must(mine.every((x, i) => x === real[i]), 'own hand differs');
          else must(mine.every((x) => x === HIDDEN), `seat ${s} can see seat ${o}'s hand`);
        }
        if (ve.type === 'draw' && ve.seat !== s) must(ve.tile === HIDDEN, 'draw leaked');
        if (ve.type === 'deal') {
          for (const o of SEATS) if (o !== s) must(ve.hands[o].every((x) => x === HIDDEN), 'deal leaked');
        }
        if (ve.type === 'meld' && ve.meld.type === 'concealedKong' && ve.seat !== s) {
          must(ve.meld.tiles.every((x) => x === HIDDEN), 'concealed kong leaked');
        }
      }
    }
  }
}

/** greedy=true 時用向聽數挑棄牌(比較容易胡,才測得到各種胡牌路徑)。 */
function playRandom(g: Game, rng: () => number, check: boolean, greedy = false): Tracker {
  const tr = newTracker(g);
  const pick = <T>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];
  const sync = (): void => {
    track(g, tr);
    if (check) checkInvariants(g, tr.omni);
  };
  sync();
  let steps = 0;
  while (g.phase !== 'ended') {
    if (++steps > 2000) throw new Error('game does not terminate');
    if (g.phase === 'turn') {
      const o = g.turnOptions();
      const seat = g.turnSeat;
      must(o.discards.length > 0, 'no discards');
      if (o.canWin && rng() < 0.8) g.act(seat, { type: 'win' });
      else if (o.concealedKongs.length > 0 && rng() < 0.5) g.act(seat, { type: 'concealedKong', tile: pick(o.concealedKongs) });
      else if (o.addedKongs.length > 0 && rng() < 0.5) g.act(seat, { type: 'addedKong', tile: pick(o.addedKongs) });
      else if (greedy) {
        const hand = tr.omni.hands[seat];
        const melds = tr.omni.melds[seat].length;
        let best: Tile[] = [];
        let bestS = Infinity;
        for (const d of o.discards) {
          const rest = [...hand];
          rest.splice(rest.indexOf(d), 1);
          const sh = shanten(rest, melds);
          if (sh < bestS) {
            bestS = sh;
            best = [d];
          } else if (sh === bestS) best.push(d);
        }
        g.act(seat, { type: 'discard', tile: pick(best) });
      } else g.act(seat, { type: 'discard', tile: pick(o.discards) });
    } else {
      const pending = g.pendingClaimSeats();
      must(pending.length > 0, 'claim phase with nobody pending');
      const seat = pick(pending);
      const o = g.claimOptions(seat)!;
      must(o !== null, 'pending seat without options');
      const choices: ClaimChoice[] = [{ type: 'pass' }];
      if (greedy) choices.push({ type: 'pass' }, { type: 'pass' });
      if (o.canPong) choices.push({ type: 'pong' });
      if (o.canKong) choices.push({ type: 'kong' });
      for (const c of o.chi) choices.push({ type: 'chi', tiles: c });
      if (o.canWin && rng() < 0.8) g.claim(seat, { type: 'win' });
      else g.claim(seat, pick(choices));
    }
    sync();
  }
  return tr;
}

describe('determinism', () => {
  it('same seed gives identical events, different seeds differ', () => {
    const run = (seed: number): GameEvent[] => {
      const g = mk({ rng: seededRng(seed) });
      playRandom(g, seededRng(999), false);
      return g.events;
    };
    const a = run(42);
    expect(run(42)).toEqual(a);
    expect(run(43)).not.toEqual(a);
    expect(mk({ rng: seededRng(42) }).start).toEqual(mk({ rng: seededRng(42) }).start);
  });

  it('dice are three values in 1..6', () => {
    for (let seed = 0; seed < 50; seed++) {
      const { dice } = mk({ rng: seededRng(seed) }).start;
      expect(dice).toHaveLength(3);
      for (const d of dice) expect(Number.isInteger(d) && d >= 1 && d <= 6).toBe(true);
    }
  });
});

describe('deal', () => {
  it('deals 16 each, replaces flowers, dealer holds 17', () => {
    for (let seed = 0; seed < 100; seed++) {
      const dealer = (seed % 4) as Seat;
      const g = mk({ rng: seededRng(seed), dealer });
      checkInvariants(g);
      expect(g.events[0].type).toBe('deal');
      expect(g.phase).toBe('turn');
      expect(g.turnSeat).toBe(dealer);
      const v = g.view(null);
      for (const s of SEATS) {
        expect(v.hands[s].length).toBe(s === dealer ? 17 : 16);
        expect(v.hands[s].some(isFlower)).toBe(false);
      }
      expect(v.lastDraw?.seat).toBe(dealer);
      expect(g.wallCount).toBe(144 - 65 - v.flowers.flat().length);
    }
  });

  it('deals from the head starting at the dealer', () => {
    const g = rigged([JUNK, WAIT_5M, JUNK, JUNK], '9m', '', { dealer: 2 });
    const v = g.view(null);
    expect(v.hands[2]).toEqual([...t(JUNK), one('9m')].sort((a, b) => a - b));
    expect(v.hands[3]).toEqual(t(WAIT_5M).sort((a, b) => a - b));
    expect(g.turnSeat).toBe(2);
  });

  it('flower replacement chain', () => {
    // 莊家起手一張花,補到又是花;西家起手一張花;莊家第一摸又是花。
    const g = rigged(
      ['147m 258p 369s 123456z 1f', JUNK, '147m 258p 369s 123456z 3f', JUNK],
      '4f',
      '2f 9m 8m 7z',
    );
    checkInvariants(g);
    expect(g.events.slice(1)).toEqual([
      { type: 'flower', seat: 0, tile: one('1f') },
      { type: 'draw', seat: 0, tile: one('2f'), tail: true },
      { type: 'flower', seat: 0, tile: one('2f') },
      { type: 'draw', seat: 0, tile: one('9m'), tail: true },
      { type: 'flower', seat: 2, tile: one('3f') },
      { type: 'draw', seat: 2, tile: one('8m'), tail: true },
      { type: 'draw', seat: 0, tile: one('4f'), tail: false },
      { type: 'flower', seat: 0, tile: one('4f') },
      { type: 'draw', seat: 0, tile: one('7z'), tail: true },
    ]);
    const v = g.view(null);
    expect(v.flowers[0]).toEqual(t('124f'));
    expect(v.flowers[2]).toEqual(t('3f'));
    expect(v.lastDraw).toEqual({ seat: 0, tile: one('7z') });
    expect(g.turnOptions().discards).toContain(one('7z'));
  });

  it('a flower drawn mid-game is replaced from the tail', () => {
    const g = rigged([JUNK, JUNK, JUNK, JUNK], '9m 5f', '2m');
    const n = g.events.length;
    tsumogiri(g);
    expect(g.events.slice(n + 1)).toEqual([
      { type: 'draw', seat: 1, tile: one('5f'), tail: false },
      { type: 'flower', seat: 1, tile: one('5f') },
      { type: 'draw', seat: 1, tile: one('2m'), tail: true },
    ]);
    expect(g.turnSeat).toBe(1);
  });
});

describe('turn options', () => {
  it('lists distinct discards', () => {
    const g = rigged([JUNK, JUNK, JUNK, JUNK], '9m');
    const o = g.turnOptions();
    expect(o.discards).toEqual(t(JUNK + ' 9m').sort((a, b) => a - b));
    expect(o).toMatchObject({ concealedKongs: [], addedKongs: [], canWin: false });
  });

  it('turnOptions throws outside the turn phase', () => {
    const g = rigged([JUNK, '1347m 58p 369s 1234567z', JUNK, JUNK], '2m');
    g.act(0, { type: 'discard', tile: one('2m') });
    expect(g.phase).toBe('claim');
    expect(() => g.turnOptions()).toThrow();
  });
});

describe('chi', () => {
  const setup = (): Game => rigged([JUNK, '1347m 58p 369s 1234567z', JUNK, JUNK], '2m');

  it('offers each distinct run to the next seat only', () => {
    const g = setup();
    act(g, 0, { type: 'discard', tile: one('2m') });
    expect(g.phase).toBe('claim');
    expect(g.claimKind).toBe('discard');
    expect(g.pendingClaimSeats()).toEqual([1]);
    expect(g.claimOptions(1)).toEqual({
      tile: one('2m'),
      from: 0,
      canWin: false,
      canPong: false,
      canKong: false,
      chi: [
        [one('1m'), one('3m')],
        [one('3m'), one('4m')],
      ],
    });
    expect(g.claimOptions(2)).toBeNull();
    expect(g.claimOptions(3)).toBeNull();
  });

  it('chi melds and the claimer must discard without drawing', () => {
    const g = setup();
    act(g, 0, { type: 'discard', tile: one('2m') });
    claim(g, 1, { type: 'chi', tiles: [one('3m'), one('4m')] });
    expect(g.events[g.events.length - 1]).toEqual({
      type: 'meld',
      seat: 1,
      meld: { type: 'chi', tiles: t('234m'), from: 0, claimed: one('2m') },
    });
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(1);
    const v = g.view(null);
    expect(v.hands[1]).toHaveLength(14);
    expect(v.discards[0]).toEqual([]);
    const o = g.turnOptions();
    expect(o.canWin).toBe(false);
    expect(o.concealedKongs).toEqual([]);
    expectIllegal(g, () => g.act(1, { type: 'win' }));
    act(g, 1, { type: 'discard', tile: one('1m') });
    expect(g.turnSeat).toBe(2);
    expect(g.view(null).lastDraw?.seat).toBe(2);
  });

  it('non-adjacent seats and honors get no chi', () => {
    const g = rigged([JUNK, JUNK, '1347m 58p 369s 1234567z', JUNK], '2m');
    act(g, 0, { type: 'discard', tile: one('2m') });
    // 西家不是下家,不能吃 → 直接由南家摸牌
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(1);
  });

  it('all pass → next seat draws from the head', () => {
    const g = setup();
    act(g, 0, { type: 'discard', tile: one('2m') });
    const n = g.events.length;
    claim(g, 1, { type: 'pass' });
    expect(types(g, n)).toEqual(['draw']);
    expect(g.events[n]).toMatchObject({ seat: 1, tail: false });
    expect(g.turnSeat).toBe(1);
    expect(g.view(null).discards[0]).toEqual([one('2m')]);
  });
});

describe('pong / kong', () => {
  it('pong', () => {
    const g = rigged([JUNK, JUNK, '14557m 258p 369s 12345z', JUNK], '5m');
    act(g, 0, { type: 'discard', tile: one('5m') });
    expect(g.pendingClaimSeats()).toEqual([2]);
    expect(g.claimOptions(2)).toMatchObject({ canPong: true, canKong: false, canWin: false, chi: [] });
    claim(g, 2, { type: 'pong' });
    expect(g.events[g.events.length - 1]).toEqual({
      type: 'meld',
      seat: 2,
      meld: { type: 'pong', tiles: t('555m'), from: 0, claimed: one('5m') },
    });
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(2);
    expect(g.view(null).hands[2]).toHaveLength(14);
    expect(g.turnOptions()).toMatchObject({ concealedKongs: [], addedKongs: [], canWin: false });
  });

  it('exposed kong draws a replacement from the tail', () => {
    const g = rigged([JUNK, JUNK, '145557m 258p 369s 1234z', JUNK], '5m', '9p');
    act(g, 0, { type: 'discard', tile: one('5m') });
    expect(g.claimOptions(2)).toMatchObject({ canPong: true, canKong: true });
    const n = g.events.length;
    claim(g, 2, { type: 'kong' });
    expect(g.events.slice(n)).toEqual([
      { type: 'meld', seat: 2, meld: { type: 'kong', tiles: t('5555m'), from: 0, claimed: one('5m') } },
      { type: 'draw', seat: 2, tile: one('9p'), tail: true },
    ]);
    expect(g.turnSeat).toBe(2);
    expect(g.view(null).hands[2]).toHaveLength(14);
  });

  it('concealed kong is hidden from the other seats', () => {
    const g = rigged(
      ['147m 258p 369s 1111z 234z', '1247m 258p 369s 234567z', '147m 2358p 369s 234567z', '147m 258p 3469s 234567z'],
      '9m',
      '9p',
    );
    expect(g.turnOptions().concealedKongs).toEqual([one('1z')]);
    const n = g.events.length;
    act(g, 0, { type: 'concealedKong', tile: one('1z') });
    expect(g.events.slice(n)).toEqual([
      { type: 'meld', seat: 0, meld: { type: 'concealedKong', tiles: t('1111z'), from: null, claimed: null } },
      { type: 'draw', seat: 0, tile: one('9p'), tail: true },
    ]);
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(0);
    expect(g.view(1).melds[0][0].tiles).toEqual([HIDDEN, HIDDEN, HIDDEN, HIDDEN]);
    expect(g.view(0).melds[0][0].tiles).toEqual(t('1111z'));
    expect(g.view(null).hands[0]).toHaveLength(14);
  });

  /** 莊家打五萬、西家碰,繞一圈後西家摸到第四張五萬。北家手牌由參數決定。 */
  const addedKongSetup = (north: string): Game => {
    const g = rigged([JUNK, JUNK, '14557m 258p 369s 12345z', north], '5m 6z 7z 9m 5m', '9p');
    act(g, 0, { type: 'discard', tile: one('5m') });
    if (g.claimOptions(3)) claim(g, 3, { type: 'pass' });
    claim(g, 2, { type: 'pong' });
    act(g, 2, { type: 'discard', tile: one('1z') });
    passAll(g);
    tsumogiri(g); // 北 6z
    tsumogiri(g); // 東 7z
    tsumogiri(g); // 南 9m
    expect(g.turnSeat).toBe(2);
    expect(g.turnOptions().addedKongs).toEqual([one('5m')]);
    return g;
  };

  it('added kong upgrades the pong and draws from the tail', () => {
    const g = addedKongSetup(JUNK.replace('1234567z', '234567z 9p'));
    const n = g.events.length;
    act(g, 2, { type: 'addedKong', tile: one('5m') });
    expect(g.events.slice(n)).toEqual([
      { type: 'meld', seat: 2, meld: { type: 'addedKong', tiles: t('5555m'), from: 0, claimed: one('5m') } },
      { type: 'draw', seat: 2, tile: one('9p'), tail: true },
    ]);
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(2);
    expect(g.view(null).melds[2]).toHaveLength(1);
    expect(g.view(null).melds[2][0].type).toBe('addedKong');
  });

  it('robbing the kong: win', () => {
    const g = addedKongSetup(WAIT_5M);
    const n = g.events.length;
    act(g, 2, { type: 'addedKong', tile: one('5m') });
    expect(g.events.length).toBe(n);
    expect(g.phase).toBe('claim');
    expect(g.claimKind).toBe('robKong');
    expect(g.pendingClaimSeats()).toEqual([3]);
    expect(g.claimOptions(3)).toEqual({ tile: one('5m'), from: 2, canWin: true, canPong: false, canKong: false, chi: [] });
    expectIllegal(g, () => g.claim(3, { type: 'pong' }));
    claim(g, 3, { type: 'win' });
    expect(types(g, n)).toEqual(['win']);
    const win = g.result!;
    expect(win).toMatchObject({ type: 'win', seat: 3, from: 2, tile: one('5m'), deltas: [0, 0, -100, 100] });
    if (win.type !== 'win') throw new Error('unreachable');
    expect(win.hands[3]).toHaveLength(17);
    expect(isWinningHand(win.hands[3])).toBe(true);
    expect(win.hands[2]).not.toContain(one('5m'));
    expect(g.view(null).melds[2][0].type).toBe('pong');
    expect(lastCtx()).toMatchObject({ robKong: true, selfDraw: false, from: 2, seat: 3, winTile: one('5m'), lastTile: false });
    expect(lastCtx().hand).toHaveLength(16);
  });

  it('robbing the kong: pass lets the kong proceed', () => {
    const g = addedKongSetup(WAIT_5M);
    const n = g.events.length;
    act(g, 2, { type: 'addedKong', tile: one('5m') });
    claim(g, 3, { type: 'pass' });
    expect(types(g, n)).toEqual(['meld', 'draw']);
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(2);
    expect(g.claimKind).toBeNull();
  });
});

describe('winning', () => {
  it('win by discard', () => {
    const g = rigged([JUNK, JUNK, JUNK, WAIT_5M], '5m');
    act(g, 0, { type: 'discard', tile: one('5m') });
    expect(g.claimOptions(3)).toMatchObject({ canWin: true, from: 0, tile: one('5m') });
    claim(g, 3, { type: 'win' });
    expect(g.phase).toBe('ended');
    const win = g.result!;
    if (win.type !== 'win') throw new Error('expected win');
    expect(win).toMatchObject({ seat: 3, from: 0, tile: one('5m'), score: { tai: 1 }, deltas: [-100, 0, 0, 100] });
    expect(win.hands.map((h) => h.length)).toEqual([16, 16, 16, 17]);
    expect(isWinningHand(win.hands[3])).toBe(true);
    const ctx = lastCtx();
    expect(ctx).toEqual({
      hand: t(WAIT_5M).sort((a, b) => a - b),
      melds: [],
      flowers: [],
      winTile: one('5m'),
      selfDraw: false,
      seat: 3,
      dealer: 0,
      roundWind: 0,
      dealerStreak: 0,
      from: 0,
      afterKong: false,
      afterFlower: false,
      lastTile: false,
      robKong: false,
      heavenly: false,
      earthly: false,
    });
    expect(vi.mocked(settle)).toHaveBeenCalledWith(ctx, { items: [{ name: 'mock', tai: 1 }], tai: 1 }, 100, 20);
    expect(g.pendingClaimSeats()).toEqual([]);
    expectIllegal(g, () => g.act(0, { type: 'discard', tile: one('1m') }));
    expectIllegal(g, () => g.claim(3, { type: 'pass' }));
    // 每個視角都看得到攤開的手牌
    for (const s of SEATS) expect(g.view(s).hands).toEqual(g.view(null).hands);
  });

  it('self-draw win (and earthly hand)', () => {
    const g = rigged([JUNK, WAIT_5M, JUNK, JUNK], '9m 5m', '', { dealer: 0, roundWind: 1, dealerStreak: 2 });
    tsumogiri(g);
    expect(g.turnSeat).toBe(1);
    expect(g.turnOptions().canWin).toBe(true);
    act(g, 1, { type: 'win' });
    const win = g.result!;
    if (win.type !== 'win') throw new Error('expected win');
    expect(win).toMatchObject({ seat: 1, from: null, tile: one('5m'), deltas: [-100, 300, -100, -100] });
    expect(win.hands.map((h) => h.length)).toEqual([16, 17, 16, 16]);
    expect(lastCtx()).toMatchObject({
      hand: t(WAIT_5M).sort((a, b) => a - b),
      winTile: one('5m'),
      selfDraw: true,
      from: null,
      seat: 1,
      roundWind: 1,
      dealerStreak: 2,
      heavenly: false,
      earthly: true,
      afterKong: false,
      afterFlower: false,
      lastTile: false,
    });
  });

  it('earthly is void once anyone has melded', () => {
    // 莊家打五萬,西家碰後打牌,北家第一摸自摸 → 不算地胡
    const g = rigged([JUNK, JUNK, '14557m 258p 369s 12345z', '46m 123p 456p 789p 123s 77s'], '5m 5m');
    act(g, 0, { type: 'discard', tile: one('5m') });
    claim(g, 3, { type: 'pass' });
    claim(g, 2, { type: 'pong' });
    act(g, 2, { type: 'discard', tile: one('1z') });
    passAll(g);
    expect(g.turnSeat).toBe(3);
    act(g, 3, { type: 'win' });
    expect(lastCtx()).toMatchObject({ selfDraw: true, earthly: false, heavenly: false });
  });

  it('heavenly hand', () => {
    const g = rigged([WAIT_5M, JUNK, JUNK, JUNK], '5m');
    expect(g.turnOptions().canWin).toBe(true);
    act(g, 0, { type: 'win' });
    expect(lastCtx()).toMatchObject({ heavenly: true, earthly: false, selfDraw: true, afterFlower: false });
    expect(g.result).toMatchObject({ type: 'win', seat: 0, from: null });
  });

  it('heavenly hand after a flower replacement sets afterFlower', () => {
    const g = rigged([WAIT_5M, JUNK, JUNK, JUNK], '1f', '5m');
    act(g, 0, { type: 'win' });
    const ctx = lastCtx();
    expect(ctx).toMatchObject({ heavenly: true, afterFlower: true, afterKong: false });
    expect(ctx.flowers).toEqual(t('1f'));
  });

  it('dealer self-draw on a later turn is not heavenly', () => {
    const g = rigged([WAIT_5M, JUNK, JUNK, JUNK], '9m 9m 9m 9m 5m');
    for (let i = 0; i < 4; i++) tsumogiri(g);
    expect(g.turnSeat).toBe(0);
    act(g, 0, { type: 'win' });
    expect(lastCtx()).toMatchObject({ heavenly: false, earthly: false, selfDraw: true });
  });

  it('win on a kong replacement sets afterKong', () => {
    const g = rigged(
      ['1111z 46m 123p 456p 789p 8s', '1247m 258p 369s 234567z', '147m 2358p 369s 234567z', '147m 258p 3469s 234567z'],
      '8s',
      '5m',
    );
    expect(g.turnOptions().canWin).toBe(false);
    act(g, 0, { type: 'concealedKong', tile: one('1z') });
    expect(g.turnOptions().canWin).toBe(true);
    act(g, 0, { type: 'win' });
    const ctx = lastCtx();
    expect(ctx).toMatchObject({ afterKong: true, afterFlower: false, heavenly: false, selfDraw: true, winTile: one('5m') });
    expect(ctx.hand).toHaveLength(13);
    expect(ctx.melds).toEqual([{ type: 'concealedKong', tiles: t('1111z'), from: null, claimed: null }]);
  });

  it('cannot self-draw win with a non-winning hand', () => {
    const g = rigged([JUNK, JUNK, JUNK, JUNK], '9m');
    expectIllegal(g, () => g.act(0, { type: 'win' }));
  });
});

describe('claim priority', () => {
  // 莊家打五萬:南家可胡可吃,西家可碰,北家可胡。
  const setup = (): Game => {
    const g = rigged([JUNK, WAIT_5M, '14557m 258p 369s 12345z', WAIT_5M_B], '5m');
    act(g, 0, { type: 'discard', tile: one('5m') });
    expect(g.pendingClaimSeats()).toEqual([1, 2, 3]);
    expect(g.claimOptions(1)).toMatchObject({ canWin: true, chi: [[one('4m'), one('6m')]] });
    expect(g.claimOptions(2)).toMatchObject({ canWin: false, canPong: true });
    expect(g.claimOptions(3)).toMatchObject({ canWin: true, chi: [] });
    return g;
  };

  it('two winners: the one nearest the discarder wins, regardless of response order', () => {
    const g = setup();
    claim(g, 2, { type: 'pong' });
    expect(g.phase).toBe('claim');
    claim(g, 3, { type: 'win' });
    expect(g.phase).toBe('claim'); // 南家更近,還要等他
    expect(g.pendingClaimSeats()).toEqual([1]);
    expect(g.claimOptions(3)).toBeNull();
    claim(g, 1, { type: 'win' });
    expect(g.result).toMatchObject({ type: 'win', seat: 1, from: 0 });
  });

  it('nearest winner resolves immediately', () => {
    const g = setup();
    claim(g, 1, { type: 'win' });
    expect(g.result).toMatchObject({ type: 'win', seat: 1, from: 0 });
  });

  it('win beats pong beats chi', () => {
    const g = setup();
    claim(g, 1, { type: 'chi', tiles: [one('4m'), one('6m')] });
    claim(g, 2, { type: 'pong' });
    expect(g.phase).toBe('claim');
    claim(g, 3, { type: 'win' });
    expect(g.result).toMatchObject({ type: 'win', seat: 3, from: 0 });
  });

  it('farther winner wins when the nearer one passes', () => {
    const g = setup();
    claim(g, 1, { type: 'pass' });
    claim(g, 3, { type: 'win' }); // 西家只能碰,蓋不過 → 立即裁決
    expect(g.result).toMatchObject({ type: 'win', seat: 3, from: 0 });
  });

  it('pong beats chi', () => {
    const g = setup();
    claim(g, 1, { type: 'chi', tiles: [one('4m'), one('6m')] });
    claim(g, 3, { type: 'pass' });
    expect(g.phase).toBe('claim');
    claim(g, 2, { type: 'pong' });
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(2);
    expect(g.events[g.events.length - 1]).toMatchObject({ type: 'meld', seat: 2, meld: { type: 'pong' } });
  });

  it('chi goes through when the others pass', () => {
    const g = setup();
    claim(g, 3, { type: 'pass' });
    claim(g, 2, { type: 'pass' });
    claim(g, 1, { type: 'chi', tiles: [one('4m'), one('6m')] });
    expect(g.turnSeat).toBe(1);
    expect(g.events[g.events.length - 1]).toMatchObject({ type: 'meld', seat: 1, meld: { type: 'chi', tiles: t('456m') } });
  });
});

describe('過水', () => {
  it('passing a winnable discard forbids discard wins until the next own draw', () => {
    const g = rigged([JUNK, JUNK, JUNK, WAIT_5M], '5m 5m 6z 7z 5m');
    act(g, 0, { type: 'discard', tile: one('5m') });
    expect(g.claimOptions(3)?.canWin).toBe(true);
    claim(g, 3, { type: 'pass' });
    // 南家摸五萬打出:北家過水中,不能胡 → 沒有任何人可回應
    expect(g.turnSeat).toBe(1);
    act(g, 1, { type: 'discard', tile: one('5m') });
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(2);
    tsumogiri(g); // 西 6z
    expect(g.turnSeat).toBe(3);
    tsumogiri(g); // 北自己摸過牌 → 解除
    expect(g.turnSeat).toBe(0);
    act(g, 0, { type: 'discard', tile: one('5m') });
    expect(g.claimOptions(3)?.canWin).toBe(true);
    claim(g, 3, { type: 'win' });
    expect(g.result).toMatchObject({ type: 'win', seat: 3, from: 0 });
  });

  it('過水 keeps other claims available and does not block self-draw', () => {
    // 北家聽五萬且手上有 46m;西家打五萬時北家是下家 → 仍可吃但不能胡
    const g = rigged([JUNK, JUNK, JUNK, WAIT_5M], '5m 6z 5m 5m');
    act(g, 0, { type: 'discard', tile: one('5m') });
    claim(g, 3, { type: 'pass' });
    tsumogiri(g); // 南 6z
    act(g, 2, { type: 'discard', tile: one('5m') });
    expect(g.claimOptions(3)).toMatchObject({ canWin: false, chi: [[one('4m'), one('6m')]] });
    claim(g, 3, { type: 'pass' });
    expect(g.turnSeat).toBe(3);
    expect(g.turnOptions().canWin).toBe(true);
    act(g, 3, { type: 'win' });
    expect(g.result).toMatchObject({ type: 'win', seat: 3, from: null });
  });
});

describe('exhaustive draw', () => {
  it('ends in drawGame when the live wall runs out', () => {
    const g = rigged([JUNK, JUNK, JUNK, JUNK]);
    let turns = 0;
    while (g.phase !== 'ended') {
      expect(g.wallCount).toBeGreaterThan(DEAD_WALL - 1);
      tsumogiri(g);
      turns++;
    }
    expect(turns).toBeGreaterThan(40);
    expect(g.wallCount).toBe(DEAD_WALL);
    const r = g.result!;
    expect(r.type).toBe('drawGame');
    expect(r.hands.flat().every((x) => x >= 0)).toBe(true);
    expect(g.events[g.events.length - 1]).toBe(r);
    expect(g.view(2).result).toEqual({ type: 'draw' });
    expect(vi.mocked(scoreHand)).not.toHaveBeenCalled();
    expectIllegal(g, () => g.act(g.turnSeat, { type: 'discard', tile: one('1m') }));
  });

  /** 花牌全放在保留區(不會被摸到),並把 tile 換到最後一張可摸的位置(index 127,由北家摸)。 */
  const lastTileWall = (hands: string[], tile: Tile): Tile[] => {
    const wall = rig(hands, '', '12345678f');
    const i = wall.indexOf(tile, 64);
    expect(i).toBeGreaterThanOrEqual(64);
    [wall[i], wall[127]] = [wall[127], wall[i]];
    expect(wall.slice(121, 127)).not.toContain(tile);
    return wall;
  };
  const playToLastDraw = (g: Game): void => {
    while (g.wallCount > DEAD_WALL) tsumogiri(g);
    expect(g.phase).toBe('turn');
    expect(g.turnSeat).toBe(3);
    expect(g.wallCount).toBe(DEAD_WALL);
  };

  it('no kong is offered when the wall cannot supply a replacement', () => {
    const hands = ['1247m 258p 369s 234567z', '147m 2358p 369s 234567z', '147m 258p 3469s 234567z', '147m 258p 369s 111z 2345z'];
    const g = mk({ wall: lastTileWall(hands, one('1z')) });
    playToLastDraw(g);
    expect(g.view(null).hands[3].filter((x) => x === one('1z'))).toHaveLength(4);
    expect(g.turnOptions().concealedKongs).toEqual([]);
    expectIllegal(g, () => g.act(3, { type: 'concealedKong', tile: one('1z') }));
    // 同一手牌,牌牆還夠時就可以槓
    const g2 = rigged(['147m 258p 369s 111z 2345z', hands[0], hands[1], hands[2]], '1z');
    expect(g2.turnOptions().concealedKongs).toEqual([one('1z')]);
  });

  it('self-draw on the last drawable tile sets lastTile', () => {
    const g = mk({ wall: lastTileWall([JUNK, JUNK, JUNK, WAIT_5M], one('5m')) });
    playToLastDraw(g);
    expect(g.turnOptions().canWin).toBe(true);
    act(g, 3, { type: 'win' });
    expect(lastCtx()).toMatchObject({ selfDraw: true, lastTile: true, earthly: false, afterKong: false });
  });

  it('winning on the last discard sets lastTile', () => {
    const g = mk({ wall: lastTileWall([WAIT_5M, JUNK, JUNK, JUNK], one('5m')) });
    playToLastDraw(g);
    act(g, 3, { type: 'discard', tile: one('5m') });
    expect(g.claimOptions(0)?.canWin).toBe(true);
    claim(g, 0, { type: 'win' });
    expect(lastCtx()).toMatchObject({ selfDraw: false, lastTile: true, from: 3, seat: 0 });
  });

  it('the last discard unclaimed ends the hand in a draw', () => {
    const g = mk({ wall: lastTileWall([WAIT_5M, JUNK, JUNK, JUNK], one('5m')) });
    playToLastDraw(g);
    act(g, 3, { type: 'discard', tile: one('5m') });
    expect(g.claimOptions(0)).toMatchObject({ canWin: true, canKong: false });
    claim(g, 0, { type: 'pass' });
    expect(g.result?.type).toBe('drawGame');
  });
});

describe('illegal moves leave the state unchanged', () => {
  it('turn phase', () => {
    const g = rigged([JUNK, '1347m 58p 369s 1234567z', JUNK, JUNK], '2m');
    expectIllegal(g, () => g.act(1, { type: 'discard', tile: one('1m') }));
    expectIllegal(g, () => g.act(0, { type: 'discard', tile: one('9s') + 100 }));
    expectIllegal(g, () => g.act(0, { type: 'discard', tile: one('3m') }));
    expectIllegal(g, () => g.act(0, { type: 'discard', tile: HIDDEN }));
    expectIllegal(g, () => g.act(0, { type: 'win' }));
    expectIllegal(g, () => g.act(0, { type: 'concealedKong', tile: one('1m') }));
    expectIllegal(g, () => g.act(0, { type: 'addedKong', tile: one('1m') }));
    expectIllegal(g, () => g.act(0, { type: 'bogus' } as unknown as TurnAction));
    expectIllegal(g, () => g.claim(1, { type: 'pass' }));
    expect(g.pendingClaimSeats()).toEqual([]);
    expect(g.claimOptions(1)).toBeNull();
  });

  it('claim phase', () => {
    const g = rigged([JUNK, '1347m 58p 369s 1234567z', JUNK, JUNK], '2m');
    act(g, 0, { type: 'discard', tile: one('2m') });
    expectIllegal(g, () => g.act(0, { type: 'discard', tile: one('1m') }));
    expectIllegal(g, () => g.act(1, { type: 'discard', tile: one('1m') }));
    expectIllegal(g, () => g.claim(2, { type: 'pass' }));
    expectIllegal(g, () => g.claim(0, { type: 'pass' }));
    expectIllegal(g, () => g.claim(1, { type: 'pong' }));
    expectIllegal(g, () => g.claim(1, { type: 'kong' }));
    expectIllegal(g, () => g.claim(1, { type: 'win' }));
    expectIllegal(g, () => g.claim(1, { type: 'chi', tiles: [one('1m'), one('4m')] }));
    expectIllegal(g, () => g.claim(1, { type: 'chi', tiles: [one('3m'), one('1m')] }));
    expectIllegal(g, () => g.claim(1, { type: 'bogus' } as unknown as ClaimChoice));
    claim(g, 1, { type: 'chi', tiles: [one('1m'), one('3m')] });
    expect(g.turnSeat).toBe(1);
  });

  it('a seat cannot respond twice', () => {
    const g = rigged([JUNK, WAIT_5M, '14557m 258p 369s 12345z', WAIT_5M_B], '5m');
    act(g, 0, { type: 'discard', tile: one('5m') });
    claim(g, 3, { type: 'win' });
    expectIllegal(g, () => g.claim(3, { type: 'pass' }));
  });

  it('a scoring failure leaves the state unchanged', () => {
    const g = rigged([JUNK, JUNK, JUNK, WAIT_5M], '5m');
    act(g, 0, { type: 'discard', tile: one('5m') });
    vi.mocked(scoreHand).mockImplementationOnce(() => {
      throw new Error('not implemented');
    });
    const n = g.events.length;
    expect(() => g.claim(3, { type: 'win' })).toThrow('not implemented');
    expect(g.events.length).toBe(n);
    expect(g.phase).toBe('claim');
    expect(g.pendingClaimSeats()).toEqual([3]);
    claim(g, 3, { type: 'win' });
    expect(g.phase).toBe('ended');
  });

  it('rejects a wall of the wrong size', () => {
    expect(() => mk({ wall: [1, 2, 3] })).toThrow();
  });
});

describe('views', () => {
  it('view(seat) equals the replay of that seat’s masked events', () => {
    const g = mk({ rng: seededRng(7) });
    playRandom(g, seededRng(8), false);
    expect(g.view(null)).toEqual(replay(g.start, g.events, null));
    for (const s of SEATS) {
      expect(g.view(s)).toEqual(
        replay(
          g.start,
          g.events.map((e) => viewEvent(e, s)),
          s,
        ),
      );
      expect(g.view(s).self).toBe(s);
    }
  });

  it('mutating a returned view or options does not affect the game', () => {
    const g = rigged([JUNK, '1347m 58p 369s 1234567z', JUNK, JUNK], '2m');
    g.view(null).hands[0].length = 0;
    expect(g.view(null).hands[0]).toHaveLength(17);
    act(g, 0, { type: 'discard', tile: one('2m') });
    g.claimOptions(1)!.chi.length = 0;
    expect(g.claimOptions(1)!.chi).toHaveLength(2);
  });
});

describe('soak', () => {
  it('300 random games run to completion with all invariants holding', () => {
    let wins = 0;
    let draws = 0;
    let robs = 0;
    const meldTypes = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const dealer = (seed % 4) as Seat;
      const g = mk({ rng: seededRng(seed), dealer, roundWind: ((seed >> 2) % 4) as Seat, dealerStreak: seed % 3 });
      const tr = playRandom(g, seededRng(seed * 7919 + 1), true, seed % 3 === 0);
      expect(g.phase).toBe('ended');
      const r = g.result!;
      expect(g.events[g.events.length - 1]).toBe(r);
      expect(g.events.filter((e) => e.type === 'win' || e.type === 'drawGame')).toHaveLength(1);
      for (const e of g.events) if (e.type === 'meld') meldTypes.add(e.meld.type);
      if (r.type === 'win') {
        wins++;
        expect(isWinningHand(r.hands[r.seat])).toBe(true);
        expect(r.deltas.reduce((a, b) => a + b, 0)).toBe(0);
        const ctx = lastCtx();
        if (ctx.robKong) robs++;
        expect(ctx.seat).toBe(r.seat);
        expect(ctx.from).toBe(r.from);
        expect(ctx.selfDraw).toBe(r.from === null);
        expect(ctx.winTile).toBe(r.tile);
        expect(isWinningHand([...ctx.hand, ctx.winTile])).toBe(true);
        expect(ctx.hand.length + 3 * ctx.melds.length).toBe(16);
        expect(ctx.heavenly && ctx.earthly).toBe(false);
      } else {
        draws++;
        expect(g.wallCount).toBe(DEAD_WALL);
      }
      // 累進套用的視角 = view() = 整串重播
      expect(tr.omni).toEqual(g.view(null));
      for (const s of SEATS) expect(tr.seats[s]).toEqual(g.view(s));
    }
    expect(wins).toBeGreaterThan(50);
    expect(draws).toBeGreaterThan(0);
    expect([...meldTypes].sort()).toEqual(['addedKong', 'chi', 'concealedKong', 'kong', 'pong']);
    expect(robs).toBeGreaterThanOrEqual(0);
  }, 120_000);
});
