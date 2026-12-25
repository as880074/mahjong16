import { describe, expect, it } from 'vitest';
import { isDealerItem, scoreHand, settle } from './score';
import { isWinningHand } from './hand';
import type { Meld, Seat, Tile, WinContext } from './types';

// 牌的簡寫:m 萬 p 筒 s 索 z 字(1東 2南 3西 4北 5中 6發 7白),例 "123m456p11z"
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

const chi = (s: string): Meld => {
  const tiles = parse(s);
  return { type: 'chi', tiles, from: 0, claimed: tiles[0] };
};
const pong = (s: string): Meld => {
  const t = parse(s)[0];
  return { type: 'pong', tiles: [t, t, t], from: 3, claimed: t };
};
const kong = (s: string): Meld => {
  const t = parse(s)[0];
  return { type: 'kong', tiles: [t, t, t, t], from: 3, claimed: t };
};
const akong = (s: string): Meld => ({ ...kong(s), type: 'addedKong' });
const ckong = (s: string): Meld => {
  const t = parse(s)[0];
  return { type: 'concealedKong', tiles: [t, t, t, t], from: null, claimed: null };
};

// 花牌
const 春 = 34, 夏 = 35, 秋 = 36, 冬 = 37, 梅 = 38, 蘭 = 39, 竹 = 40, 菊 = 41;

interface Spec extends Partial<Omit<WinContext, 'hand' | 'winTile'>> {
  hand: string;
  win: string;
}

/** 預設:南家(座位 1)、莊家座位 0、東風圈、無連莊、座位 2 放槍。 */
function ctx(spec: Spec): WinContext {
  const { hand, win, ...rest } = spec;
  const selfDraw = rest.selfDraw ?? false;
  const c: WinContext = {
    hand: parse(hand),
    winTile: parse(win)[0],
    melds: [],
    flowers: [],
    selfDraw,
    seat: 1,
    dealer: 0,
    roundWind: 0,
    dealerStreak: 0,
    afterKong: false,
    afterFlower: false,
    lastTile: false,
    robKong: false,
    heavenly: false,
    earthly: false,
    ...rest,
    from: selfDraw ? null : (rest.from ?? 2),
  };
  // 牌例本身必須合法:張數對、能胡
  expect(c.hand.length).toBe(16 - 3 * c.melds.length);
  expect(isWinningHand([...c.hand, c.winTile])).toBe(true);
  return c;
}

type Expected = [string, number][];
type Case = [title: string, spec: Spec, expected: Expected];

function check(spec: Spec, expected: Expected): void {
  const r = scoreHand(ctx(spec));
  expect(r.items.map((i) => [i.name, i.tai])).toEqual(expected);
  expect(r.tai).toBe(expected.reduce((n, [, t]) => n + t, 0));
}

const run = (cases: Case[]): void => {
  it.each(cases)('%s', (_title, spec, expected) => check(spec, expected));
};

/** 0 台的基準牌:吃一組、兩面聽、有一組暗刻、三門花色。 */
const BASE: Spec = { melds: [chi('123m')], hand: '34m222456p67899s', win: '5m' };
/** 門清版的基準牌。 */
const CLOSED: Spec = { hand: '123m34m222456p67899s', win: '5m' };
/** 全順、無字,可成平胡的牌。 */
const PINGHU: Spec = { melds: [chi('123m')], hand: '456m789p234s67s55p', win: '8s' };

describe('基準', () => {
  run([
    ['0 台(閒家胡閒家)', BASE, []],
    ['0 台:胡另一面', { ...BASE, win: '2m' }, []],
  ]);
});

describe('莊家、連莊', () => {
  run([
    ['莊家胡牌', { ...BASE, seat: 0 }, [['莊家', 1]]],
    ['閒家胡莊家放槍', { ...BASE, from: 0 }, [['莊家', 1]]],
    ['閒家胡閒家:不列莊家台', { ...BASE, from: 3, dealerStreak: 2 }, []],
    ['連2拉2(莊家胡)', { ...BASE, seat: 0, dealerStreak: 2 }, [['莊家', 1], ['連2拉2', 4]]],
    ['連1拉1(莊家放槍)', { ...BASE, from: 0, dealerStreak: 1 }, [['莊家', 1], ['連1拉1', 2]]],
    ['連3拉3(閒家自摸,莊家是付錢者)', { ...BASE, selfDraw: true, dealerStreak: 3 }, [['莊家', 1], ['連3拉3', 6], ['自摸', 1]]],
  ]);
});

