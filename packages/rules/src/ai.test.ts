import { describe, expect, it } from 'vitest';
import { chooseAction, chooseClaim, fastShanten } from './ai';
import { Game, IllegalMoveError } from './game';
import { shanten } from './hand';
import { createTable, visibleCount } from './table';
import type { TableState } from './table';
import { DEAD_WALL, PLAYABLE_KINDS, fullWall, seededRng, shuffle, sortTiles } from './tiles';
import { HIDDEN } from './types';
import type { AiLevel, ClaimChoice, ClaimOptions, Meld, Seat, Tile, TurnAction, TurnOptions, Wind } from './types';

// 牌的簡寫:m 萬 p 筒 s 索 z 字(1東 2南 3西 4北 5中 6發 7白)
function parse(s: string): Tile[] {
  const out: Tile[] = [];
  let buf: number[] = [];
  for (const ch of s.replace(/\s/g, '')) {
    if (ch >= '0' && ch <= '9') buf.push(Number(ch));
    else {
      const base = { m: 0, p: 9, s: 18, z: 27 }[ch];
      if (base === undefined) throw new Error(`bad suit ${ch}`);
      for (const n of buf) out.push(base + n - 1);
      buf = [];
    }
  }
  return out;
}
const one = (s: string): Tile => parse(s)[0];
const LEVELS: AiLevel[] = ['novice', 'standard'];
const hidden = (n: number): Tile[] => new Array<Tile>(n).fill(HIDDEN);
const pongOf = (s: string, from: Seat): Meld => {
  const t = one(s);
  return { type: 'pong', tiles: [t, t, t], from, claimed: t };
};

/** 座位 0(莊家、東風圈)視角的牌桌;別家手牌全是 HIDDEN。 */
function makeView(hand: string | Tile[], patch: Partial<TableState> = {}): TableState {
  const t = createTable({ dealer: 0, roundWind: 0, dealerStreak: 0, dice: [1, 2, 3] }, 0);
  t.phase = 'playing';
  t.hands = [sortTiles(typeof hand === 'string' ? parse(hand) : [...hand]), hidden(16), hidden(16), hidden(16)];
  t.wallCount = 70;
  t.turn = 0;
  return Object.assign(t, patch);
}

const turnOptions = (view: TableState, patch: Partial<TurnOptions> = {}): TurnOptions => ({
  discards: [...new Set(view.hands[0])].sort((a, b) => a - b),
  concealedKongs: [],
  addedKongs: [],
  canWin: false,
  ...patch,
});

const claimOptions = (tile: string, patch: Partial<ClaimOptions> = {}): ClaimOptions => ({
  tile: one(tile),
  from: 3,
  canWin: false,
  canPong: false,
  canKong: false,
  chi: [],
  ...patch,
});

function isLegalAction(a: TurnAction, o: TurnOptions): boolean {
  if (a.type === 'win') return o.canWin;
  if (a.type === 'discard') return o.discards.includes(a.tile);
  if (a.type === 'concealedKong') return o.concealedKongs.includes(a.tile);
  return o.addedKongs.includes(a.tile);
}

function isLegalClaim(c: ClaimChoice, o: ClaimOptions): boolean {
  if (c.type === 'pass') return true;
  if (c.type === 'win') return o.canWin;
  if (c.type === 'pong') return o.canPong;
  if (c.type === 'kong') return o.canKong;
  return o.chi.some((x) => x[0] === c.tiles[0] && x[1] === c.tiles[1]);
}

describe('fastShanten', () => {
  it('與 hand.shanten 完全一致(隨機手牌,各種副露數)', () => {
    const rng = seededRng(20240611);
    for (let i = 0; i < 3000; i++) {
      const melds = Math.floor(rng() * 5);
      const size = 16 - 3 * melds + (rng() < 0.5 ? 1 : 0);
      const wall = shuffle(fullWall().filter((t) => t < PLAYABLE_KINDS), rng);
      // 一半的牌例偏向同一門,比較容易出現接近胡牌的牌型
      const pool = rng() < 0.5 ? wall : wall.filter((t) => t < 9 || t >= 27 || rng() < 0.2);
      const hand = pool.slice(0, size);
      expect(fastShanten(hand, melds), `${hand.join(',')} melds=${melds}`).toBe(shanten(hand, melds));
    }
  });

  it('已知牌例', () => {
    expect(fastShanten(parse('123m456m789p234s67s55p8s'), 0)).toBe(-1);
    expect(fastShanten(parse('123m456m789p234s67s55p'), 0)).toBe(0);
    expect(fastShanten(parse('55z'), 5)).toBe(-1);
    expect(fastShanten(parse('5z'), 5)).toBe(0);
    expect(fastShanten([...parse('123m45m'), HIDDEN, 34], 3)).toBe(shanten(parse('123m45m'), 3));
  });
});

