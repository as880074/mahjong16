import type { ScoreResult, WinContext } from './types';

/** 介面樁。依 docs/tai-table.md 算台。ctx 必須是合法胡牌。 */
export function scoreHand(_ctx: WinContext): ScoreResult {
  throw new Error('not implemented');
}

/**
 * 把台數換成四家輸贏(總和為 0)。
 * 放槍:放槍者付 base + tai × perTai;自摸:三家各付。
 * 莊家相關的台(莊家、連莊拉莊)只在莊家與對方之間計算,細節見 docs/tai-table.md。
 */
export function settle(_ctx: WinContext, _score: ScoreResult, _base: number, _perTai: number): number[] {
  throw new Error('not implemented');
}
