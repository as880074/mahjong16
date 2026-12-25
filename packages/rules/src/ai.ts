import type { AiLevel, ClaimChoice, ClaimOptions, Seat, Tile, TurnAction, TurnOptions } from './types';
import type { TableState } from './table';
import { DEAD_WALL, PLAYABLE_KINDS, RED, SEATS, isHonor, rankOf, seatWind, windTile } from './tiles';

/**
 * 電腦對手。只看自己視角的 TableState(別家暗牌是 HIDDEN,一律忽略),
 * 回傳的動作一定取自 options;同樣的輸入與亂數序列會得到同樣的結果,且不丟例外。
 *
 * - novice:向聽數貪婪。打牌取向聽數最小,同分看進張數,再同分先丟孤張字牌/么九。
 * - standard:再加上防守(有人看起來危險時優先打安全牌)與較保守的吃碰。
 */

// ---------------------------------------------------------------------------
// 向聽數(與 hand.ts 的 shanten 同義,但按花色查表,快很多;ai.test.ts 有交叉驗證)
// ---------------------------------------------------------------------------

/** standard:自己打出不到這麼多張之前算「早巡」。 */
const EARLY_TURNS = 4;
/** standard:早巡、門清時,副露後向聽數超過這個值就不吃碰。 */
const EARLY_MAX_SHANTEN = 3;

const MAX_SETS = 5;
const ROW = MAX_SETS + 1;
/** key → 長度 12 的表:[有無眼 × 面子數 m] → 最多可再湊幾個搭子(-1 表示做不到)。 */
const groupCache = new Map<number, Int8Array>();
const GROUP_CACHE_LIMIT = 200_000;

function buildGroup(a: number[], runs: boolean): Int8Array {
  const out = new Int8Array(2 * ROW).fill(-1);
  const n = a.length;
  const walk = (from: number, m: number, d: number, pair: number): void => {
    let i = from;
    while (i < n && a[i] === 0) i++;
    if (i >= n) {
      const k = pair * ROW + m;
      if (d > out[k]) out[k] = d;
      return;
    }
    if (m < MAX_SETS) {
      if (a[i] >= 3) {
        a[i] -= 3;
        walk(i, m + 1, d, pair);
        a[i] += 3;
      }
      if (runs && i + 2 < n && a[i + 1] > 0 && a[i + 2] > 0) {
        a[i]--;
        a[i + 1]--;
        a[i + 2]--;
        walk(i, m + 1, d, pair);
        a[i]++;
        a[i + 1]++;
        a[i + 2]++;
      }
    }
    if (a[i] >= 2) {
      a[i] -= 2;
      if (!pair) walk(i, m, d, 1);
      walk(i, m, d + 1, pair);
      a[i] += 2;
    }
    if (runs) {
      if (i + 1 < n && a[i + 1] > 0) {
        a[i]--;
        a[i + 1]--;
        walk(i, m, d + 1, pair);
        a[i]++;
        a[i + 1]++;
      }
      if (i + 2 < n && a[i + 2] > 0) {
        a[i]--;
        a[i + 2]--;
        walk(i, m, d + 1, pair);
        a[i]++;
        a[i + 2]++;
      }
    }
    const keep = a[i];
    a[i] = 0;
    walk(i + 1, m, d, pair);
    a[i] = keep;
  };
  walk(0, 0, 0, 0);
  return out;
}

function groupTable(c: number[], start: number, len: number, runs: boolean): Int8Array {
  let key = 0;
  for (let i = 0; i < len; i++) key = key * 5 + c[start + i];
  key = key * 2 + (runs ? 1 : 0);
  let t = groupCache.get(key);
  if (!t) {
    t = buildGroup(c.slice(start, start + len), runs);
    if (groupCache.size >= GROUP_CACHE_LIMIT) groupCache.clear();
    groupCache.set(key, t);
  }
  return t;
}

const EMPTY_DP = (): Int8Array => new Int8Array(2 * ROW).fill(-1);