describe('chooseAction', () => {
  it.each(LEVELS)('%s:能自摸就胡', (level) => {
    const view = makeView('123m456m789p234s678s55p');
    expect(chooseAction(view, turnOptions(view, { canWin: true }), level, seededRng(1))).toEqual({ type: 'win' });
  });

  it.each(LEVELS)('%s:聽牌時打掉孤張字牌', (level) => {
    const view = makeView('123m456m789p234s67s55p3z');
    expect(chooseAction(view, turnOptions(view), level, seededRng(2))).toEqual({ type: 'discard', tile: one('3z') });
  });

  it.each(LEVELS)('%s:孤張字牌先於有搭的數牌', (level) => {
    const view = makeView('123m456m78p23s67s55p19m4z');
    const a = chooseAction(view, turnOptions(view), level, seededRng(3));
    expect(a).toEqual({ type: 'discard', tile: one('4z') });
  });

  it.each(LEVELS)('%s:不拆面子,打掉讓向聽數最小的牌', (level) => {
    // 打 9s 聽 2s/5s/8s 之類;打別的都會退向聽
    const view = makeView('123m456m789p234s67s55p9m');
    const a = chooseAction(view, turnOptions(view), level, seededRng(4));
    expect(a).toEqual({ type: 'discard', tile: one('9m') });
  });

  it.each(LEVELS)('%s:同向聽數時選進張多的打法', (level) => {
    // 13m 的嵌張與 67p 的兩面只留一個:拆嵌張(進張較多)
    const view = makeView('123s456s789s13m67p55p11z9p');
    const before = fastShanten(view.hands[0], 0);
    const a = chooseAction(view, turnOptions(view), level, seededRng(5));
    expect(a.type).toBe('discard');
    if (a.type !== 'discard') return;
    const rest = [...view.hands[0]];
    rest.splice(rest.indexOf(a.tile), 1);
    expect(fastShanten(rest, 0)).toBe(before);
    expect(a.tile).toBe(one('9p'));
  });

  it.each(LEVELS)('%s:暗槓不影響向聽數時會槓', (level) => {
    const view = makeView('1111z123m456m789p23s5p');
    const o = turnOptions(view, { concealedKongs: [one('1z')] });
    expect(chooseAction(view, o, level, seededRng(6))).toEqual({ type: 'concealedKong', tile: one('1z') });
  });

  it.each(LEVELS)('%s:加槓會拆掉順子時不槓', (level) => {
    // 手上的 5m 是 456m 的一部分,加槓會退向聽
    const view = makeView('456m789p23s55p9s', { melds: [[pongOf('5m', 1), pongOf('7z', 2)], [], [], []] });
    const o = turnOptions(view, { addedKongs: [one('5m')] });
    const a = chooseAction(view, o, level, seededRng(7));
    expect(a).toEqual({ type: 'discard', tile: one('9s') });
  });

  it.each(LEVELS)('%s:孤張可加槓時會加槓', (level) => {
    const view = makeView('456m789p23s55p7z', { melds: [[pongOf('7z', 2), pongOf('1m', 1)], [], [], []] });
    const o = turnOptions(view, { addedKongs: [one('7z')] });
    expect(chooseAction(view, o, level, seededRng(8))).toEqual({ type: 'addedKong', tile: one('7z') });
  });

  it('standard:有人三副露時優先打現物;novice 不管', () => {
    const river = parse('9s1m');
    const view = makeView('123m456m789p2s5s9s1z3z55p7m', {
      melds: [[], [], [pongOf('2z', 1), pongOf('4z', 1), pongOf('6z', 3)], []],
      discards: [[], [], river, []],
    });
    const o = turnOptions(view);
    expect(chooseAction(view, o, 'novice', seededRng(9))).toEqual({ type: 'discard', tile: one('3z') });
    expect(chooseAction(view, o, 'standard', seededRng(9))).toEqual({ type: 'discard', tile: one('9s') });
  });

  it('standard:自己已聽牌就不棄和', () => {
    const view = makeView('123m456m789p234s67s55p5s', {
      melds: [[], [], [pongOf('2z', 1), pongOf('4z', 1), pongOf('6z', 3)], []],
      discards: [[], [], parse('1m'), []],
    });
    const a = chooseAction(view, turnOptions(view), 'standard', seededRng(10));
    expect(a.type).toBe('discard');
    if (a.type !== 'discard') return;
    const rest = [...view.hands[0]];
    rest.splice(rest.indexOf(a.tile), 1);
    expect(fastShanten(rest, 0)).toBe(0);
  });

  it('standard:牌牆快摸完而自己還很遠時打安全牌', () => {
    // 三家都算危險;3z 已經看到三張(加上自己一張),是最安全的牌
    const view = makeView('147m258p369s1234z55p19s', {
      wallCount: DEAD_WALL + 8,
      discards: [[], parse('3z3z'), parse('3z'), parse('7z')],
    });
    const a = chooseAction(view, turnOptions(view), 'standard', seededRng(11));
    expect(a).toEqual({ type: 'discard', tile: one('3z') });
  });

  it('只看自己的牌:別家手牌是 HIDDEN 或被誤傳成真牌,決定都一樣', () => {
    const rng = seededRng(77);
    for (let i = 0; i < 200; i++) {
      const wall = shuffle(fullWall().filter((t) => t < PLAYABLE_KINDS), rng);
      const mine = wall.slice(0, 17);
      const a = makeView(mine, { discards: [[], wall.slice(70, 76), wall.slice(76, 82), wall.slice(82, 88)] });
      const b = makeView(mine, { discards: a.discards });
      b.hands = [a.hands[0], wall.slice(17, 33), wall.slice(33, 49), wall.slice(49, 65)];
      for (const level of LEVELS) {
        expect(chooseAction(b, turnOptions(b), level, seededRng(i))).toEqual(chooseAction(a, turnOptions(a), level, seededRng(i)));
      }
    }
  });

  it('同向聽數時避開已經死掉的搭子(進張數用看得到的牌計算)', () => {
    const hand = '123s456s789s13m79p55p11z';
    // 2m 全在河裡:13m 的嵌張沒有進張,應該拆它
    const a = makeView(hand, { discards: [[], parse('222m'), parse('2m'), []] });
    expect(visibleCount(a, one('2m'))).toBe(4);
    const ra = chooseAction(a, turnOptions(a), 'novice', seededRng(12));
    expect(ra.type).toBe('discard');
    if (ra.type === 'discard') expect([one('1m'), one('3m')]).toContain(ra.tile);
    // 換成 8p 全在河裡:應該拆 79p
    const b = makeView(hand, { discards: [[], parse('88p'), parse('8p'), parse('8p')] });
    const rb = chooseAction(b, turnOptions(b), 'novice', seededRng(12));
    expect(rb.type).toBe('discard');
    if (rb.type === 'discard') expect([one('7p'), one('9p')]).toContain(rb.tile);
  });
});