describe('門清、自摸、門清一摸三', () => {
  run([
    ['門清', CLOSED, [['門清', 1]]],
    ['門清:只有暗槓仍算門清', { melds: [ckong('9999m')], hand: '34m222456p67899s', win: '5m' }, [['門清', 1]]],
    ['有明槓不算門清', { melds: [kong('9999m')], hand: '34m222456p67899s', win: '5m' }, []],
    ['自摸(閒家)', { ...BASE, selfDraw: true }, [['莊家', 1], ['自摸', 1]]],
    ['自摸(莊家)', { ...BASE, selfDraw: true, seat: 0 }, [['莊家', 1], ['自摸', 1]]],
    ['門清一摸三', { ...CLOSED, selfDraw: true }, [['莊家', 1], ['門清一摸三', 3]]],
    ['門清一摸三:含暗槓', { melds: [ckong('9999m')], hand: '34m222456p67899s', win: '2m', selfDraw: true }, [['莊家', 1], ['門清一摸三', 3]]],
  ]);
});

describe('搶槓、槓上開花、海底撈月、河底撈魚', () => {
  run([
    ['搶槓', { ...BASE, robKong: true }, [['搶槓', 1]]],
    ['搶槓 + 門清', { ...CLOSED, robKong: true, from: 3 }, [['門清', 1], ['搶槓', 1]]],
    ['槓上開花(明槓後)', { melds: [kong('9999m')], hand: '34m222456p67899s', win: '5m', selfDraw: true, afterKong: true }, [['莊家', 1], ['自摸', 1], ['槓上開花', 1]]],
    ['槓上開花(暗槓後,門清)', { melds: [ckong('9999m')], hand: '34m222456p67899s', win: '5m', selfDraw: true, afterKong: true }, [['莊家', 1], ['門清一摸三', 3], ['槓上開花', 1]]],
    ['槓上開花(加槓後)', { melds: [akong('9999m')], hand: '34m222456p67899s', win: '2m', selfDraw: true, afterKong: true }, [['莊家', 1], ['自摸', 1], ['槓上開花', 1]]],
    ['補花後自摸不算槓上開花', { ...BASE, selfDraw: true, afterFlower: true, flowers: [春] }, [['莊家', 1], ['自摸', 1]]],
    ['海底撈月', { ...BASE, selfDraw: true, lastTile: true }, [['莊家', 1], ['自摸', 1], ['海底撈月', 1]]],
    ['海底撈月(門清)', { ...CLOSED, selfDraw: true, lastTile: true }, [['莊家', 1], ['門清一摸三', 3], ['海底撈月', 1]]],
    ['河底撈魚', { ...BASE, lastTile: true }, [['河底撈魚', 1]]],
    ['河底撈魚(門清)', { ...CLOSED, lastTile: true }, [['門清', 1], ['河底撈魚', 1]]],
  ]);
});

const FIVE_MELDS = [chi('123m'), chi('456p'), pong('777s'), pong('999m'), chi('234s')];

describe('全求人、獨聽', () => {
  run([
    ['全求人', { melds: FIVE_MELDS, hand: '5s', win: '5s' }, [['全求人', 2]]],
    ['全求人(含明槓、加槓)', { melds: [chi('123m'), chi('456p'), kong('7777s'), akong('9999m'), chi('234s')], hand: '1p', win: '1p' }, [['全求人', 2]]],
    ['全副露但自摸:不是全求人', { melds: FIVE_MELDS, hand: '5s', win: '5s', selfDraw: true }, [['莊家', 1], ['自摸', 1], ['獨聽', 1]]],
    ['有暗槓:不是全求人', { melds: [chi('123m'), chi('456p'), pong('777s'), ckong('9999m'), chi('234s')], hand: '5s', win: '5s' }, [['獨聽', 1]]],
    ['獨聽:邊張', { ...BASE, hand: '12m222456p67899s', win: '3m' }, [['獨聽', 1]]],
    ['獨聽:邊張 89 聽 7', { ...BASE, hand: '89m222456p67899s', win: '7m' }, [['獨聽', 1]]],
    ['獨聽:嵌張', { ...BASE, hand: '46m222456p67899s', win: '5m' }, [['獨聽', 1]]],
    ['獨聽:單吊', { ...BASE, hand: '345m222456p111s9s', win: '9s' }, [['獨聽', 1]]],
    ['雙碰聽兩種:不是獨聽', { ...BASE, hand: '345m22p456p678s77s', win: '2p' }, []],
    ['單吊但聽兩種(6789 聽 6、9):不是獨聽', { ...BASE, hand: '345m222456p6789s', win: '9s' }, []],
  ]);
});

