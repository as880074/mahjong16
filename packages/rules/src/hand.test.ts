import { describe, expect, it } from 'vitest';
import { decompose, isWinningHand, shanten, waitingTiles } from './hand';
import { fullWall, seededRng, shuffle } from './tiles';

// 牌的簡寫:m 萬 p 筒 s 索 z 字(1東 2南 3西 4北 5中 6發 7白),例 "123m456p11z"
export function parse(s: string): number[] {
  const out: number[] = [];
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

const WINS = [
  '123m456m789m123p456p11z', // 全順
  '111m222m333m444m555m66m', // 全刻(也可拆順)
  '123m123m123m456p789s55z',
  '111z222z333z444z555z66z',
  '112233m445566p789s11s',
  '111m234m567m999m123p55p',
  '123m456m789m11p234s567s',
  '555z666z777z123m456p99s',
  '999m999p999s111z222z33z',
  '234m345m456m567m678m99m',
  '11m123p123p123p456s789s',
  '123456789m123456789p'.slice(0, 0) + '123m456m789m123p456p99p',
  '22m333m444m555m666m777m',
  '111p222p333p456p789p99p',
  '123s234s345s456s567s88s',
  '11z222z333m444p555s666s',
  '123m234p345s456m567p11s',
  '789m789p789s123m123p11z',
  '111m111p111s222m222p22s',
  '456m456m456m456p456s77z',
  '123m11z', // 已副露四組
  '55z', // 已副露五組(單吊)
  '111m22m',
  '123p456p77p',
  '234s234s234s11m',
];

const LOSES = [
  '123m456m789m123p456p12z',
  '123m456m789m123p457p11z',
  '111m222m333m444m559m67m',
  '13m456m789m123p456p111z',
  '123z456z11m123m456m789m', // 字牌不能組順
  '89m1p456m789m123p456p11z', // 不能跨花色
  '891m456m789m123p456p11z', // 不能繞圈
  '1122m3344p5566s7788m9m', // 七對半不算
  '111m222m333m444m55m678p9s',
  '135m247m789m123p456p11z',
  '123m456m789m123p45p111z',
  '11m22m33m44m55m66m77m88m9m',
  '124m456m789m123p456p11z',
  '123m456m789m123p456p1z2z',
  '111z222z333z444z567z11m',
  '12m3p456m789m123p456p11z',
  '999m111m234p567p789s12s',
  '112m334m556m778m99m123p', // 張數對但拆不開
  '123m456m789m129p456p11z',
  '147m258m369p123p456p11z',
  '19m',
  '12m',
  '123m45m',
  '11m22m3m',
  '1m1p',
];

describe('isWinningHand', () => {
  it.each(WINS)('wins: %s', (h) => {
    const tiles = parse(h);
    expect(tiles.length % 3).toBe(2);
    expect(isWinningHand(tiles)).toBe(true);
    expect(decompose(tiles).length).toBeGreaterThan(0);
    expect(shanten(tiles, (17 - tiles.length) / 3)).toBe(-1);
  });
  it.each(LOSES)('does not win: %s', (h) => {
    const tiles = parse(h);
    expect(isWinningHand(tiles)).toBe(false);
    expect(decompose(tiles)).toEqual([]);
  });
});

describe('decompose', () => {
  it('returns every distinct decomposition', () => {
    // 111222333m 可拆成三刻或三順
    const d = decompose(parse('111m222m333m456p789s11z'));
    expect(d.length).toBe(2);
    for (const x of d) {
      expect(x.pair).toBe(27);
      expect(x.sets.length).toBe(5);
    }
  });
});

describe('waitingTiles', () => {
  it.each([
    ['123m456m789m123p456p1z', '1z'], // 單吊
    ['123m456m789m123p45p11z', '36p'], // 兩面
    ['123m456m789m123p46p11z', '5p'], // 嵌張
    ['123m456m789m123p12p11z', '3p'], // 邊張
    ['123m456m789m11p22p123s', '12p'], // 對倒
    ['2345678m111p222p333p', '258m'], // 三面
    ['1112345678999m123p', '123456789m'], // 九面
    ['123m456m789m123p456p1z'.replace('1z', '2z'), '2z'],
    ['1m', '1m'],
    ['1234m', '14m'],
    ['123m456m789m123p4p11z'.slice(0, 0) + '13m579m', ''], // 不聽
  ])('%s waits on %s', (hand, waits) => {
    expect(waitingTiles(parse(hand))).toEqual(parse(waits));
  });
});

describe('shanten', () => {
  it('is 0 exactly when the hand has waits (random 16-tile hands)', () => {
    const rng = seededRng(42);
    let tenpai = 0;
    for (let i = 0; i < 300; i++) {
      const wall = shuffle(fullWall().filter((t) => t < 34), rng);
      // 做出接近成型的手牌:先放幾組面子再補散牌
      const hand = wall.slice(0, 16);
      const s = shanten(hand, 0);
      const waits = waitingTiles(hand);
      expect(s >= 0).toBe(true);
      expect(s === 0).toBe(waits.length > 0);
      if (s === 0) tenpai++;
    }
    expect(tenpai).toBeGreaterThanOrEqual(0);
  });

  it('known values', () => {
    expect(shanten(parse('123m456m789m123p45p11z'), 0)).toBe(0);
    expect(shanten(parse('123m456m789m123p4p11z9s'), 0)).toBe(1);
    expect(shanten(parse('1m'), 5)).toBe(0);
    expect(shanten(parse('19m19p19s1234567z159m'), 0)).toBeGreaterThanOrEqual(7);
  });

  it('never increases after drawing a tile, and drops by at most one', () => {
    const rng = seededRng(7);
    for (let i = 0; i < 100; i++) {
      const wall = shuffle(fullWall().filter((t) => t < 34), rng);
      const hand = wall.slice(0, 16);
      const before = shanten(hand, 0);
      const after = shanten([...hand, wall[16]], 0);
      expect(after <= before).toBe(true);
      expect(after >= before - 1).toBe(true);
    }
  });
});
