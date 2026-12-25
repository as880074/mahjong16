import { randomInt, randomUUID } from 'node:crypto';
import {
  DEFAULT_ROOM_CONFIG,
  claimChoiceSchema,
  practiceOptsSchema,
  roomConfigSchema,
  roomIdSchema,
  turnActionSchema,
} from '@mj/protocol';
import type { Ack, ClaimNotice, GameSnapshot, RoomConfig, RoomState, ServerToClientEvents, TurnNotice } from '@mj/protocol';
import { Game, IllegalMoveError, chooseAction, chooseClaim, nextSeat, viewEvent, SEATS } from '@mj/rules';
import type {
  AiLevel,
  ClaimChoice,
  ClaimOptions,
  GameOptions,
  Seat,
  TableState,
  TurnAction,
  TurnOptions,
  Wind,
} from '@mj/rules';
import type { Clock } from './clock';
import type { HandRecord, Store } from './store';

/** 伺服器用到的 Game 介面;測試可注入假的。 */
export type GameLike = Pick<
  Game,
  'start' | 'events' | 'phase' | 'turnSeat' | 'turnOptions' | 'pendingClaimSeats' | 'claimOptions' | 'act' | 'claim' | 'view'
>;
export type GameFactory = (opts: GameOptions) => GameLike;

export interface AiFns {
  chooseAction(view: TableState, options: TurnOptions, level: AiLevel, rng: () => number): TurnAction;
  chooseClaim(view: TableState, options: ClaimOptions, level: AiLevel, rng: () => number): ClaimChoice;
}

export const defaultGameFactory: GameFactory = (opts) => new Game(opts);
export const defaultAi: AiFns = { chooseAction, chooseClaim };

/** 一條玩家連線(與 socket.io 解耦,單元測試可用假的)。 */
export interface Conn {
  readonly userId: string;
  readonly name: string;
  emit<E extends keyof ServerToClientEvents>(ev: E, ...args: Parameters<ServerToClientEvents[E]>): void;
  /** 強制斷線(同帳號從別處連進來時踢掉舊的)。 */
  kick(): void;
}

export interface RoomManagerOptions {
  store: Store;
  clock: Clock;
  rng: () => number;
  createGame: GameFactory;
  ai: AiFns;
  /** 電腦與託管座位的動作延遲。 */
  botDelayMs: number;
  /** 沒有任何真人連線時,房間保留多久。 */
  graceMs: number;
  /** 對局中斷線後,過多久才改由電腦代打(短暫斷線、重新整理不會被搶走回合)。0 = 立刻。 */
  disconnectAutoMs?: number;
  /** 蓋在 DEFAULT_ROOM_CONFIG 上的伺服器預設(測試用來縮短時限)。 */
  defaultConfig: Partial<RoomConfig>;
  log: (msg: string, err?: unknown) => void;
}

interface SeatState {
  userId: string | null;
  name: string;
  isBot: boolean;
  ready: boolean;
  connected: boolean;
  score: number;
  autoPlay: boolean;
  /** 連續出牌逾時次數。 */
  timeouts: number;
  rematch: boolean;
  /** 斷線後等待轉託管的計時器。 */
  dropTimer?: unknown;
}

interface TurnState {
  key: number;
  seat: Seat;
  options: TurnOptions;
  deadline: number;
  timer: unknown;
}

interface ClaimEntry {
  options: ClaimOptions;
  deadline: number;
  timer: unknown;
}

export interface Room {
  id: string;
  seats: (SeatState | null)[];
  hostSeat: Seat;
  phase: 'lobby' | 'playing' | 'result';
  config: RoomConfig;
  practice: boolean;
  handNo: number;
  /** 下一局(或進行中這局)的莊家/圈風/連莊。 */
  dealer: Seat;
  roundWind: Wind;
  dealerStreak: number;
  /** 莊家已經輪過幾次,每 4 次換圈風。 */
  dealerPasses: number;
  game: GameLike | null;
  /** 已送出的事件數(= 下一批的 seq)。 */
  sent: number;
  startedAt: number;
  turn: TurnState | null;
  claims: { key: number; seats: Map<Seat, ClaimEntry> } | null;
  graceTimer: unknown;
}

const BOT_NAMES = ['阿土', '小滿', '豆花', '米糕', '茶米', '大橘', '芋圓', '阿福'];