describe('平胡', () => {
  run([
    ['平胡', PINGHU, [['平胡', 2]]],
    ['平胡:胡另一面', { ...PINGHU, win: '5s' }, [['平胡', 2]]],
    ['平胡 + 門清', { hand: '123m456m789p234s67s55p', win: '5s' }, [['門清', 1], ['平胡', 2]]],
    ['平胡:5567 胡 5(55 作眼、67 兩面)', { melds: [chi('123m')], hand: '456m789p234s5567p', win: '5p' }, [['平胡', 2]]],
    ['平胡:搶槓可', { ...PINGHU, robKong: true }, [['搶槓', 1], ['平胡', 2]]],
    ['自摸不算平胡', { ...PINGHU, selfDraw: true }, [['莊家', 1], ['自摸', 1]]],
    ['有花不算平胡', { ...PINGHU, flowers: [春] }, []],
    ['字牌作眼不算平胡', { ...PINGHU, hand: '456m789p234s67s55z' }, []],
    ['邊張不算平胡(算獨聽)', { ...PINGHU, hand: '456m789p234s12s55p', win: '3s' }, [['獨聽', 1]]],
    ['嵌張不算平胡(算獨聽)', { ...PINGHU, hand: '456m789p234s68s55p', win: '7s' }, [['獨聽', 1]]],
    ['單吊不算平胡(算獨聽)', { ...PINGHU, hand: '456m789p234s789s5p', win: '5p' }, [['獨聽', 1]]],
    ['有刻子不算平胡', BASE, []],
  ]);
});

describe('風牌刻、三元牌刻', () => {
  const H = '34m222456p67899s';
  run([
    ['圈風刻(東風圈碰東)', { melds: [pong('111z')], hand: H, win: '5m' }, [['圈風刻', 1]]],
    ['圈風刻(南風圈,西家暗刻南)', { melds: [chi('123m')], hand: '34m222z456p67899s', win: '5m', roundWind: 1, seat: 2 }, [['圈風刻', 1]]],
    ['門風刻(南家碰南)', { melds: [pong('222z')], hand: H, win: '5m' }, [['門風刻', 1]]],
    ['門風刻(北家槓北)', { melds: [kong('4444z')], hand: H, win: '5m', seat: 3 }, [['門風刻', 1]]],
    ['圈風 + 門風同一組(莊家東)', { melds: [pong('111z')], hand: H, win: '5m', seat: 0 }, [['莊家', 1], ['圈風刻', 1], ['門風刻', 1]]],
    ['圈風 + 門風同一組(南風圈南家)', { melds: [pong('222z')], hand: H, win: '5m', roundWind: 1 }, [['圈風刻', 1], ['門風刻', 1]]],
    ['客風刻不算台', { melds: [pong('333z')], hand: H, win: '5m' }, []],
    ['紅中(碰)', { melds: [pong('555z')], hand: H, win: '5m' }, [['紅中', 1]]],
    ['紅中(暗刻)', { melds: [chi('123m')], hand: '34m555z456p67899s', win: '5m' }, [['紅中', 1]]],
    ['青發(碰)', { melds: [pong('666z')], hand: H, win: '5m' }, [['青發', 1]]],
    ['青發(暗槓,門清)', { melds: [ckong('6666z')], hand: H, win: '5m' }, [['門清', 1], ['青發', 1]]],
    ['白板(碰)', { melds: [pong('777z')], hand: H, win: '5m' }, [['白板', 1]]],
    ['白板(放槍成刻)', { melds: [chi('123m')], hand: '345m77z456p67899s', win: '7z' }, [['白板', 1]]],
    ['中發兩組', { melds: [pong('555z'), pong('666z')], hand: '34m456p67899s', win: '5m' }, [['紅中', 1], ['青發', 1]]],
  ]);
});

