import type { AiLevel, ClaimChoice, ClaimOptions, TurnAction, TurnOptions } from './types';
import type { TableState } from './table';

/** 介面樁。電腦對手:只看自己視角的 TableState 決定動作(不得偷看暗牌)。 */
export function chooseAction(_view: TableState, _options: TurnOptions, _level: AiLevel, _rng: () => number): TurnAction {
  throw new Error('not implemented');
}

export function chooseClaim(_view: TableState, _options: ClaimOptions, _level: AiLevel, _rng: () => number): ClaimChoice {
  throw new Error('not implemented');
}
