import type { ScoreItem, ScoreResult, Tile, WinContext } from './types';
import { decompose, waitingTiles } from './hand';
import type { Decomposition } from './hand';
import { EAST, FLOWER_START, GREEN, RED, WHITE, isHonor, rankOf, seatWind, suitOf, windTile } from './tiles';

/** 算台。規則的明文依據是 docs/tai-table.md,這裡的每一項都要與它一致。 */

/** 莊家台的明細名稱(結算時只在莊家與對方之間計算)。 */
export const DEALER_ITEM = '莊家';
export const streakItemName = (n: number): string => `連${n}拉${n}`;
export const isDealerItem = (name: string): boolean => name === DEALER_ITEM || /^連\d+拉\d+$/.test(name);

interface SetInfo {
  /** 刻子(含槓)或順子。 */
  triplet: boolean;
  /** 刻子的牌種 / 順子最小的那張。 */
  tile: Tile;
  /** 暗刻判定用;順子不看。 */
  concealed: boolean;
  /** 來自暗牌(不是副露)。 */
  inHand: boolean;
}

function evaluate(ctx: WinContext, dec: Decomposition | null, waitCount: number): ScoreItem[] {
  const win = ctx.winTile;
  const discardWin = !ctx.selfDraw;

  const sets: SetInfo[] = [];
  for (const m of ctx.melds) {
    if (m.type === 'chi') sets.push({ triplet: false, tile: Math.min(...m.tiles), concealed: false, inHand: false });
    else sets.push({ triplet: true, tile: m.tiles[0], concealed: m.type === 'concealedKong', inHand: false });
  }
  const pair: Tile = dec ? dec.pair : -1;
  if (dec) {
    for (const s of dec.sets) {
      const triplet = s[0] === s[1];
      sets.push({ triplet, tile: s[0], concealed: triplet, inHand: true });
    }
  }
  const handSeqs = sets.filter((s) => s.inHand && !s.triplet);
  // 放槍胡:胡的那張只能歸屬刻子時,該刻子是明刻。
  if (discardWin && pair !== win && !handSeqs.some((s) => win >= s.tile && win <= s.tile + 2)) {
    const tri = sets.find((s) => s.inHand && s.triplet && s.tile === win);
    if (tri) tri.concealed = false;
  }

  const triplets = sets.filter((s) => s.triplet);
  const hasTriplet = (t: Tile): boolean => triplets.some((s) => s.tile === t);
  const concealedCount = triplets.filter((s) => s.concealed).length;
  const allTriplets = sets.length > 0 && triplets.length === sets.length;
  const allSequences = sets.length > 0 && triplets.length === 0;

  const menqing = ctx.melds.every((m) => m.type === 'concealedKong');
  const special = ctx.heavenly || ctx.earthly;
  const allClaimed =
    discardWin && ctx.hand.length === 1 && ctx.melds.length > 0 && ctx.melds.every((m) => m.type !== 'concealedKong');
  const single = waitCount === 1;

  // 花色
  const tiles: Tile[] = [...ctx.hand, win];
  for (const m of ctx.melds) tiles.push(...m.tiles);
  const suits = new Set<number>();
  let honors = 0;
  for (const t of tiles) {
    if (isHonor(t)) honors++;
    else suits.add(suitOf(t));
  }
  const allHonors = suits.size === 0 && honors > 0;

  const dragons = [RED, GREEN, WHITE];
  const dragonTriplets = dragons.filter(hasTriplet).length;
  const bigDragons = dragonTriplets === 3;
  const smallDragons = dragonTriplets === 2 && dragons.includes(pair);
  const winds = [EAST, EAST + 1, EAST + 2, EAST + 3];
  const windTriplets = winds.filter(hasTriplet).length;
  const bigWinds = windTriplets === 4;
  const smallWinds = windTriplets === 3 && winds.includes(pair);

  const items: ScoreItem[] = [];
  const add = (name: string, tai: number): void => {
    items.push({ name, tai });
  };

  if (ctx.heavenly) add('天胡', 16);
  else if (ctx.earthly) add('地胡', 16);

  if (ctx.seat === ctx.dealer || ctx.selfDraw || ctx.from === ctx.dealer) {
    add(DEALER_ITEM, 1);
    if (ctx.dealerStreak > 0) add(streakItemName(ctx.dealerStreak), 2 * ctx.dealerStreak);
  }

  if (!special) {
    if (menqing && ctx.selfDraw) add('門清一摸三', 3);
    else if (menqing) add('門清', 1);
    else if (ctx.selfDraw) add('自摸', 1);
  }
  if (ctx.robKong && discardWin) add('搶槓', 1);
  if (ctx.afterKong && ctx.selfDraw && !special) add('槓上開花', 1);
  if (ctx.lastTile) add(ctx.selfDraw ? '海底撈月' : '河底撈魚', 1);

  if (allClaimed) add('全求人', 2);
  if (single && !allClaimed && !special) add('獨聽', 1);

  if (allSequences && discardWin && honors === 0 && ctx.flowers.length === 0 && !single) {
    const twoSided = handSeqs.some(
      (s) => (win === s.tile && rankOf(win) !== 7) || (win === s.tile + 2 && rankOf(win) !== 3),
    );
    if (twoSided) add('平胡', 2);
  }

  if (!bigWinds && !smallWinds) {
    if (hasTriplet(windTile(ctx.roundWind))) add('圈風刻', 1);
    if (hasTriplet(windTile(seatWind(ctx.seat, ctx.dealer)))) add('門風刻', 1);
  }
  if (!bigDragons && !smallDragons) {
    if (hasTriplet(RED)) add('紅中', 1);
    if (hasTriplet(GREEN)) add('青發', 1);
    if (hasTriplet(WHITE)) add('白板', 1);
  }

  // 花牌:春夏秋冬 = 34..37,梅蘭竹菊 = 38..41
  const w = seatWind(ctx.seat, ctx.dealer);
  let properFlowers = 0;
  let flowerKongs = 0;
  for (const start of [FLOWER_START, FLOWER_START + 4]) {
    const own = [0, 1, 2, 3].filter((i) => ctx.flowers.includes(start + i));
    if (own.length === 4) flowerKongs++;
    else if (own.includes(w)) properFlowers++;
  }
  if (properFlowers > 0) add('正花', properFlowers);
  if (flowerKongs > 0) add('花槓', 2 * flowerKongs);

  if (concealedCount >= 5) add('五暗刻', 8);
  else if (concealedCount === 4) add('四暗刻', 5);
  else if (concealedCount === 3) add('三暗刻', 2);

  if (allTriplets && !allHonors) add('碰碰胡', 4);
  if (bigDragons) add('大三元', 8);
  else if (smallDragons) add('小三元', 4);

  if (allHonors) add('字一色', 16);
  else if (suits.size === 1) add(honors > 0 ? '混一色' : '清一色', honors > 0 ? 4 : 8);

  if (bigWinds) add('大四喜', 16);
  else if (smallWinds) add('小四喜', 8);

  return items;
}