describe('花牌', () => {
  run([
    ['正花 1(南家夏)', { ...BASE, flowers: [夏] }, [['正花', 1]]],
    ['正花 2(南家夏、蘭)', { ...BASE, flowers: [夏, 蘭, 春] }, [['正花', 2]]],
    ['正花 2(莊家春、梅)', { ...BASE, seat: 0, flowers: [春, 梅] }, [['莊家', 1], ['正花', 2]]],
    ['正花(北家冬、菊)', { ...BASE, seat: 3, flowers: [冬, 菊, 竹] }, [['正花', 2]]],
    ['非正花不算台', { ...BASE, flowers: [春, 秋, 冬, 梅, 竹, 菊] }, []],
    ['花槓(春夏秋冬,不另計正花夏)', { ...BASE, flowers: [春, 夏, 秋, 冬] }, [['花槓', 2]]],
    ['花槓 + 另一組正花', { ...BASE, flowers: [春, 夏, 秋, 冬, 蘭] }, [['正花', 1], ['花槓', 2]]],
    ['花槓(梅蘭竹菊)+ 正花夏', { ...BASE, flowers: [梅, 蘭, 竹, 菊, 夏, 春] }, [['正花', 1], ['花槓', 2]]],
    ['兩組花槓', { ...BASE, flowers: [春, 夏, 秋, 冬, 梅, 蘭, 竹, 菊] }, [['花槓', 4]]],
  ]);
});

describe('暗刻、碰碰胡', () => {
  const M = [chi('123m')];
  run([
    ['三暗刻', { melds: M, hand: '111p333s777s45m99m', win: '6m' }, [['三暗刻', 2]]],
    ['三暗刻:放槍成的第四組刻子是明刻', { melds: M, hand: '111p333s777s55m99m', win: '5m' }, [['三暗刻', 2]]],
    ['三暗刻:胡的牌可歸順子,刻子仍是暗刻', { melds: [chi('123p')], hand: '111m23m555s777s99p', win: '1m' }, [['三暗刻', 2]]],
    ['三暗刻:含暗槓', { melds: [ckong('1111p'), chi('123m')], hand: '333s777s45m99m', win: '3m' }, [['三暗刻', 2]]],
    ['兩暗刻 + 放槍成刻:不算三暗刻', { melds: M, hand: '111p333s456s55m99m', win: '9m' }, []],
    ['四暗刻(單吊)', { melds: M, hand: '111p333s777s555m9m', win: '9m' }, [['獨聽', 1], ['四暗刻', 5]]],
    ['四暗刻(雙碰自摸)', { melds: M, hand: '111p333s777s55m99m', win: '5m', selfDraw: true }, [['莊家', 1], ['自摸', 1], ['四暗刻', 5]]],
    ['五暗刻(單吊放槍)', { hand: '111m333p555s777s999m2z', win: '2z' }, [['門清', 1], ['獨聽', 1], ['五暗刻', 8], ['碰碰胡', 4]]],
    ['五暗刻(雙碰自摸)', { hand: '111m333p555s777s99m88p', win: '8p', selfDraw: true }, [['莊家', 1], ['門清一摸三', 3], ['五暗刻', 8], ['碰碰胡', 4]]],
    ['雙碰放槍:四暗刻而非五暗刻', { hand: '111m333p555s777s99m88p', win: '8p' }, [['門清', 1], ['四暗刻', 5], ['碰碰胡', 4]]],
    ['碰碰胡', { melds: [pong('111m'), pong('555p')], hand: '222s999s77p88m', win: '7p' }, [['碰碰胡', 4]]],
    ['碰碰胡 + 全求人', { melds: [pong('111m'), pong('555p'), pong('222s'), kong('9999s'), pong('333m')], hand: '7p', win: '7p' }, [['全求人', 2], ['碰碰胡', 4]]],
    ['碰碰胡 + 三暗刻', { melds: [pong('111m'), pong('555p')], hand: '222s999s777p8m', win: '8m' }, [['獨聽', 1], ['三暗刻', 2], ['碰碰胡', 4]]],
  ]);
});

