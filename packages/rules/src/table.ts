import { HIDDEN } from './types';
import type { GameEvent, GameStart, Meld, ScoreResult, Seat, Tile, Wind } from './types';
import { HAND_SIZE, SEATS, WALL_SIZE, sortTiles } from './tiles';

/**
 * 從某個座位(或旁觀/全知)視角看到的牌桌狀態。
 * 伺服器、客戶端 store、3D 場景、電腦對手都讀這個結構。
 * 它完全由 GameStart + 事件序列決定:createTable() 後逐筆 applyEvent()。
 */
export interface TableState {
  /** 視角座位;null 表示全知(伺服器)。 */
  self: Seat | null;
  dealer: Seat;
  roundWind: Wind;
  dealerStreak: number;
  dice: [number, number, number];
  /** 四家暗牌。看不到的牌是 HIDDEN;看得到的手牌保持由小到大排序。 */
  hands: Tile[][];
  melds: Meld[][];
  flowers: Tile[][];
  /** 四家棄牌河(被吃碰槓拿走的不在裡面)。 */
  discards: Tile[][];
  /** 牌牆剩餘張數(含流局保留的 DEAD_WALL 張)。 */
  wallCount: number;
  /** 輪到誰出牌;等待別家回應棄牌、或牌局未開始/已結束時為 null。 */
  turn: Seat | null;
  /** 剛摸進來、還沒打出的那張(畫面上分開放);對別家是 HIDDEN。 */
  lastDraw: { seat: Seat; tile: Tile } | null;
  /** 現行棄牌:最後一張打出、還可能被吃碰槓胡的牌。 */
  lastDiscard: { seat: Seat; tile: Tile } | null;
  phase: 'waiting' | 'playing' | 'ended';
  result:
    | { type: 'win'; seat: Seat; from: Seat | null; tile: Tile; score: ScoreResult; deltas: number[] }
    | { type: 'draw' }
    | null;
  /** 已套用的事件數,等於下一筆事件的序號。 */
  eventCount: number;
}

export function createTable(start: GameStart, self: Seat | null): TableState {
  return {
    self,
    dealer: start.dealer,
    roundWind: start.roundWind,
    dealerStreak: start.dealerStreak,
    dice: start.dice,
    hands: [[], [], [], []],
    melds: [[], [], [], []],
    flowers: [[], [], [], []],
    discards: [[], [], [], []],
    wallCount: WALL_SIZE,
    turn: null,
    lastDraw: null,
    lastDiscard: null,
    phase: 'waiting',
    result: null,
    eventCount: 0,
  };
}

/** 從手牌移除一張;手上沒有這張(別家的暗牌)就移除一張 HIDDEN。 */
function removeFromHand(hand: Tile[], tile: Tile): void {
  let i = hand.indexOf(tile);
  if (i < 0) i = hand.indexOf(HIDDEN);
  if (i < 0) throw new Error(`hand does not contain tile ${tile}`);
  hand.splice(i, 1);
}

