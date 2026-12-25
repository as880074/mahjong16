import type { Meld, Tile } from './types';

/** 介面樁。純手牌分析:胡牌判定、聽牌、向聽數。 */

/** tiles 的張數必須是 3n+2;判斷能否拆成 n 組面子(順子/刻子)加一對眼。不含花牌。 */
export function isWinningHand(_tiles: Tile[]): boolean {
  throw new Error('not implemented');
}

/** 所有拆法:每種拆法是 { pair, sets }(sets 內每組三張由小到大)。算台用。 */
export interface Decomposition {
  pair: Tile;
  sets: Tile[][];
}
export function decompose(_tiles: Tile[]): Decomposition[] {
  throw new Error('not implemented');
}

/** 手牌(3n+1 張)聽哪些牌種。 */
export function waitingTiles(_tiles: Tile[]): Tile[] {
  throw new Error('not implemented');
}

/** 向聽數:-1 已胡、0 聽牌、n 還差 n 張進聽。tiles 為暗牌,meldCount 為已副露組數。 */
export function shanten(_tiles: Tile[], _meldCount: number): number {
  throw new Error('not implemented');
}

export type { Meld };