describe('三元、四喜', () => {
  run([
    ['小三元', { melds: [pong('555z'), chi('123m')], hand: '666z77z456p78s', win: '9s' }, [['小三元', 4]]],
    ['小三元(單吊眼)', { melds: [pong('555z'), pong('666z'), chi('123m')], hand: '7z456p789s', win: '7z' }, [['獨聽', 1], ['小三元', 4]]],
    ['兩組三元刻但眼不是三元:不是小三元', { melds: [pong('555z'), pong('666z'), chi('123m')], hand: '9p456p789s', win: '9p' }, [['獨聽', 1], ['紅中', 1], ['青發', 1]]],
    ['大三元', { melds: [pong('555z'), pong('666z')], hand: '777z456p78s99m', win: '9s' }, [['大三元', 8]]],
    ['大三元 + 全求人', { melds: [pong('555z'), pong('666z'), kong('7777z'), chi('123m'), chi('456s')], hand: '5p', win: '5p' }, [['全求人', 2], ['大三元', 8]]],
    ['小四喜(不計圈風、門風)', { melds: [pong('111z'), pong('222z')], hand: '333z44z456p78s', win: '9s' }, [['小四喜', 8]]],
    ['小四喜 + 混一色', { melds: [pong('111z'), pong('222z'), pong('333z')], hand: '44z123m45m', win: '6m' }, [['混一色', 4], ['小四喜', 8]]],
    ['大四喜 + 混一色', { melds: [pong('111z'), pong('222z'), pong('333z')], hand: '444z123m5m', win: '5m' }, [['獨聽', 1], ['混一色', 4], ['大四喜', 16]]],
    ['大四喜(兩門數牌不成混一色)', { melds: [pong('111z'), pong('222z'), pong('333z'), kong('4444z')], hand: '456p5m', win: '5m' }, [['獨聽', 1], ['大四喜', 16]]],
  ]);
});

describe('混一色、清一色、字一色', () => {
  run([
    ['混一色', { melds: [chi('123m')], hand: '456m789m333z34m55z', win: '2m' }, [['混一色', 4]]],
    ['混一色(字牌只有眼)', { melds: [pong('999m')], hand: '123m456m78m234m66z', win: '6m' }, [['混一色', 4]]],
    ['兩門加字牌:不是混一色', { melds: [chi('123m')], hand: '456m789p333z34m55z', win: '2m' }, []],
    ['清一色', { melds: [chi('123p'), pong('999p')], hand: '456p78p222p55p', win: '6p' }, [['清一色', 8]]],
    ['清一色(三面聽)', { melds: [pong('111s'), chi('456s'), chi('789s')], hand: '2345677s', win: '7s' }, [['清一色', 8]]],
    ['字一色 + 大三元', { melds: [pong('111z'), pong('333z')], hand: '555z666z44z77z', win: '7z' }, [['圈風刻', 1], ['大三元', 8], ['字一色', 16]]],
    ['字一色 + 小四喜(不計碰碰胡、風刻)', { melds: [pong('111z'), pong('222z'), pong('555z')], hand: '333z44z66z', win: '6z' }, [['紅中', 1], ['青發', 1], ['字一色', 16], ['小四喜', 8]]],
  ]);
});

describe('天胡、地胡', () => {
  const H = '123m456m789p234s67s55p';
  run([
    ['天胡(不計門清一摸三)', { hand: H, win: '8s', seat: 0, selfDraw: true, heavenly: true }, [['天胡', 16], ['莊家', 1]]],
    ['天胡(不計獨聽)+ 連莊', { hand: '123m456m789p234s68s55p', win: '7s', seat: 0, selfDraw: true, heavenly: true, dealerStreak: 1 }, [['天胡', 16], ['莊家', 1], ['連1拉1', 2]]],
    ['地胡', { hand: H, win: '5s', selfDraw: true, earthly: true }, [['地胡', 16], ['莊家', 1]]],
    ['地胡 + 正花(西家秋)', { hand: '123m456m789p234s68s55p', win: '7s', seat: 2, selfDraw: true, earthly: true, flowers: [秋] }, [['地胡', 16], ['莊家', 1], ['正花', 1]]],
  ]);
});