/** 原地套用一筆事件。事件必須依序套用。 */
export function applyEvent(t: TableState, e: GameEvent): void {
  switch (e.type) {
    case 'deal': {
      t.hands = e.hands.map((h) => sortTiles([...h]));
      t.wallCount = WALL_SIZE - HAND_SIZE * 4;
      t.phase = 'playing';
      break;
    }
    case 'flower': {
      removeFromHand(t.hands[e.seat], e.tile);
      t.flowers[e.seat].push(e.tile);
      if (t.lastDraw?.seat === e.seat) t.lastDraw = null;
      break;
    }
    case 'draw': {
      t.hands[e.seat].push(e.tile);
      sortTiles(t.hands[e.seat]);
      t.wallCount -= 1;
      t.turn = e.seat;
      t.lastDraw = { seat: e.seat, tile: e.tile };
      t.lastDiscard = null;
      break;
    }
    case 'discard': {
      removeFromHand(t.hands[e.seat], e.tile);
      t.discards[e.seat].push(e.tile);
      t.lastDiscard = { seat: e.seat, tile: e.tile };
      t.lastDraw = null;
      t.turn = null;
      break;
    }
    case 'meld': {
      const m = e.meld;
      const hand = t.hands[e.seat];
      if (m.type === 'concealedKong') {
        for (const tile of m.tiles) removeFromHand(hand, tile);
        t.melds[e.seat].push(m);
      } else if (m.type === 'addedKong') {
        const tile = m.tiles[0];
        removeFromHand(hand, tile);
        const i = t.melds[e.seat].findIndex((x) => x.type === 'pong' && x.tiles[0] === tile);
        if (i < 0) throw new Error('addedKong without matching pong');
        t.melds[e.seat][i] = m;
      } else {
        if (m.from === null || m.claimed === null) throw new Error('claimed meld needs from/claimed');
        const river = t.discards[m.from];
        if (river[river.length - 1] !== m.claimed) throw new Error('claimed tile is not the live discard');
        river.pop();
        const rest = [...m.tiles];
        rest.splice(rest.indexOf(m.claimed), 1);
        for (const tile of rest) removeFromHand(hand, tile);
        t.melds[e.seat].push(m);
      }
      t.lastDiscard = null;
      t.lastDraw = null;
      t.turn = e.seat;
      break;
    }
    case 'win': {
      // 放槍胡:胡的那張已在贏家攤開的手牌裡,從放槍者的棄牌河拿掉,免得同一張牌出現兩次
      if (e.from !== null && t.lastDiscard?.seat === e.from && t.lastDiscard.tile === e.tile) {
        t.discards[e.from].pop();
      }
      t.hands = e.hands.map((h) => sortTiles([...h]));
      t.result = { type: 'win', seat: e.seat, from: e.from, tile: e.tile, score: e.score, deltas: e.deltas };
      t.phase = 'ended';
      t.turn = null;
      break;
    }
    case 'drawGame': {
      t.hands = e.hands.map((h) => sortTiles([...h]));
      t.result = { type: 'draw' };
      t.phase = 'ended';
      t.turn = null;
      break;
    }
  }
  t.eventCount += 1;
}

const hide = (tiles: Tile[]): Tile[] => tiles.map(() => HIDDEN);

/**
 * 把全知事件轉成某座位看得到的版本。伺服器送出任何事件前都必須經過這裡,
 * 否則別家的暗牌會洩漏到客戶端。
 */
export function viewEvent(e: GameEvent, seat: Seat): GameEvent {
  switch (e.type) {
    case 'deal':
      return { type: 'deal', hands: e.hands.map((h, s) => (s === seat ? [...h] : hide(h))) };
    case 'draw':
      return e.seat === seat ? e : { ...e, tile: HIDDEN };
    case 'meld':
      if (e.meld.type === 'concealedKong' && e.seat !== seat) {
        return { ...e, meld: { ...e.meld, tiles: hide(e.meld.tiles) } };
      }
      return e;
    default:
      return e;
  }
}

/** 由事件紀錄重建某視角的牌桌。events 必須是該視角(或全知)的事件。 */
export function replay(start: GameStart, events: GameEvent[], self: Seat | null): TableState {
  const t = createTable(start, self);
  for (const e of events) applyEvent(t, e);
  return t;
}

/** 牌桌上某種牌已經看得到幾張(棄牌、副露、自己的手牌),電腦對手算剩餘張數用。 */
export function visibleCount(t: TableState, tile: Tile): number {
  let n = 0;
  for (const s of SEATS) {
    for (const d of t.discards[s]) if (d === tile) n++;
    for (const m of t.melds[s]) for (const x of m.tiles) if (x === tile) n++;
    for (const h of t.hands[s]) if (h === tile) n++;
  }
  return n;
}