const sum = (items: ScoreItem[]): number => items.reduce((n, i) => n + i.tai, 0);

/** 依 docs/tai-table.md 算台。ctx 必須是合法胡牌。每種拆法都算,取最高。 */
export function scoreHand(ctx: WinContext): ScoreResult {
  const decs = decompose([...ctx.hand, ctx.winTile]);
  const waitCount = waitingTiles(ctx.hand).length;
  let best: ScoreItem[] | null = null;
  let bestTai = -1;
  for (const dec of decs.length > 0 ? decs : [null]) {
    const items = evaluate(ctx, dec, waitCount);
    const tai = sum(items);
    if (tai > bestTai) {
      best = items;
      bestTai = tai;
    }
  }
  return { items: best ?? [], tai: Math.max(bestTai, 0) };
}

/**
 * 把台數換成四家輸贏(總和為 0)。
 * 放槍:放槍者付 base + tai × perTai;自摸:三家各付。
 * 莊家相關的台(莊家、連莊拉莊)只在莊家與對方之間計算,細節見 docs/tai-table.md 第 5 節。
 */
export function settle(ctx: WinContext, score: ScoreResult, base: number, perTai: number): number[] {
  const deltas = [0, 0, 0, 0];
  const dealerTai = sum(score.items.filter((i) => isDealerItem(i.name)));
  const common = score.tai - dealerTai;
  const payers: number[] =
    ctx.selfDraw || ctx.from === null ? [0, 1, 2, 3].filter((s) => s !== ctx.seat) : [ctx.from];
  for (const p of payers) {
    if (p === ctx.seat) continue;
    const tai = common + (ctx.seat === ctx.dealer || p === ctx.dealer ? dealerTai : 0);
    const amount = base + tai * perTai;
    deltas[p] -= amount;
    deltas[ctx.seat] += amount;
  }
  return deltas;
}