const ERR = {
  invalid: '資料格式不正確',
  notInRoom: '你不在任何房間',
  notFound: '找不到這個房間',
  full: '房間已滿',
  playing: '牌局已經開始',
  notHost: '只有房主可以開始',
  notReady: '還有玩家沒準備好',
  notLobby: '現在不能這樣做',
  notPlaying: '牌局尚未開始',
  notYourTurn: '還沒輪到你',
  notOffered: '不能這樣做',
  illegal: '不合法的動作',
  internal: '伺服器發生錯誤',
} as const;

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private conns = new Map<string, Conn>();
  private userRoom = new Map<string, Room>();
  private saves = new Set<Promise<void>>();

  constructor(private o: RoomManagerOptions) {}

  // ---------------------------------------------------------------- 查詢

  roomOf(userId: string): Room | undefined {
    return this.userRoom.get(userId);
  }

  /** 等所有進行中的對局紀錄寫入完成(測試與關機用)。 */
  async flushSaves(): Promise<void> {
    await Promise.all([...this.saves]);
  }

  allConns(): Conn[] {
    return [...this.conns.values()];
  }

  /** 關機:清掉所有計時器。 */
  dispose(): void {
    for (const room of [...this.rooms.values()]) this.destroyRoom(room);
  }

  private seatOf(room: Room, userId: string): Seat | null {
    const i = room.seats.findIndex((s) => s !== null && s.userId === userId);
    return i < 0 ? null : (i as Seat);
  }

  private connAt(room: Room, seat: Seat): Conn | undefined {
    const s = room.seats[seat];
    if (!s || s.isBot || !s.connected || !s.userId) return undefined;
    return this.conns.get(s.userId);
  }

  roomState(room: Room, yourSeat: Seat): RoomState {
    return {
      id: room.id,
      hostSeat: room.hostSeat,
      seats: room.seats.map((s) =>
        s === null
          ? null
          : {
              name: s.name,
              isBot: s.isBot,
              // 結算階段的 ready 表示「已按再來一局」。
              ready: s.isBot ? true : room.phase === 'result' ? s.rematch : s.ready,
              connected: s.isBot ? true : s.connected,
              score: s.score,
            },
      ),
      yourSeat,
      phase: room.phase,
      config: { ...room.config },
      practice: room.practice,
      handNo: room.handNo,
    };
  }

  private broadcastState(room: Room): void {
    for (const seat of SEATS) this.connAt(room, seat)?.emit('room:state', this.roomState(room, seat));
  }

  private turnNotice(room: Room, seat: Seat): TurnNotice | null {
    const t = room.turn;
    if (!t || room.phase !== 'playing') return null;
    return {
      seat: t.seat,
      options: t.seat === seat ? t.options : null,
      timeoutMs: Math.max(0, t.deadline - this.o.clock.now()),
    };
  }

  private claimNotice(room: Room, seat: Seat): ClaimNotice | null {
    const c = room.claims?.seats.get(seat);
    if (!c || room.phase !== 'playing') return null;
    return { options: c.options, timeoutMs: Math.max(0, c.deadline - this.o.clock.now()) };
  }

  snapshot(room: Room, seat: Seat): GameSnapshot {
    const g = room.game;
    return {
      room: this.roomState(room, seat),
      start: g ? g.start : null,
      events: g ? g.events.slice(0, room.sent).map((e) => viewEvent(e, seat)) : [],
      turn: this.turnNotice(room, seat),
      claim: this.claimNotice(room, seat),
      autoPlay: room.seats[seat]?.autoPlay ?? false,
    };
  }

  // ---------------------------------------------------------------- 連線

  connect(conn: Conn): void {
    const old = this.conns.get(conn.userId);
    this.conns.set(conn.userId, conn);
    if (old && old !== conn) old.kick();
    const room = this.userRoom.get(conn.userId);
    if (!room) return;
    const seat = this.seatOf(room, conn.userId);
    if (seat === null) {
      this.userRoom.delete(conn.userId);
      return;
    }
    room.seats[seat]!.connected = true;
    if (room.seats[seat]!.dropTimer !== undefined) {
      this.o.clock.clearTimeout(room.seats[seat]!.dropTimer);
      room.seats[seat]!.dropTimer = undefined;
    }
    this.cancelGrace(room);
    conn.emit('game:snapshot', this.snapshot(room, seat));
    this.broadcastState(room);
  }

  disconnect(conn: Conn): void {
    if (this.conns.get(conn.userId) !== conn) return; // 已被新連線取代
    this.conns.delete(conn.userId);
    const room = this.userRoom.get(conn.userId);
    if (!room) return;
    const seat = this.seatOf(room, conn.userId);
    if (seat === null) return;
    room.seats[seat]!.connected = false;
    if (room.phase === 'playing') {
      const wait = this.o.disconnectAutoMs ?? 0;
      const st = room.seats[seat]!;
      if (wait <= 0) this.setAutoPlay(room, seat, true);
      else {
        if (st.dropTimer !== undefined) this.o.clock.clearTimeout(st.dropTimer);
        st.dropTimer = this.o.clock.setTimeout(() => {
          st.dropTimer = undefined;
          // 還是同一個人、還沒回來、牌局還在進行,才交給電腦
          if (room.seats[seat] === st && !st.connected && !st.isBot && room.phase === 'playing') this.setAutoPlay(room, seat, true);
        }, wait);
      }
    }
    this.broadcastState(room);
    this.afterMembershipChange(room);
  }

  // ---------------------------------------------------------------- 房間

  private newRoom(config: RoomConfig, practice: boolean): Room {
    let id: string;
    do id = String(randomInt(0, 10000)).padStart(4, '0');
    while (this.rooms.has(id));
    const room: Room = {
      id,
      seats: [null, null, null, null],
      hostSeat: 0,
      phase: 'lobby',
      config,
      practice,
      handNo: 0,
      dealer: 0,
      roundWind: 0,
      dealerStreak: 0,
      dealerPasses: 0,
      game: null,
      sent: 0,
      startedAt: 0,
      turn: null,
      claims: null,
      graceTimer: null,
    };
    this.rooms.set(id, room);
    return room;
  }

  private humanSeat(conn: Conn): SeatState {
    return {
      userId: conn.userId,
      name: conn.name,
      isBot: false,
      ready: false,
      connected: true,
      score: 0,
      autoPlay: false,
      timeouts: 0,
      rematch: false,
    };
  }

  private fillBots(room: Room): void {
    const used = new Set(room.seats.filter((s) => s !== null).map((s) => s!.name));
    const pool = BOT_NAMES.map((n) => `電腦・${n}`).filter((n) => !used.has(n));
    for (const seat of SEATS) {
      if (room.seats[seat] !== null) continue;
      const name = pool.splice(Math.floor(this.o.rng() * pool.length), 1)[0] ?? `電腦・${seat + 1}號`;
      room.seats[seat] = {
        userId: null,
        name,
        isBot: true,
        ready: true,
        connected: true,
        score: 0,
        autoPlay: false,
        timeouts: 0,
        rematch: false,
      };
    }
  }

  private config(over: Partial<RoomConfig>): RoomConfig {
    return { ...DEFAULT_ROOM_CONFIG, ...this.o.defaultConfig, ...over };
  }

  practice(conn: Conn, raw: unknown, ack: unknown): void {
    const reply = this.replier<RoomState>(conn, ack);
    const p = practiceOptsSchema.safeParse(raw);
    if (!p.success) return reply({ ok: false, error: ERR.invalid });
    this.leave(conn);
    const room = this.newRoom(this.config({ aiLevel: p.data.aiLevel }), true);
    room.seats[0] = this.humanSeat(conn);
    this.userRoom.set(conn.userId, room);
    this.fillBots(room);
    if (!this.startHand(room, () => reply({ ok: true, value: this.roomState(room, 0) }))) {
      this.destroyRoom(room);
      reply({ ok: false, error: ERR.internal });
    }
  }

  create(conn: Conn, raw: unknown, ack: unknown): void {
    const reply = this.replier<RoomState>(conn, ack);
    const p = roomConfigSchema.safeParse(raw ?? {});
    if (!p.success) return reply({ ok: false, error: ERR.invalid });
    this.leave(conn);
    const room = this.newRoom(this.config(p.data), false);
    room.seats[0] = this.humanSeat(conn);
    this.userRoom.set(conn.userId, room);
    reply({ ok: true, value: this.roomState(room, 0) });
    this.broadcastState(room);
  }

  join(conn: Conn, raw: unknown, ack: unknown): void {
    const reply = this.replier<RoomState>(conn, ack);
    const p = roomIdSchema.safeParse(raw);
    if (!p.success) return reply({ ok: false, error: ERR.invalid });
    const room = this.rooms.get(p.data);
    if (!room) return reply({ ok: false, error: ERR.notFound });

    // 已經在這間房有座位:當作重連。
    const mine = this.seatOf(room, conn.userId);
    if (mine !== null) {
      room.seats[mine]!.connected = true;
      this.cancelGrace(room);
      reply({ ok: true, value: this.roomState(room, mine) });
      conn.emit('game:snapshot', this.snapshot(room, mine));
      this.broadcastState(room);
      return;
    }
    if (room.practice) return reply({ ok: false, error: ERR.notFound });
    if (room.phase !== 'lobby') return reply({ ok: false, error: ERR.playing });
    const seat = room.seats.indexOf(null);
    if (seat < 0) return reply({ ok: false, error: ERR.full });

    this.leave(conn); // 一個人同時只能在一間房
    room.seats[seat] = this.humanSeat(conn);
    this.userRoom.set(conn.userId, room);
    this.cancelGrace(room);
    reply({ ok: true, value: this.roomState(room, seat as Seat) });
    this.broadcastState(room);
  }

  leave(conn: Conn): void {
    const room = this.userRoom.get(conn.userId);
    if (!room) return;
    this.userRoom.delete(conn.userId);
    const seat = this.seatOf(room, conn.userId);
    if (seat === null) return;
    const s = room.seats[seat]!;
    if (room.phase === 'lobby') {
      room.seats[seat] = null;
    } else {
      // 對局中離開:座位留著,改由電腦代打到房間結束。
      s.userId = null;
      s.isBot = true;
      s.connected = true;
      s.ready = true;
      s.autoPlay = false;
      s.rematch = false;
    }
    if (room.hostSeat === seat) this.migrateHost(room);
    if (!this.afterMembershipChange(room)) return; // 房間已回收
    this.broadcastState(room);
    if (room.phase === 'playing') {
      this.rearm(room, seat);
    } else if (room.phase === 'result') {
      this.tryRematch(room);
    }
  }

  private migrateHost(room: Room): void {
    const humans = SEATS.filter((i) => room.seats[i] !== null && !room.seats[i]!.isBot);
    const next = humans.find((i) => room.seats[i]!.connected) ?? humans[0];
    if (next !== undefined) room.hostSeat = next;
  }

  /** 檢查房間是否該回收。回傳 false 表示房間已經被刪除。 */
  private afterMembershipChange(room: Room): boolean {
    const humans = room.seats.filter((s) => s !== null && !s.isBot) as SeatState[];
    if (humans.length === 0) {
      this.destroyRoom(room);
      return false;
    }
    if (humans.some((s) => s.connected)) {
      this.cancelGrace(room);
    } else if (room.graceTimer === null) {
      room.graceTimer = this.o.clock.setTimeout(() => {
        room.graceTimer = null;
        if (this.rooms.get(room.id) === room) this.destroyRoom(room);
      }, this.o.graceMs);
    }
    return true;
  }

  private cancelGrace(room: Room): void {
    if (room.graceTimer !== null) {
      this.o.clock.clearTimeout(room.graceTimer);
      room.graceTimer = null;
    }
  }

  private destroyRoom(room: Room): void {
    this.clearTimers(room);
    this.cancelGrace(room);
    this.rooms.delete(room.id);
    for (const s of room.seats) {
      if (s?.userId && this.userRoom.get(s.userId) === room) this.userRoom.delete(s.userId);
    }
  }

  ready(conn: Conn, raw: unknown): void {
    if (typeof raw !== 'boolean') return conn.emit('room:error', ERR.invalid);
    const at = this.locate(conn);
    if (!at) return;
    if (at.room.phase !== 'lobby') return conn.emit('room:error', ERR.notLobby);
    at.room.seats[at.seat]!.ready = raw;
    this.broadcastState(at.room);
  }

  start(conn: Conn, ack: unknown): void {
    const reply = this.replier<null>(conn, ack);
    const room = this.userRoom.get(conn.userId);
    const seat = room ? this.seatOf(room, conn.userId) : null;
    if (!room || seat === null) return reply({ ok: false, error: ERR.notInRoom });
    if (room.phase !== 'lobby') return reply({ ok: false, error: ERR.playing });
    if (seat !== room.hostSeat) return reply({ ok: false, error: ERR.notHost });
    const waiting = SEATS.some((i) => {
      const s = room.seats[i];
      return s !== null && !s.isBot && s.connected && i !== room.hostSeat && !s.ready;
    });
    if (waiting) return reply({ ok: false, error: ERR.notReady });
    // 不在線上的人讓出座位。
    const removed: [Seat, SeatState][] = [];
    for (const i of SEATS) {
      const s = room.seats[i];
      if (s !== null && !s.isBot && !s.connected) {
        removed.push([i, s]);
        room.seats[i] = null;
      }
    }
    const empty = SEATS.filter((i) => room.seats[i] === null);
    this.fillBots(room);
    if (!this.startHand(room, () => reply({ ok: true, value: null }))) {
      for (const i of empty) room.seats[i] = null;
      for (const [i, s] of removed) room.seats[i] = s;
      return reply({ ok: false, error: ERR.internal });
    }
    for (const [, s] of removed) if (s.userId) this.userRoom.delete(s.userId);
  }

  rematch(conn: Conn): void {
    const at = this.locate(conn);
    if (!at) return;
    if (at.room.phase !== 'result') return conn.emit('room:error', ERR.notLobby);
    at.room.seats[at.seat]!.rematch = true;
    this.broadcastState(at.room);
    this.tryRematch(at.room);
  }

  private tryRematch(room: Room): void {
    if (room.phase !== 'result') return;
    const humans = room.seats.filter((s) => s !== null && !s.isBot && s.connected) as SeatState[];
    if (humans.length === 0 || !humans.every((s) => s.rematch)) return;
    if (!this.startHand(room)) {
      for (const seat of SEATS) this.connAt(room, seat)?.emit('room:error', ERR.internal);
    }
  }

  // ---------------------------------------------------------------- 對局

  /** 開一局。beforeEmit 在狀態就緒、送出任何牌局訊息之前呼叫(用來先回 ack)。 */
  private startHand(room: Room, beforeEmit?: () => void): boolean {
    let game: GameLike;
    try {
      game = this.o.createGame({
        dealer: room.dealer,
        roundWind: room.roundWind,
        dealerStreak: room.dealerStreak,
        rng: this.o.rng,
        base: room.config.base,
        perTai: room.config.perTai,
      });
    } catch (err) {
      this.o.log(`room ${room.id}: failed to create game`, err);
      return false;
    }
    this.clearTimers(room);
    room.game = game;
    room.sent = 0;
    room.handNo += 1;
    room.phase = 'playing';
    room.startedAt = this.o.clock.now();
    for (const s of room.seats) {
      if (!s) continue;
      s.rematch = false;
      s.timeouts = 0;
      s.autoPlay = !s.isBot && !s.connected;
    }
    beforeEmit?.();
    this.broadcastState(room);
    for (const seat of SEATS) {
      const c = this.connAt(room, seat);
      if (!c) continue;
      c.emit('game:start', game.start);
      c.emit('game:autoPlay', false);
    }
    this.pump(room);
    return true;
  }

  private clearTimers(room: Room): void {
    if (room.turn) this.o.clock.clearTimeout(room.turn.timer);
    room.turn = null;
    if (room.claims) for (const c of room.claims.seats.values()) this.o.clock.clearTimeout(c.timer);
    room.claims = null;
  }

  private flushEvents(room: Room): void {
    const g = room.game!;
    if (g.events.length <= room.sent) return;
    const fresh = g.events.slice(room.sent);
    const seq = room.sent;
    room.sent = g.events.length;
    for (const seat of SEATS) {
      this.connAt(room, seat)?.emit('game:events', { seq, events: fresh.map((e) => viewEvent(e, seat)) });
    }
  }

  /** 每次牌局狀態改變後呼叫:送新事件、通知下一步、排計時器。 */
  private pump(room: Room): void {
    const g = room.game;
    if (!g || room.phase !== 'playing') return;
    for (let guard = 0; guard < 16; guard++) {
      this.flushEvents(room);
      if (g.phase === 'ended') return this.finishHand(room);
      if (g.phase === 'turn') return this.armTurn(room);

      // claim
      if (room.turn) {
        this.o.clock.clearTimeout(room.turn.timer);
        room.turn = null;
      }
      const key = g.events.length;
      const pending = g.pendingClaimSeats();
      if (room.claims && room.claims.key === key) {
        // 同一輪:只移除已回應的座位。
        for (const [seat, c] of room.claims.seats) {
          if (!pending.includes(seat)) {
            this.o.clock.clearTimeout(c.timer);
            room.claims.seats.delete(seat);
          }
        }
        return;
      }
      if (room.claims) for (const c of room.claims.seats.values()) this.o.clock.clearTimeout(c.timer);
      room.claims = null;
      // 防禦:待回應卻沒有選項的座位直接代為 pass。
      let moved = false;
      const offers: [Seat, ClaimOptions][] = [];
      for (const seat of pending) {
        const options = g.claimOptions(seat);
        if (options) {
          offers.push([seat, options]);
          continue;
        }
        try {
          g.claim(seat, { type: 'pass' });
        } catch (err) {
          this.o.log(`room ${room.id}: auto-pass failed for seat ${seat}`, err);
        }
        if (g.phase !== 'claim' || g.events.length !== key) {
          moved = true;
          break;
        }
      }
      if (moved) continue;
      if (offers.length === 0) {
        this.o.log(`room ${room.id}: claim phase with nobody to wait for`);
        return;
      }
      const now = this.o.clock.now();
      room.claims = { key, seats: new Map() };
      for (const [seat, options] of offers) {
        room.claims.seats.set(seat, { options, deadline: now + room.config.claimMs, timer: null });
      }
      for (const [seat, options] of offers) {
        this.connAt(room, seat)?.emit('game:claim', { options, timeoutMs: room.config.claimMs });
        this.scheduleClaim(room, seat);
      }
      return;
    }
    this.o.log(`room ${room.id}: pump did not settle`);
  }

  private armTurn(room: Room): void {
    const g = room.game!;
    const key = g.events.length;
    if (room.claims) for (const c of room.claims.seats.values()) this.o.clock.clearTimeout(c.timer);
    room.claims = null;
    if (room.turn && room.turn.key === key && room.turn.seat === g.turnSeat) return;
    if (room.turn) this.o.clock.clearTimeout(room.turn.timer);
    const seat = g.turnSeat;
    room.turn = { key, seat, options: g.turnOptions(), deadline: this.o.clock.now() + room.config.turnMs, timer: null };
    for (const i of SEATS) {
      const n = this.turnNotice(room, i);
      if (n) this.connAt(room, i)?.emit('game:turn', n);
    }
    this.scheduleTurn(room);
  }

  private isAuto(room: Room, seat: Seat): boolean {
    const s = room.seats[seat]!;
    return s.isBot || s.autoPlay;
  }

  private scheduleTurn(room: Room): void {
    const t = room.turn;
    if (!t) return;
    this.o.clock.clearTimeout(t.timer);
    const auto = this.isAuto(room, t.seat);
    const delay = auto ? this.o.botDelayMs : Math.max(0, t.deadline - this.o.clock.now());
    t.timer = this.o.clock.setTimeout(() => {
      if (this.rooms.get(room.id) !== room || room.turn !== t) return;
      this.autoTurn(room, t, !auto);
    }, delay);
  }

  private scheduleClaim(room: Room, seat: Seat): void {
    const claims = room.claims;
    const c = claims?.seats.get(seat);
    if (!claims || !c) return;
    this.o.clock.clearTimeout(c.timer);
    const auto = this.isAuto(room, seat);
    const delay = auto ? this.o.botDelayMs : Math.max(0, c.deadline - this.o.clock.now());
    c.timer = this.o.clock.setTimeout(() => {
      if (this.rooms.get(room.id) !== room || room.claims !== claims || claims.seats.get(seat) !== c) return;
      this.autoClaim(room, seat, c, !auto);
    }, delay);
  }

  /** 座位身分改變(託管切換、離開)後,重排它名下的計時器。 */
  private rearm(room: Room, seat: Seat, resetDeadline = false): void {
    if (room.phase !== 'playing') return;
    const now = this.o.clock.now();
    if (room.turn?.seat === seat) {
      if (resetDeadline) {
        room.turn.deadline = now + room.config.turnMs;
        const n = this.turnNotice(room, seat);
        if (n) this.connAt(room, seat)?.emit('game:turn', n);
      }
      this.scheduleTurn(room);
    }
    const c = room.claims?.seats.get(seat);
    if (c) {
      if (resetDeadline) {
        c.deadline = now + room.config.claimMs;
        const n = this.claimNotice(room, seat);
        if (n) this.connAt(room, seat)?.emit('game:claim', n);
      }
      this.scheduleClaim(room, seat);
    }
  }

  private fallbackDiscard(view: TableState | null, seat: Seat, options: TurnOptions): TurnAction | null {
    if (options.discards.length === 0) return options.canWin ? { type: 'win' } : null;
    const drawn = view?.lastDraw && view.lastDraw.seat === seat ? view.lastDraw.tile : null;
    const tile = drawn !== null && options.discards.includes(drawn) ? drawn : options.discards[options.discards.length - 1];
    return { type: 'discard', tile };
  }

  /** 電腦/託管出牌(timedOut=false),或真人逾時的自動出牌(timedOut=true)。 */
  private autoTurn(room: Room, t: TurnState, timedOut: boolean): void {
    const g = room.game!;
    const seat = t.seat;
    const s = room.seats[seat]!;
    let view: TableState | null = null;
    let action: TurnAction | null = null;
    try {
      view = g.view(seat);
      if (timedOut && t.options.canWin) {
        action = { type: 'win' };
      } else {
        action = this.o.ai.chooseAction(view, t.options, room.config.aiLevel, this.o.rng);
        // 逾時只代為出牌,不替玩家做槓牌這類決定。
        if (timedOut && action.type !== 'discard') action = null;
      }
    } catch (err) {
      this.o.log(`room ${room.id}: ai chooseAction failed`, err);
      action = null;
    }
    const fallback = this.fallbackDiscard(view, seat, t.options);
    let done = false;
    for (const a of [action, fallback]) {
      if (!a) continue;
      try {
        g.act(seat, a);
        done = true;
        break;
      } catch (err) {
        this.o.log(`room ${room.id}: auto action ${JSON.stringify(a)} rejected`, err);
      }
    }
    if (!done) {
      this.o.log(`room ${room.id}: seat ${seat} has no playable auto action`);
      return;
    }
    if (timedOut) {
      s.timeouts += 1;
      if (s.timeouts >= 2 && !s.autoPlay) {
        s.autoPlay = true;
        this.connAt(room, seat)?.emit('game:autoPlay', true);
      }
    }
    this.pump(room);
  }

  private autoClaim(room: Room, seat: Seat, c: ClaimEntry, timedOut: boolean): void {
    const g = room.game!;
    let choice: ClaimChoice = { type: 'pass' };
    if (!timedOut) {
      try {
        choice = this.o.ai.chooseClaim(g.view(seat), c.options, room.config.aiLevel, this.o.rng);
      } catch (err) {
        this.o.log(`room ${room.id}: ai chooseClaim failed`, err);
      }
    }
    try {
      g.claim(seat, choice);
    } catch (err) {
      this.o.log(`room ${room.id}: auto claim ${JSON.stringify(choice)} rejected`, err);
      try {
        g.claim(seat, { type: 'pass' });
      } catch (err2) {
        this.o.log(`room ${room.id}: auto pass rejected`, err2);
        return;
      }
    }
    this.pump(room);
  }

  private finishHand(room: Room): void {
    const g = room.game!;
    this.clearTimers(room);
    const last = g.events[g.events.length - 1];
    const won = last && last.type === 'win';
    const deltas = won ? [...last.deltas] : [0, 0, 0, 0];
    for (const i of SEATS) room.seats[i]!.score += deltas[i] ?? 0;
    const scores = room.seats.map((s) => s!.score);
    room.phase = 'result';

    const record: HandRecord = {
      id: randomUUID(),
      roomId: room.id,
      handNo: room.handNo,
      startedAt: room.startedAt,
      endedAt: this.o.clock.now(),
      start: g.start,
      events: [...g.events],
      result: { type: won ? 'win' : 'draw', deltas, scores },
      players: room.seats.map((s, seat) => ({ seat, name: s!.name, isBot: s!.isBot, userId: s!.userId })),
    };

    // 下一局的莊家:莊家胡或流局則連莊,否則輪莊;四家都當過莊換圈風。
    if (!won || last.seat === room.dealer) {
      room.dealerStreak += 1;
    } else {
      room.dealer = nextSeat(room.dealer);
      room.dealerStreak = 0;
      room.dealerPasses += 1;
      if (room.dealerPasses % 4 === 0) room.roundWind = ((room.roundWind + 1) % 4) as Wind;
    }

    for (const seat of SEATS) this.connAt(room, seat)?.emit('game:end', { deltas, scores });
    this.broadcastState(room);

    const p: Promise<void> = this.o.store
      .saveHand(record)
      .catch((err) => this.o.log(`room ${room.id}: failed to save hand ${room.handNo}`, err))
      .finally(() => this.saves.delete(p));
    this.saves.add(p);
  }

  // ---------------------------------------------------------------- 玩家動作

  action(conn: Conn, raw: unknown): void {
    const p = turnActionSchema.safeParse(raw);
    if (!p.success) return conn.emit('room:error', ERR.invalid);
    const at = this.locate(conn);
    if (!at) return;
    const { room, seat } = at;
    const g = room.game;
    if (!g || room.phase !== 'playing') return conn.emit('room:error', ERR.notPlaying);
    const t = room.turn;
    if (g.phase !== 'turn' || g.turnSeat !== seat || !t || t.seat !== seat) return conn.emit('room:error', ERR.notYourTurn);
    const a = p.data as TurnAction;
    const offered =
      a.type === 'win'
        ? t.options.canWin
        : a.type === 'discard'
          ? t.options.discards.includes(a.tile)
          : a.type === 'concealedKong'
            ? t.options.concealedKongs.includes(a.tile)
            : t.options.addedKongs.includes(a.tile);
    if (!offered) return conn.emit('room:error', ERR.notOffered);
    try {
      g.act(seat, a);
    } catch (err) {
      if (!(err instanceof IllegalMoveError)) this.o.log(`room ${room.id}: act threw`, err);
      return conn.emit('room:error', ERR.illegal);
    }
    room.seats[seat]!.timeouts = 0;
    this.pump(room);
  }

  claim(conn: Conn, raw: unknown): void {
    const p = claimChoiceSchema.safeParse(raw);
    if (!p.success) return conn.emit('room:error', ERR.invalid);
    const at = this.locate(conn);
    if (!at) return;
    const { room, seat } = at;
    const g = room.game;
    // 回應晚到是正常競態:別家搶先胡/碰,這一輪(甚至整局)已經裁決完了。
    // 這時玩家沒有做錯事,安靜忽略,不要跳錯誤訊息。
    if (!g || room.phase !== 'playing') return;
    const c = room.claims?.seats.get(seat);
    if (g.phase !== 'claim' || !c) return;
    const ch = p.data as ClaimChoice;
    const o = c.options;
    const offered =
      ch.type === 'pass'
        ? true
        : ch.type === 'win'
          ? o.canWin
          : ch.type === 'pong'
            ? o.canPong
            : ch.type === 'kong'
              ? o.canKong
              : o.chi.some((x) => x[0] === ch.tiles[0] && x[1] === ch.tiles[1]);
    if (!offered) return conn.emit('room:error', ERR.notOffered);
    try {
      g.claim(seat, ch);
    } catch (err) {
      if (!(err instanceof IllegalMoveError)) this.o.log(`room ${room.id}: claim threw`, err);
      return conn.emit('room:error', ERR.illegal);
    }
    room.seats[seat]!.timeouts = 0;
    this.pump(room);
  }

  autoPlay(conn: Conn, raw: unknown): void {
    if (typeof raw !== 'boolean') return conn.emit('room:error', ERR.invalid);
    const at = this.locate(conn);
    if (!at) return;
    if (at.room.phase !== 'playing') return conn.emit('room:error', ERR.notPlaying);
    this.setAutoPlay(at.room, at.seat, raw);
  }

  private setAutoPlay(room: Room, seat: Seat, on: boolean): void {
    const s = room.seats[seat]!;
    if (s.isBot) return;
    const changed = s.autoPlay !== on;
    s.autoPlay = on;
    s.timeouts = 0;
    this.connAt(room, seat)?.emit('game:autoPlay', on);
    if (changed) this.rearm(room, seat, !on);
  }

  // ---------------------------------------------------------------- 工具

  private locate(conn: Conn): { room: Room; seat: Seat } | null {
    const room = this.userRoom.get(conn.userId);
    const seat = room ? this.seatOf(room, conn.userId) : null;
    if (!room || seat === null) {
      conn.emit('room:error', ERR.notInRoom);
      return null;
    }
    return { room, seat };
  }

  /** ack 是客戶端給的,不一定是函式;失敗時沒有 ack 就改送 room:error。 */
  private replier<T>(conn: Conn, ack: unknown): (r: Ack<T>) => void {
    let used = false;
    return (r) => {
      if (used) return;
      used = true;
      if (typeof ack === 'function') {
        try {
          (ack as (r: Ack<T>) => void)(r);
        } catch (err) {
          this.o.log('ack failed', err);
        }
      } else if (!r.ok) {
        conn.emit('room:error', r.error);
      }
    };
  }
}