describe('chooseClaim', () => {
  it.each(LEVELS)('%s:能胡就胡', (level) => {
    const view = makeView('123m456m789p234s67s55p');
    const o = claimOptions('8s', { canWin: true, chi: [[one('6s'), one('7s')]] });
    expect(chooseClaim(view, o, level, seededRng(1))).toEqual({ type: 'win' });
  });

  it.each(LEVELS)('%s:碰了就聽牌 → 碰', (level) => {
    const view = makeView('123m456m789p55p77z23s9m');
    expect(fastShanten(view.hands[0], 0)).toBe(1);
    expect(chooseClaim(view, claimOptions('7z', { canPong: true }), level, seededRng(2))).toEqual({ type: 'pong' });
  });

  it.each(LEVELS)('%s:碰了沒有幫助 → 過', (level) => {
    // 99s 是唯一的眼,碰掉之後向聽數不變
    const view = makeView('123m456m789p23s67p99s1z');
    expect(chooseClaim(view, claimOptions('9s', { canPong: true }), level, seededRng(3))).toEqual({ type: 'pass' });
  });

  it.each(LEVELS)('%s:吃了就聽牌 → 吃,而且選對吃法', (level) => {
    const view = makeView('123m456m789p55p23s68m1z');
    expect(fastShanten(view.hands[0], 0)).toBe(1);
    // 來 7m:可用 68m 吃(進聽),也可用 56m 吃(拆掉 456m,沒有幫助)
    const o = claimOptions('7m', { chi: [[one('5m'), one('6m')], [one('6m'), one('8m')]] });
    expect(chooseClaim(view, o, level, seededRng(4))).toEqual({ type: 'chi', tiles: [one('6m'), one('8m')] });
  });

  it.each(LEVELS)('%s:吃了會拆面子 → 過', (level) => {
    const view = makeView('123m456m789p55p23s9m1z7z');
    const o = claimOptions('4m', { chi: [[one('5m'), one('6m')], [one('2m'), one('3m')]] });
    expect(chooseClaim(view, o, level, seededRng(5))).toEqual({ type: 'pass' });
  });

  it.each(LEVELS)('%s:明槓不影響向聽數時會槓', (level) => {
    const view = makeView('777z123m456m789p23s5p');
    const o = claimOptions('7z', { canPong: true, canKong: true });
    expect(chooseClaim(view, o, level, seededRng(6))).toEqual({ type: 'kong' });
  });

  it('早巡、門清、離聽牌還遠:novice 會吃,standard 不吃', () => {
    const view = makeView('13m46m79p13s58s2z3z4z5z66z');
    const o = claimOptions('2m', { chi: [[one('1m'), one('3m')]] });
    const before = fastShanten(view.hands[0], 0);
    expect(before).toBeGreaterThan(2);
    expect(chooseClaim(view, o, 'novice', seededRng(7))).toEqual({ type: 'chi', tiles: [one('1m'), one('3m')] });
    expect(chooseClaim(view, o, 'standard', seededRng(7))).toEqual({ type: 'pass' });
  });

  it('早巡、門清:standard 仍會碰有台的字牌', () => {
    const view = makeView('13m46m79p13s5s1z2z3z4z66z7z');
    const o = claimOptions('6z', { canPong: true });
    expect(chooseClaim(view, o, 'standard', seededRng(8))).toEqual({ type: 'pong' });
  });
});

