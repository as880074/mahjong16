import type { Seat, Tile, Wind } from './types';

export const TILE_KINDS = 42;
export const PLAYABLE_KINDS = 34;
export const FLOWER_START = 34;
export const WALL_SIZE = 144;
export const HAND_SIZE = 16;
/** 流局時牌牆保留不摸的張數(8 墩)。 */
export const DEAD_WALL = 16;

export const EAST = 27;
export const RED = 31;
export const GREEN = 32;
export const WHITE = 33;

export const isFlower = (t: Tile): boolean => t >= FLOWER_START;
export const isHonor = (t: Tile): boolean => t >= 27 && t < FLOWER_START;
export const isSuited = (t: Tile): boolean => t >= 0 && t < 27;
/** 0 萬 1 筒 2 索;字牌與花牌回傳 -1。 */
export const suitOf = (t: Tile): number => (isSuited(t) ? Math.floor(t / 9) : -1);
/** 數牌的點數 1–9;非數牌回傳 0。 */
export const rankOf = (t: Tile): number => (isSuited(t) ? (t % 9) + 1 : 0);
export const windTile = (w: Wind): Tile => EAST + w;

const NUM = '一二三四五六七八九';
const SUIT = ['萬', '筒', '索'];
const HONOR = '東南西北中發白';
const FLOWER = '春夏秋冬梅蘭竹菊';

export function tileName(t: Tile): string {
  if (t < 0) return '?';
  if (t < 27) return NUM[t % 9] + SUIT[Math.floor(t / 9)];
  if (t < 34) return HONOR[t - 27];
  return FLOWER[t - 34];
}

/** 一副完整的 144 張牌(未洗)。 */
export function fullWall(): Tile[] {
  const wall: Tile[] = [];
  for (let k = 0; k < PLAYABLE_KINDS; k++) for (let i = 0; i < 4; i++) wall.push(k);
  for (let k = FLOWER_START; k < TILE_KINDS; k++) wall.push(k);
  return wall;
}

/** Fisher–Yates;rng 回傳 [0,1)。會原地洗並回傳同一個陣列。 */
export function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 可重現的亂數(mulberry32)。 */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const sortTiles = (tiles: Tile[]): Tile[] => tiles.sort((a, b) => a - b);
export const nextSeat = (s: Seat): Seat => ((s + 1) % 4) as Seat;
/** seat 相對於 dealer 的門風。 */
export const seatWind = (seat: Seat, dealer: Seat): Wind => (((seat - dealer + 4) % 4) as Wind);
export const SEATS: Seat[] = [0, 1, 2, 3];