/** c:34 種牌的張數(每種 0–4);need:還要湊幾組面子。 */
function shantenOfCounts(c: number[], need: number): number {
  let dp = EMPTY_DP();
  dp[0] = 0;
  for (let g = 0; g < 4; g++) {
    const t = g < 3 ? groupTable(c, g * 9, 9, true) : groupTable(c, 27, 7, false);
    if (t[0] === 0 && t[1] < 0 && t[ROW] < 0) continue; // 這門沒有牌
    const nd = EMPTY_DP();
    for (let p1 = 0; p1 < 2; p1++) {
      for (let m1 = 0; m1 <= need && m1 <= MAX_SETS; m1++) {
        const d1 = dp[p1 * ROW + m1];
        if (d1 < 0) continue;
        for (let p2 = 0; p2 + p1 < 2; p2++) {
          for (let m2 = 0; m1 + m2 <= need && m2 <= MAX_SETS; m2++) {
            const d2 = t[p2 * ROW + m2];
            if (d2 < 0) continue;
            const k = (p1 + p2) * ROW + m1 + m2;
            if (d1 + d2 > nd[k]) nd[k] = d1 + d2;
          }
        }
      }
    }
    dp = nd;
  }
  let best = 2 * need;
  for (let p = 0; p < 2; p++) {
    for (let m = 0; m <= need && m <= MAX_SETS; m++) {
      const d = dp[p * ROW + m];
      if (d < 0) continue;
      const s = 2 * need - 2 * m - Math.min(d, need - m) - p;
      if (s < best) best = s;
    }
  }
  return best;
}

function toCounts(tiles: Tile[]): number[] {
  const c = new Array<number>(PLAYABLE_KINDS).fill(0);
  for (const t of tiles) if (t >= 0 && t < PLAYABLE_KINDS && c[t] < 4) c[t]++;
  return c;
}

/** 與 hand.ts 的 shanten(tiles, meldCount) 結果相同的快速版(HIDDEN 與花牌會被忽略)。 */
export function fastShanten(tiles: Tile[], meldCount: number): number {
  return shantenOfCounts(toCounts(tiles), Math.max(0, 5 - meldCount));
}

// ---------------------------------------------------------------------------
// 共用分析
// ---------------------------------------------------------------------------

interface Me {
  seat: Seat;
  counts: number[];
  need: number;
  /** 某種牌還沒出現在我看得到的地方的張數(有快取)。 */
  unseen: (t: Tile) => number;
}

function analyse(view: TableState): Me | null {
  const seat = view.self;
  if (seat === null || seat === undefined) return null;
  const hand = view.hands[seat] ?? [];
  const melds = view.melds[seat] ?? [];
  // 與 table.ts 的 visibleCount 同義(棄牌、副露、自己的手牌),但一次數完,
  // 而且別家的手牌一律不看——就算呼叫端誤傳全知視角也不會偷看。
  let seen: number[] | null = null;
  const unseen = (t: Tile): number => {
    if (!seen) {
      seen = new Array<number>(PLAYABLE_KINDS).fill(0);
      const bump = (x: Tile): void => {
        if (x >= 0 && x < PLAYABLE_KINDS) (seen as number[])[x]++;
      };
      for (const s of SEATS) {
        for (const d of view.discards[s] ?? []) bump(d);
        for (const m of view.melds[s] ?? []) for (const x of m.tiles) bump(x);
      }
      for (const h of hand) bump(h);
    }
    return Math.max(0, 4 - seen[t]);
  };
  return { seat, counts: toCounts(hand), need: Math.max(0, 5 - melds.length), unseen };
}

/** 加進 t 有沒有可能讓牌變好:手上要有同種或同花色 ±2 以內的牌。 */
function near(c: number[], t: Tile): boolean {
  if (c[t] > 0) return true;
  if (t >= 27) return false;
  const r = t % 9;
  for (let d = -2; d <= 2; d++) {
    const q = r + d;
    if (d !== 0 && q >= 0 && q <= 8 && c[t - r + q] > 0) return true;
  }
  return false;
}

/** 進張數:再摸哪些牌會讓向聽數下降,把還沒看到的張數加起來。c 是打掉一張之後的牌。 */
function ukeire(me: Me, need: number, s: number): number {
  const c = me.counts;
  let n = 0;
  for (let t = 0; t < PLAYABLE_KINDS; t++) {
    if (c[t] >= 4 || !near(c, t)) continue;
    const left = me.unseen(t);
    if (left === 0) continue;
    c[t]++;
    if (shantenOfCounts(c, need) < s) n += left;
    c[t]--;
  }
  return n;
}

function isValueHonor(view: TableState, seat: Seat, t: Tile): boolean {
  return t >= RED || t === windTile(view.roundWind) || t === windTile(seatWind(seat, view.dealer));
}