describe('合法性與決定性(隨機牌桌、隨機選項)', () => {
  const randomView = (rng: () => number): TableState => {
    const wall = shuffle(fullWall().filter((t) => t < PLAYABLE_KINDS), rng);
    const meldCount = Math.floor(rng() * 5);
    const size = 16 - 3 * meldCount + (rng() < 0.5 ? 1 : 0);
    const hand = wall.splice(0, size);
    const melds: Meld[][] = [[], [], [], []];
    for (let i = 0; i < meldCount; i++) melds[0].push({ type: 'pong', tiles: [i, i, i], from: 1, claimed: i });
    const oppMelds = Math.floor(rng() * 5);
    for (let i = 0; i < oppMelds; i++) melds[2].push({ type: 'concealedKong', tiles: hidden(4), from: null, claimed: null });
    const river = (): Tile[] => wall.splice(0, Math.floor(rng() * 15));
    return makeView(hand, {
      melds,
      discards: [river(), river(), river(), river()],
      wallCount: DEAD_WALL + Math.floor(rng() * 60),
      roundWind: Math.floor(rng() * 4) as Wind,
    });
  };
  const randomTile = (rng: () => number): Tile => Math.floor(rng() * 44) - 1; // 含 HIDDEN 與花牌等怪值

  it('chooseAction 只回傳 options 內的動作,且不丟例外', () => {
    const rng = seededRng(4242);
    for (let i = 0; i < 2000; i++) {
      const view = randomView(rng);
      const own = [...new Set(view.hands[0])];
      const o: TurnOptions = {
        discards: rng() < 0.85 ? own.filter(() => rng() < 0.8) : [randomTile(rng), randomTile(rng)],
        concealedKongs: rng() < 0.3 ? [own[Math.floor(rng() * own.length)]] : [],
        addedKongs: rng() < 0.3 ? [rng() < 0.5 ? own[0] : randomTile(rng)] : [],
        canWin: rng() < 0.1,
      };
      if (o.discards.length === 0 && o.concealedKongs.length === 0 && o.addedKongs.length === 0) o.discards = [own[0]];
      for (const level of LEVELS) {
        const a = chooseAction(view, o, level, seededRng(i));
        expect(isLegalAction(a, o), JSON.stringify({ a, o })).toBe(true);
        if (o.canWin) expect(a.type).toBe('win');
        expect(chooseAction(view, o, level, seededRng(i))).toEqual(a);
      }
    }
  });

  it('chooseClaim 只回傳 options 內的選擇,且不丟例外', () => {
    const rng = seededRng(2424);
    for (let i = 0; i < 2000; i++) {
      const view = randomView(rng);
      const tile = rng() < 0.9 ? Math.floor(rng() * PLAYABLE_KINDS) : randomTile(rng);
      const chi: [Tile, Tile][] = [];
      if (rng() < 0.5) {
        if (tile >= 2 && tile < 27 && rng() < 0.7) chi.push([tile - 2, tile - 1]);
        if (tile >= 1 && tile < 26 && rng() < 0.7) chi.push([tile - 1, tile + 1]);
        if (rng() < 0.2) chi.push([randomTile(rng), randomTile(rng)]);
      }
      const o: ClaimOptions = { tile, from: 3, canWin: rng() < 0.1, canPong: rng() < 0.4, canKong: rng() < 0.2, chi };
      for (const level of LEVELS) {
        const c = chooseClaim(view, o, level, seededRng(i));
        expect(isLegalClaim(c, o), JSON.stringify({ c, o })).toBe(true);
        if (o.canWin) expect(c.type).toBe('win');
        expect(chooseClaim(view, o, level, seededRng(i))).toEqual(c);
      }
    }
  });

  it('怪輸入也不丟例外', () => {
    const view = makeView('123m');
    const empty: TurnOptions = { discards: [], concealedKongs: [], addedKongs: [], canWin: false };
    for (const level of LEVELS) {
      expect(() => chooseAction(view, empty, level, seededRng(1))).not.toThrow();
      expect(() => chooseAction({ ...view, self: null }, turnOptions(view), level, seededRng(1))).not.toThrow();
      expect(chooseAction({ ...view, self: null }, turnOptions(view), level, seededRng(1)).type).toBe('discard');
      expect(chooseClaim({ ...view, self: null }, claimOptions('1m', { canPong: true }), level, seededRng(1))).toEqual({ type: 'pass' });
      expect(chooseClaim(makeView([]), claimOptions('1m', { canPong: true, canKong: true }), level, seededRng(1))).toEqual({ type: 'pass' });
    }
  });
});

