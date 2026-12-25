import type { ClaimChoice, ClaimOptions, GameEvent, GameStart, Seat, Tile, TurnAction, TurnOptions, Wind } from './types';
import type { TableState } from './table';

/** 這份檔目前是介面樁:簽章是契約(伺服器照這個寫),實作由規則引擎任務完成。 */

export interface GameOptions {
  dealer: Seat;
  roundWind: Wind;
  dealerStreak: number;
  /** 回傳 [0,1) 的亂數;洗牌與骰子都用它,固定種子即可重現整局。 */
  rng: () => number;
  /** 算分用:底與每台點數。 */
  base: number;
  perTai: number;
  /** 測試用:直接指定牌牆(144 張,牌頭在 index 0),給了就不洗牌。 */
  wall?: Tile[];
}

export class IllegalMoveError extends Error {}

/**
 * 一局牌的權威狀態機。建構時即完成發牌、補花、莊家摸第一張。
 * 所有變化都追加到 events(全知版本);呼叫端用 events.length 的差異取得新事件,
 * 送給玩家前必須經過 viewEvent()。
 *
 * phase:
 *   'turn'  —— 等 turnSeat 出牌 / 暗槓 / 加槓 / 自摸(act)
 *   'claim' —— 等 pendingClaimSeats() 的每一家回應現行棄牌(claim);
 *              全部回應後自動依優先序裁決:胡 > 碰/槓 > 吃;多家可胡時取放槍者下家起算最近的一家。
 *              沒人要(全 pass)就由下家摸牌。
 *   'ended' —— 胡牌或流局;最後一筆事件是 win 或 drawGame。
 */
export class Game {
  readonly start: GameStart;
  readonly events: GameEvent[] = [];
  phase: 'turn' | 'claim' | 'ended' = 'turn';
  turnSeat: Seat = 0;

  constructor(_opts: GameOptions) {
    throw new Error('not implemented');
  }

  /** turnSeat 目前可做的事(phase 不是 'turn' 時丟錯)。 */
  turnOptions(): TurnOptions {
    throw new Error('not implemented');
  }
  /** 還沒回應的座位。phase 不是 'claim' 時回傳空陣列。 */
  pendingClaimSeats(): Seat[] {
    throw new Error('not implemented');
  }
  /** seat 對現行棄牌的選項;該座位沒有可做的事或已回應則回傳 null。 */
  claimOptions(_seat: Seat): ClaimOptions | null {
    throw new Error('not implemented');
  }
  /** 非法動作丟 IllegalMoveError,狀態不變。 */
  act(_seat: Seat, _action: TurnAction): void {
    throw new Error('not implemented');
  }
  claim(_seat: Seat, _choice: ClaimChoice): void {
    throw new Error('not implemented');
  }
  /** seat 視角的牌桌(self=seat,別家暗牌為 HIDDEN)。傳 null 取得全知視角。 */
  view(_seat: Seat | null): TableState {
    throw new Error('not implemented');
  }
}