describe('複合台型', () => {
  run([
    ['清一色 + 平胡', { melds: [chi('123s'), chi('456s'), chi('789s')], hand: '2345677s', win: '4s' }, [['平胡', 2], ['清一色', 8]]],
    ['全求人 + 字一色 + 大四喜', { melds: [pong('111z'), pong('222z'), pong('333z'), pong('444z'), pong('666z')], hand: '5z', win: '5z' }, [['全求人', 2], ['青發', 1], ['字一色', 16], ['大四喜', 16]]],
    [
      '莊家連三 + 門清一摸三 + 槓上開花 + 正花',
      { seat: 0, dealerStreak: 3, melds: [ckong('9999m')], hand: '34m222456p67899s', win: '5m', selfDraw: true, afterKong: true, flowers: [春, 蘭] },
      [['莊家', 1], ['連3拉3', 6], ['門清一摸三', 3], ['槓上開花', 1], ['正花', 1]],
    ],
    [
      '取最高拆法:111222333 當三組刻子(自摸)',
      { melds: [pong('999m')], hand: '111m333m555z77z22m', win: '2m', selfDraw: true },
      [['莊家', 1], ['自摸', 1], ['紅中', 1], ['四暗刻', 5], ['碰碰胡', 4], ['混一色', 4]],
    ],
    [
      '取最高拆法:門清自摸三暗刻優於三組順子',
      { hand: '111222333m456p78s55p', win: '9s', selfDraw: true },
      [['莊家', 1], ['門清一摸三', 3], ['三暗刻', 2]],
    ],
    [
      '拆法同分(三暗刻 2 = 平胡 2)時取第一種拆法(刻子)',
      { melds: [chi('789p')], hand: '111222333m78s55p', win: '9s' },
      [['三暗刻', 2]],
    ],
    ['門清 + 小三元 + 混一色', { hand: '555z666z77z123m456m78m', win: '9m' }, [['門清', 1], ['小三元', 4], ['混一色', 4]]],
    ['莊家放槍 + 門清 + 河底撈魚 + 平胡', { hand: '123m456m789p234s67s55p', win: '5s', from: 0, lastTile: true }, [['莊家', 1], ['門清', 1], ['河底撈魚', 1], ['平胡', 2]]],
    [
      '莊家自摸 + 槓上開花 + 海底撈月 + 圈風 + 門風',
      { seat: 0, melds: [kong('1111z')], hand: '34m222456p67899s', win: '5m', selfDraw: true, afterKong: true, lastTile: true },
      [['莊家', 1], ['自摸', 1], ['槓上開花', 1], ['海底撈月', 1], ['圈風刻', 1], ['門風刻', 1]],
    ],
    [
      '兩組花槓 + 碰碰胡 + 清一色',
      { melds: [pong('111p'), pong('999p')], hand: '222p555p77p88p', win: '8p', from: 3, flowers: [春, 夏, 秋, 冬, 梅, 蘭, 竹, 菊] },
      [['花槓', 4], ['碰碰胡', 4], ['清一色', 8]],
    ],
    ['門清一摸三 + 四暗刻 + 大三元', { hand: '555z666z777z111m99p23m', win: '4m', selfDraw: true }, [['莊家', 1], ['門清一摸三', 3], ['四暗刻', 5], ['大三元', 8]]],
    [
      '字一色 + 大三元 + 五暗刻(自摸、門清、莊家連一)',
      { seat: 0, dealerStreak: 1, hand: '111z222z555z666z77z33z', win: '7z', selfDraw: true },
      [['莊家', 1], ['連1拉1', 2], ['門清一摸三', 3], ['圈風刻', 1], ['門風刻', 1], ['五暗刻', 8], ['大三元', 8], ['字一色', 16]],
    ],
    [
      '搶槓 + 門清 + 獨聽 + 門風刻 + 正花',
      { hand: '222z123m456m789p46s55p', win: '5s', robKong: true, from: 3, flowers: [夏, 蘭] },
      [['門清', 1], ['搶槓', 1], ['獨聽', 1], ['門風刻', 1], ['正花', 2]],
    ],
    [
      '碰碰胡 + 混一色 + 圈風 + 白板 + 三暗刻(莊家放槍,連二)',
      { melds: [pong('111z'), pong('777z')], hand: '222m555m888m4z', win: '4z', from: 0, dealerStreak: 2 },
      [['莊家', 1], ['連2拉2', 4], ['獨聽', 1], ['圈風刻', 1], ['白板', 1], ['三暗刻', 2], ['碰碰胡', 4], ['混一色', 4]],
    ],
  ]);
});