/** 想留在手上的程度:越低越先丟。孤張字牌 < 孤張么九 < 孤張中張 < 有搭的牌。 */
function keepValue(view: TableState, me: Me, t: Tile): number {
  const c = me.counts;
  if (isHonor(t)) {
    if (c[t] >= 2) return 7;
    return (isValueHonor(view, me.seat, t) ? 1 : 0) + me.unseen(t) * 0.1;
  }
  const r = rankOf(t);
  let v = Math.min(r, 10 - r, 4) + 1; // 么九 2、二八 3、三七 4、中張 5
  if (c[t] >= 2) v += 4;
  const i = r - 1;
  if ((i >= 1 && c[t - 1] > 0) || (i <= 7 && c[t + 1] > 0)) v += 3;
  else if ((i >= 2 && c[t - 2] > 0) || (i <= 6 && c[t + 2] > 0)) v += 1.5;
  return v;
}

/** 看起來危險的對手(standard 用)。 */
function threats(view: TableState, me: Me, ownShanten: number): Seat[] {
  const late = view.wallCount - DEAD_WALL <= 16 && ownShanten >= 2;
  return SEATS.filter((s) => s !== me.seat && (late || (view.melds[s]?.length ?? 0) >= 3));
}

/** 對某些對手打出 t 的危險度:0 絕對安全(現物),越大越危險。 */
function danger(view: TableState, me: Me, t: Tile, against: Seat[]): number {
  let worst = 0;
  for (const o of against) {
    if (view.discards[o]?.includes(t)) continue; // 現物
    const seen = 4 - me.unseen(t);
    let v: number;
    if (isHonor(t)) v = seen >= 3 ? 0.5 : seen === 2 ? 1 : 2.5;
    else {
      const r = rankOf(t);
      v = 2 + Math.min(r, 10 - r, 4); // 么九 3、二八 4、三七 5、中張 6
      if (seen >= 4) v = 0.5;
      else if (seen === 3) v -= 1;
    }
    if (v > worst) worst = v;
  }
  return worst;
}

// ---------------------------------------------------------------------------
// 自己回合
// ---------------------------------------------------------------------------

function fallbackAction(options: TurnOptions): TurnAction {
  if (options?.canWin) return { type: 'win' };
  if (options?.discards?.length) return { type: 'discard', tile: options.discards[0] };
  if (options?.concealedKongs?.length) return { type: 'concealedKong', tile: options.concealedKongs[0] };
  if (options?.addedKongs?.length) return { type: 'addedKong', tile: options.addedKongs[0] };
  return { type: 'discard', tile: 0 };
}

function decideAction(view: TableState, options: TurnOptions, level: AiLevel, rng: () => number): TurnAction {
  if (options.canWin) return { type: 'win' };
  const noise = rng();
  const me = analyse(view);
  if (!me) return fallbackAction(options);
  const c = me.counts;
  const need = me.need;

  // 每個可打的牌打掉之後的向聽數
  const cands: { tile: Tile; s: number }[] = [];
  let best = Infinity;
  for (const tile of options.discards) {
    let s = 99;
    if (tile >= 0 && tile < PLAYABLE_KINDS && c[tile] > 0) {
      c[tile]--;
      s = shantenOfCounts(c, need);
      c[tile]++;
    }
    cands.push({ tile, s });
    if (s < best) best = s;
  }

  // 槓:不讓向聽數變差才槓
  for (const tile of options.concealedKongs) {
    if (c[tile] < 4) continue;
    c[tile] -= 4;
    const s = shantenOfCounts(c, Math.max(0, need - 1));
    c[tile] += 4;
    if (s <= best) return { type: 'concealedKong', tile };
  }
  for (const tile of options.addedKongs) {
    if (c[tile] < 1) continue;
    c[tile]--;
    const s = shantenOfCounts(c, need);
    c[tile]++;
    if (s <= best) return { type: 'addedKong', tile };
  }

  if (cands.length === 0) return fallbackAction(options);

  const against = level === 'standard' && best >= 1 && best < 99 ? threats(view, me, best) : [];
  const defending = against.length > 0;

  let pick = cands[0].tile;
  let pickKey = Infinity;
  for (let i = 0; i < cands.length; i++) {
    const { tile, s } = cands[i];
    if (s > best + (defending && best >= 2 ? 1 : 0)) continue;
    let u = 0;
    if (s === best && s < 99) {
      c[tile]--;
      u = ukeire(me, need, s);
      c[tile]++;
    }
    const valid = tile >= 0 && tile < PLAYABLE_KINDS;
    // 進攻:向聽數 → 進張數 → 先丟不想留的牌;亂數只用來打破完全同分
    let key = (s - best) * 10_000 - u * 10 + (valid ? keepValue(view, me, tile) : 0) + ((noise * (i + 1)) % 1) * 0.01;
    if (defending && valid) key += (danger(view, me, tile, against) + (s - best) * 4) * 100_000;
    if (key < pickKey) {
      pickKey = key;
      pick = tile;
    }
  }
  return { type: 'discard', tile: pick };
}