// ---------------------------------------------------------------------------
// 自我對打:四家電腦用真正的 Game 與算台打完整局
// ---------------------------------------------------------------------------

/** game.ts 還是介面樁(建構子丟 not implemented)時跳過。 */
const gameReady = ((): boolean => {
  try {
    new Game({ dealer: 0, roundWind: 0, dealerStreak: 0, rng: seededRng(1), base: 100, perTai: 20 });
    return true;
  } catch (e) {
    if (e instanceof Error && /not implemented/.test(e.message)) return false;
    throw e;
  }
})();

interface Played {
  game: Game;
  steps: number;
  levels: AiLevel[];
}

function playGame(seed: number): Played {
  // 16 種強度組合都會出現
  const levels = [0, 1, 2, 3].map((i) => ((seed >> i) & 1 ? 'standard' : 'novice') as AiLevel);
  const game = new Game({
    dealer: (seed % 4) as Seat,
    roundWind: ((seed >> 2) % 4) as Wind,
    dealerStreak: seed % 3,
    rng: seededRng(seed),
    base: 100,
    perTai: 20,
  });
  const rng = seededRng(seed * 7919 + 13);
  let steps = 0;
  while (game.phase !== 'ended') {
    if (++steps > 3000) throw new Error(`seed ${seed}: game did not end`);
    if (game.phase === 'turn') {
      const seat = game.turnSeat;
      const o = game.turnOptions();
      const a = chooseAction(game.view(seat), o, levels[seat], rng);
      if (!isLegalAction(a, o)) throw new Error(`seed ${seed}: illegal action ${JSON.stringify(a)}`);
      game.act(seat, a);
    } else {
      const seats = game.pendingClaimSeats();
      if (seats.length === 0) throw new Error(`seed ${seed}: claim phase with nobody pending`);
      const seat = seats[0];
      const o = game.claimOptions(seat);
      if (!o) throw new Error(`seed ${seed}: pending seat ${seat} has no options`);
      const c = chooseClaim(game.view(seat), o, levels[seat], rng);
      if (!isLegalClaim(c, o)) throw new Error(`seed ${seed}: illegal claim ${JSON.stringify(c)}`);
      game.claim(seat, c);
    }
  }
  return { game, steps, levels };
}

