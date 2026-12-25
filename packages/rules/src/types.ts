/**
 * 共用型別。這份檔是規則、伺服器、前端三方的契約,改動要同步通知所有使用端。
 *
 * 牌以「種類編號」表示(同種類的四張不分彼此):
 *   0–8   一萬~九萬
 *   9–17  一筒~九筒
 *   18–26 一索~九索
 *   27–30 東 南 西 北
 *   31–33 中 發 白
 *   34–41 春 夏 秋 冬 梅 蘭 竹 菊(花牌,各一張)
 * 其餘 34 種各四張,合計 144 張。
 */
export type Tile = number;

/** 看不到的牌(別家的暗牌)。 */
export const HIDDEN: Tile = -1;

export type Seat = 0 | 1 | 2 | 3;
/** 0 東 1 南 2 西 3 北 */
export type Wind = 0 | 1 | 2 | 3;

export type MeldType = 'chi' | 'pong' | 'kong' | 'concealedKong' | 'addedKong';

export interface Meld {
  type: MeldType;
  /** 組成的牌,由小到大。別家的暗槓對其他人是 4 張 HIDDEN。 */
  tiles: Tile[];
  /** 吃/碰/明槓的牌來自哪一家;暗槓為 null;加槓沿用原本碰牌的來源。 */
  from: Seat | null;
  /** 吃/碰/明槓拿進來的那一張;暗槓為 null。 */
  claimed: Tile | null;
}

export interface GameStart {
  dealer: Seat;
  roundWind: Wind;
  /** 連莊數,0 表示沒有連莊。 */
  dealerStreak: number;
  dice: [number, number, number];
}

export interface ScoreItem {
  name: string;
  tai: number;
}

export interface ScoreResult {
  items: ScoreItem[];
  /** 總台數。 */
  tai: number;
}

/**
 * 牌局事件。伺服器保存「全知」版本;送給某個座位前要先經過 viewEvent() 遮蔽。
 *
 * 套用語意(見 table.ts 的 applyEvent):
 * - deal:每家 16 張。
 * - flower:seat 把手上一張花牌亮到門前。緊接著會有一筆 tail=true 的 draw 補牌。
 * - draw:seat 摸一張;tail 表示從牌尾補牌(補花、槓後)。
 * - discard:seat 打出一張,成為「現行棄牌」。
 * - meld:
 *     chi/pong/kong —— 拿走 meld.from 的現行棄牌,並從 seat 手上移除其餘的牌;
 *     concealedKong —— 從 seat 手上移除 4 張;
 *     addedKong —— 從 seat 手上移除 1 張,把同牌的碰升級成槓。
 *   槓之後會有一筆 tail=true 的 draw。
 * - win:seat 胡牌;from 為 null 表示自摸,否則是放槍者。hands 攤開四家手牌。
 * - drawGame:流局。
 */
export type GameEvent =
  | { type: 'deal'; hands: Tile[][] }
  | { type: 'flower'; seat: Seat; tile: Tile }
  | { type: 'draw'; seat: Seat; tile: Tile; tail: boolean }
  | { type: 'discard'; seat: Seat; tile: Tile }
  | { type: 'meld'; seat: Seat; meld: Meld }
  | {
      type: 'win';
      seat: Seat;
      from: Seat | null;
      tile: Tile;
      hands: Tile[][];
      score: ScoreResult;
      /** 四家本局輸贏(點數),總和為 0。 */
      deltas: number[];
    }
  | { type: 'drawGame'; hands: Tile[][] };

/** 自己回合可做的事。 */
export interface TurnOptions {
  /** 可以打出的牌(種類不重複)。 */
  discards: Tile[];
  /** 可暗槓的牌種。 */
  concealedKongs: Tile[];
  /** 可加槓的牌種。 */
  addedKongs: Tile[];
  /** 可自摸。 */
  canWin: boolean;
}

export type TurnAction =
  | { type: 'discard'; tile: Tile }
  | { type: 'concealedKong'; tile: Tile }
  | { type: 'addedKong'; tile: Tile }
  | { type: 'win' };

/** 對別家棄牌可做的回應。 */
export interface ClaimOptions {
  tile: Tile;
  from: Seat;
  canWin: boolean;
  canPong: boolean;
  canKong: boolean;
  /** 每一種吃法:要從手上拿出來的兩張牌(由小到大)。只有下家有。 */
  chi: [Tile, Tile][];
}

export type ClaimChoice =
  | { type: 'pass' }
  | { type: 'win' }
  | { type: 'pong' }
  | { type: 'kong' }
  | { type: 'chi'; tiles: [Tile, Tile] };

/** 算台需要的完整情境。 */
export interface WinContext {
  /** 胡牌者的暗牌(不含胡的那張)。 */
  hand: Tile[];
  melds: Meld[];
  flowers: Tile[];
  /** 胡的那張牌。 */
  winTile: Tile;
  selfDraw: boolean;
  seat: Seat;
  dealer: Seat;
  roundWind: Wind;
  dealerStreak: number;
  /** 放槍者;自摸為 null。 */
  from: Seat | null;
  /** 摸的是牌尾補牌(槓上開花、花上自摸)。 */
  afterKong: boolean;
  afterFlower: boolean;
  /** 摸的是牌牆最後一張可摸的牌 / 胡的是最後一張棄牌。 */
  lastTile: boolean;
  /** 搶槓胡。 */
  robKong: boolean;
  /** 天胡(莊家起手自摸)、地胡(閒家第一巡自摸且之前無人吃碰槓)。 */
  heavenly: boolean;
  earthly: boolean;
}

export type AiLevel = 'novice' | 'standard';