function legalAction(a: TurnAction, o: TurnOptions): boolean {
  switch (a.type) {
    case 'win':
      return o.canWin === true;
    case 'discard':
      return o.discards.includes(a.tile);
    case 'concealedKong':
      return o.concealedKongs.includes(a.tile);
    case 'addedKong':
      return o.addedKongs.includes(a.tile);
    default:
      return false;
  }
}

export function chooseAction(view: TableState, options: TurnOptions, level: AiLevel, rng: () => number): TurnAction {
  try {
    const a = decideAction(view, options, level, rng);
    if (legalAction(a, options)) return a;
  } catch {
    // 落到保底動作
  }
  return fallbackAction(options);
}

// ---------------------------------------------------------------------------
// 回應別家棄牌
// ---------------------------------------------------------------------------

function decideClaim(view: TableState, options: ClaimOptions, level: AiLevel, rng: () => number): ClaimChoice {
  if (options.canWin) return { type: 'win' };
  const noise = rng();
  const me = analyse(view);
  if (!me) return { type: 'pass' };
  const c = me.counts;
  const need = me.need;
  const t = options.tile;
  if (!(t >= 0 && t < PLAYABLE_KINDS) || need <= 0) return { type: 'pass' };
  const cur = shantenOfCounts(c, need);

  if (options.canKong && c[t] >= 3) {
    c[t] -= 3;
    const s = shantenOfCounts(c, need - 1);
    c[t] += 3;
    if (s <= cur) return { type: 'kong' };
  }

  // 吃/碰之後(含接著要打掉一張)的向聽數
  let pongS = Infinity;
  if (options.canPong && c[t] >= 2) {
    c[t] -= 2;
    pongS = shantenOfCounts(c, need - 1);
    c[t] += 2;
  }
  let chiS = Infinity;
  let chiTiles: [Tile, Tile] | null = null;
  for (let i = 0; i < options.chi.length; i++) {
    const [a, b] = options.chi[i];
    if (!(a >= 0 && b >= 0 && a < 27 && b < 27) || c[a] < 1 || c[b] < 1 || (a === b && c[a] < 2)) continue;
    c[a]--;
    c[b]--;
    const s = shantenOfCounts(c, need - 1) + ((noise * (i + 1)) % 1) * 0.001;
    c[a]++;
    c[b]++;
    if (s < chiS) {
      chiS = s;
      chiTiles = [a, b];
    }
  }
  chiS = Math.floor(chiS);

  let usePong = pongS < cur;
  let useChi = chiTiles !== null && chiS < cur;

  if (level === 'standard') {
    const melds = view.melds[me.seat] ?? [];
    const closed = melds.every((m) => m.type === 'concealedKong');
    const early = (view.discards[me.seat]?.length ?? 0) < EARLY_TURNS;
    // 太早破門清:副露後離聽牌還很遠就不要,除非是碰有台的字牌
    if (closed && early) {
      if (usePong && pongS > EARLY_MAX_SHANTEN && !isValueHonor(view, me.seat, t)) usePong = false;
      if (useChi && chiS > EARLY_MAX_SHANTEN) useChi = false;
    }
    // 有人危險而自己還很遠:不再副露,留著手牌好防守
    if (threats(view, me, cur).length > 0) {
      if (usePong && pongS >= 2) usePong = false;
      if (useChi && chiS >= 2) useChi = false;
    }
  }

  if (usePong && (!useChi || pongS <= chiS)) return { type: 'pong' };
  if (useChi && chiTiles) return { type: 'chi', tiles: chiTiles };
  return { type: 'pass' };
}

function legalClaim(ch: ClaimChoice, o: ClaimOptions): boolean {
  switch (ch.type) {
    case 'pass':
      return true;
    case 'win':
      return o.canWin === true;
    case 'pong':
      return o.canPong === true;
    case 'kong':
      return o.canKong === true;
    case 'chi':
      return o.chi.some((x) => x[0] === ch.tiles[0] && x[1] === ch.tiles[1]);
    default:
      return false;
  }
}

export function chooseClaim(view: TableState, options: ClaimOptions, level: AiLevel, rng: () => number): ClaimChoice {
  try {
    const ch = decideClaim(view, options, level, rng);
    if (legalClaim(ch, options)) return ch;
  } catch {
    // 落到保底動作
  }
  return options?.canWin ? { type: 'win' } : { type: 'pass' };
}
