import { z } from 'zod';
import type {
  AiLevel,
  ClaimChoice,
  ClaimOptions,
  GameEvent,
  GameStart,
  Seat,
  TurnAction,
  TurnOptions,
} from '@mj/rules';

/**
 * 連線協定。客戶端只送「意圖」,伺服器驗證後廣播事件。
 * 所有 client → server 的資料都要先過這裡的 schema。
 */

export interface RoomConfig {
  /** 底(點)。 */
  base: number;
  /** 每台(點)。 */
  perTai: number;
  /** 出牌時限(毫秒)。 */
  turnMs: number;
  /** 吃碰槓胡回應時限(毫秒)。 */
  claimMs: number;
  aiLevel: AiLevel;
}

export const DEFAULT_ROOM_CONFIG: RoomConfig = {
  base: 100,
  perTai: 30,
  turnMs: 20000,
  claimMs: 10000,
  aiLevel: 'novice',
};

export interface SeatInfo {
  name: string;
  isBot: boolean;
  ready: boolean;
  connected: boolean;
  /** 累計點數。 */
  score: number;
}

export interface RoomState {
  /** 房號(4 位數字字串),也是分享連結的 ?room= 參數。 */
  id: string;
  hostSeat: Seat;
  seats: (SeatInfo | null)[];
  /** 收到這份狀態的人坐在哪。 */
  yourSeat: Seat;
  phase: 'lobby' | 'playing' | 'result';
  config: RoomConfig;
  practice: boolean;
  /** 目前是第幾局(從 1 起算);還沒開打是 0。 */
  handNo: number;
}

export type Ack<T> = { ok: true; value: T } | { ok: false; error: string };

export interface TurnNotice {
  seat: Seat;
  /** 只有輪到的那位玩家本人收得到選項;其他人是 null。 */
  options: TurnOptions | null;
  timeoutMs: number;
}

export interface ClaimNotice {
  options: ClaimOptions;
  timeoutMs: number;
}

export interface GameSnapshot {
  room: RoomState;
  /** 牌局進行中或剛結束才有。 */
  start: GameStart | null;
  /** 該座位視角的完整事件紀錄(已遮蔽)。 */
  events: GameEvent[];
  turn: TurnNotice | null;
  claim: ClaimNotice | null;
  autoPlay: boolean;
}

export interface HandEnd {
  /** 本局四家輸贏。 */
  deltas: number[];
  /** 結算後四家累計點數。 */
  scores: number[];
}

export interface ClientToServerEvents {
  'room:practice': (opts: { aiLevel: AiLevel }, ack: (r: Ack<RoomState>) => void) => void;
  'room:create': (opts: Partial<RoomConfig>, ack: (r: Ack<RoomState>) => void) => void;
  'room:join': (roomId: string, ack: (r: Ack<RoomState>) => void) => void;
  'room:leave': () => void;
  'room:ready': (ready: boolean) => void;
  /** 房主開打;空位由電腦補滿。 */
  'room:start': (ack: (r: Ack<null>) => void) => void;
  /** 結算後再來一局(任何真人玩家都可按;全部真人按了才開)。 */
  'room:rematch': () => void;
  'game:action': (action: TurnAction) => void;
  'game:claim': (choice: ClaimChoice) => void;
  'game:autoPlay': (on: boolean) => void;
}

export interface ServerToClientEvents {
  'room:state': (room: RoomState) => void;
  'game:start': (start: GameStart) => void;
  'game:events': (batch: { seq: number; events: GameEvent[] }) => void;
  'game:turn': (notice: TurnNotice) => void;
  'game:claim': (notice: ClaimNotice) => void;
  'game:snapshot': (snapshot: GameSnapshot) => void;
  'game:end': (end: HandEnd) => void;
  'game:autoPlay': (on: boolean) => void;
  'room:error': (message: string) => void;
  /** 伺服器即將重啟。 */
  'server:restarting': () => void;
}

/** 連線時放在 socket.handshake.auth。 */
export interface SocketAuth {
  ticket: string;
}

// ---------- HTTP API ----------
// POST /api/guest/bootstrap → { id, name }      設定 httpOnly cookie(訪客身分)
// POST /api/socket-ticket   → { ticket }        需 cookie;票券一次性、短效
// GET  /api/health          → { ok, db }
export interface GuestInfo {
  id: string;
  name: string;
}

// ---------- 執行期驗證 ----------
const tile = z.number().int().min(0).max(41);
const playable = z.number().int().min(0).max(33);

export const aiLevelSchema = z.enum(['novice', 'standard']);

export const turnActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('discard'), tile: playable }).strict(),
  z.object({ type: z.literal('concealedKong'), tile: playable }).strict(),
  z.object({ type: z.literal('addedKong'), tile: playable }).strict(),
  z.object({ type: z.literal('win') }).strict(),
]);

export const claimChoiceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pass') }).strict(),
  z.object({ type: z.literal('win') }).strict(),
  z.object({ type: z.literal('pong') }).strict(),
  z.object({ type: z.literal('kong') }).strict(),
  z.object({ type: z.literal('chi'), tiles: z.tuple([tile, tile]) }).strict(),
]);

export const roomConfigSchema = z
  .object({
    base: z.number().int().min(0).max(10000),
    perTai: z.number().int().min(0).max(10000),
    turnMs: z.number().int().min(3000).max(120000),
    claimMs: z.number().int().min(2000).max(60000),
    aiLevel: aiLevelSchema,
  })
  .partial()
  .strict();

export const practiceOptsSchema = z.object({ aiLevel: aiLevelSchema }).strict();
export const roomIdSchema = z.string().regex(/^\d{4}$/);
export const socketAuthSchema = z.object({ ticket: z.string().min(8).max(128) }).strict();