describe('結算 settle', () => {
  const BASE_PTS = 100;
  const PER = 20;
  const go = (spec: Spec): { deltas: number[]; tai: number } => {
    const c = ctx(spec);
    const score = scoreHand(c);
    const deltas = settle(c, score, BASE_PTS, PER);
    expect(deltas).toHaveLength(4);
    expect(deltas.reduce((a, b) => a + b, 0)).toBe(0);
    return { deltas, tai: score.tai };
  };

  it('isDealerItem 只認莊家台', () => {
    expect(isDealerItem('莊家')).toBe(true);
    expect(isDealerItem('連1拉1')).toBe(true);
    expect(isDealerItem('連12拉12')).toBe(true);
    expect(isDealerItem('門清')).toBe(false);
    expect(isDealerItem('自摸')).toBe(false);
  });

  it('莊家自摸:三家都付含莊家台', () => {
    // 一般台:門清一摸三 3;莊家台:1 + 2
    const r = go({ ...CLOSED, seat: 0, selfDraw: true, dealerStreak: 1 });
    expect(r.tai).toBe(6);
    expect(r.deltas).toEqual([660, -220, -220, -220]);
  });

  it('閒家自摸:只有莊家多付莊家台,tai 顯示最大值', () => {
    const r = go({ ...CLOSED, seat: 1, selfDraw: true, dealerStreak: 1 });
    expect(r.tai).toBe(6);
    expect(r.deltas).toEqual([-220, 540, -160, -160]);
  });

  it('閒家自摸(莊家不在座位 0)', () => {
    const r = go({ ...CLOSED, seat: 3, dealer: 2, selfDraw: true });
    // 一般台 3、莊家台 1
    expect(r.deltas).toEqual([-160, -160, -180, 500]);
  });

  it('閒家胡莊家放槍:加計莊家台', () => {
    // 一般台:門清 1 + 平胡 2 = 3;莊家台:1 + 2 = 3
    const r = go({ hand: '123m456m789p234s67s55p', win: '5s', from: 0, dealerStreak: 1 });
    expect(r.tai).toBe(6);
    expect(r.deltas).toEqual([-220, 220, 0, 0]);
  });

  it('閒家胡閒家放槍:不計莊家台', () => {
    const r = go({ hand: '123m456m789p234s67s55p', win: '5s', from: 2, dealerStreak: 5 });
    expect(r.tai).toBe(3);
    expect(r.deltas).toEqual([0, 160, -160, 0]);
  });

  it('莊家胡閒家放槍:加計莊家台', () => {
    const r = go({ hand: '123m456m789p234s67s55p', win: '5s', seat: 0, from: 3, dealerStreak: 2 });
    expect(r.tai).toBe(8);
    expect(r.deltas).toEqual([260, 0, 0, -260]);
  });

  it('0 台也付底', () => {
    const r = go(BASE);
    expect(r.tai).toBe(0);
    expect(r.deltas).toEqual([0, 100, -100, 0]);
  });

  it('搶槓視同放槍,只有被搶的人付', () => {
    const r = go({ ...BASE, robKong: true, from: 3 });
    expect(r.deltas).toEqual([0, 120, 0, -120]);
  });

  it('各種情境總和皆為 0', () => {
    const specs: Spec[] = [BASE, CLOSED, PINGHU];
    for (const spec of specs) {
      for (const seat of [0, 1, 2, 3] as Seat[]) {
        for (const dealer of [0, 1, 2, 3] as Seat[]) {
          for (const streak of [0, 1, 4]) {
            const sd = go({ ...spec, seat, dealer, dealerStreak: streak, selfDraw: true });
            expect(sd.deltas[seat]).toBeGreaterThan(0);
            for (const from of [0, 1, 2, 3] as Seat[]) {
              if (from === seat) continue;
              const r = go({ ...spec, seat, dealer, dealerStreak: streak, from });
              expect(r.deltas[seat]).toBe(-r.deltas[from]);
              expect(r.deltas[seat]).toBe(BASE_PTS + r.tai * PER);
            }
          }
        }
      }
    }
  });
});