describe.skipIf(!gameReady)('自我對打 1,000 局', () => {
  const GAMES = 1000;

  it('無例外、無非法動作、每局都結束、輸贏總和為 0', () => {
    let wins = 0;
    let selfDraws = 0;
    let draws = 0;
    let taiSum = 0;
    let taiMax = 0;
    let steps = 0;
    const seatsByLevel: Record<AiLevel, number> = { novice: 0, standard: 0 };
    const winsByLevel: Record<AiLevel, number> = { novice: 0, standard: 0 };
    const dealInByLevel: Record<AiLevel, number> = { novice: 0, standard: 0 };
    const pointsByLevel: Record<AiLevel, number> = { novice: 0, standard: 0 };
    const itemCounts = new Map<string, number>();
    const started = performance.now();

    for (let seed = 1; seed <= GAMES; seed++) {
      let played: Played;
      try {
        played = playGame(seed);
      } catch (e) {
        if (e instanceof IllegalMoveError) throw new Error(`seed ${seed}: IllegalMoveError: ${e.message}`);
        throw e;
      }
      const { game, levels } = played;
      steps += played.steps;
      for (const l of levels) seatsByLevel[l]++;
      const last = game.events[game.events.length - 1];
      expect(['win', 'drawGame']).toContain(last.type);
      if (last.type === 'win') {
        wins++;
        if (last.from === null) selfDraws++;
        else dealInByLevel[levels[last.from]]++;
        winsByLevel[levels[last.seat]]++;
        expect(last.deltas).toHaveLength(4);
        expect(last.deltas.reduce((a, b) => a + b, 0)).toBe(0);
        expect(last.deltas[last.seat]).toBeGreaterThan(0);
        for (const s of [0, 1, 2, 3]) if (s !== last.seat) expect(last.deltas[s]).toBeLessThanOrEqual(0);
        if (last.from !== null) expect(last.deltas[last.from]).toBe(-last.deltas[last.seat]);
        expect(last.score.tai).toBe(last.score.items.reduce((n, i) => n + i.tai, 0));
        expect(last.score.tai).toBeGreaterThanOrEqual(0);
        for (const s of [0, 1, 2, 3]) pointsByLevel[levels[s]] += last.deltas[s];
        taiSum += last.score.tai;
        taiMax = Math.max(taiMax, last.score.tai);
        for (const i of last.score.items) itemCounts.set(i.name.replace(/\d+/g, 'N'), (itemCounts.get(i.name.replace(/\d+/g, 'N')) ?? 0) + 1);
      } else if (last.type === 'drawGame') {
        draws++;
      }
    }

    const ms = performance.now() - started;
    const pct = (n: number, d: number): string => `${((100 * n) / Math.max(d, 1)).toFixed(1)}%`;
    console.log(
      [
        `self-play: ${GAMES} games, ${(ms / GAMES).toFixed(2)} ms/game, ${(steps / GAMES).toFixed(0)} decisions/game`,
        `wins ${wins} (${pct(wins, GAMES)}; self-draw ${selfDraws}, discard ${wins - selfDraws}), draws ${draws} (${pct(draws, GAMES)})`,
        `avg tai ${(taiSum / Math.max(wins, 1)).toFixed(2)}, max tai ${taiMax}`,
        `win rate per seat-game: novice ${pct(winsByLevel.novice, seatsByLevel.novice)}, standard ${pct(winsByLevel.standard, seatsByLevel.standard)}`,
        `deal-in rate per seat-game: novice ${pct(dealInByLevel.novice, seatsByLevel.novice)}, standard ${pct(dealInByLevel.standard, seatsByLevel.standard)}`,
        `avg points per seat-game: novice ${(pointsByLevel.novice / seatsByLevel.novice).toFixed(1)}, standard ${(pointsByLevel.standard / seatsByLevel.standard).toFixed(1)}`,
        `items: ${[...itemCounts].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(' ')}`,
      ].join('\n'),
    );

    expect(wins + draws).toBe(GAMES);
    // 電腦應該大多數時候打得出結果
    expect(wins).toBeGreaterThan(GAMES * 0.5);
  });

  it('同一個種子重打,事件紀錄完全相同', () => {
    for (const seed of [3, 58, 411]) {
      expect(playGame(seed).game.events).toEqual(playGame(seed).game.events);
    }
  });
});
