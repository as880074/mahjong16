import { applyEvent, createTable, replay } from '@mj/rules';
import type { AiLevel, ClaimChoice, GameEvent, MeldType, Seat, TableState, TurnAction } from '@mj/rules';
import type { Ack, ClaimNotice, GameSnapshot, GuestInfo, HandEnd, RoomConfig, RoomState, TurnNotice } from '@mj/protocol';
import type { ConnStatus, ServerEventName, ServerPayload, Transport, TransportListener } from './transport';

/**
 * 客戶端牌局 store。純邏輯、不碰 DOM(可在 node 環境測試);
 * React 端用 useSyncExternalStore(store.subscribe, store.getState) 接。
 *
 * 每次狀態變動都產生「新的」state 物件;table 也是每次套用事件後換新物件,
 * 這樣 React 與 3D 場景才看得出變化。
 */

export interface TimedTurn extends TurnNotice {
  /** 逾時的絕對時間(與 timers.now() 同一個時鐘)。 */
  deadline: number;
}
export interface TimedClaim extends ClaimNotice {
  deadline: number;
}

export interface Toast {
  id: number;
  text: string;
  kind: 'error' | 'info';
}

export interface GameState {
  conn: ConnStatus;
  guest: GuestInfo | null;
  room: RoomState | null;
  /** 自己座位視角的牌桌;沒有牌局時為 null。 */
  table: TableState | null;
  /** false:這次的 table 是快照重建的,畫面直接跳到定位、不播動畫。 */
  animate: boolean;
  turn: TimedTurn | null;
  claim: TimedClaim | null;
  autoPlay: boolean;
  handEnd: HandEnd | null;
  /** 已送出、還在等伺服器回應的動作;有值時介面要鎖住輸入。 */
  pending: 'action' | 'claim' | null;
  /** 大廳請求進行中。 */
  busy: 'practice' | 'create' | 'join' | 'start' | null;
  /** 已按「再來一局」,等其他人。 */
  rematchRequested: boolean;
  toast: Toast | null;
  /** 伺服器預告重啟中。 */
  restarting: boolean;
  /** 加入房間失敗(例如連結的房號不存在)。 */
  joinError: { roomId: string; message: string; fromLink: boolean } | null;
}

/** 給音效與提示字用的即時事件(快照重建不會發)。 */
export type Fx =
  | { type: 'deal' }
  | { type: 'draw'; seat: Seat; self: boolean }
  | { type: 'discard'; seat: Seat; self: boolean }
  | { type: 'flower'; seat: Seat; self: boolean }
  | { type: 'meld'; seat: Seat; self: boolean; meld: MeldType }
  | { type: 'win'; seat: Seat; self: boolean; selfDraw: boolean }
  | { type: 'drawGame' };

export interface Timers {
  now(): number;
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface StoreOptions {
  timers?: Timers;
  /**
   * 事件之間的節奏(毫秒):回傳套用這筆事件後要停多久才套下一筆,
   * 讓場景有時間播動畫。預設不停(同步套完整批)。
   */
  pace?: ((e: GameEvent) => number) | null;
}

export const defaultPace = (e: GameEvent): number => {
  switch (e.type) {
    case 'deal':
      return 900;
    case 'flower':
      return 260;
    case 'draw':
      return e.tail ? 220 : 120;
    case 'discard':
      return 220;
    case 'meld':
      return 420;
    default:
      return 0;
  }
};

const realTimers: Timers = {
  now: () => Date.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

type QueueItem =
  | { k: 'event'; e: GameEvent }
  | { k: 'turn'; turn: TimedTurn }
  | { k: 'claim'; claim: TimedClaim }
  | { k: 'end'; end: HandEnd };

const PENDING_TIMEOUT_MS = 5000;
const ACK_TIMEOUT_MS = 8000;
const SYNC_TIMEOUT_MS = 3000;
const AUTOJOIN_DELAY_MS = 400;

const initialState: GameState = {
  conn: 'idle',
  guest: null,
  room: null,
  table: null,
  animate: true,
  turn: null,
  claim: null,
  autoPlay: false,
  handEnd: null,
  pending: null,
  busy: null,
  rematchRequested: false,
  toast: null,
  restarting: false,
  joinError: null,
};

export class GameStore {
  private state: GameState = initialState;
  private readonly listeners = new Set<() => void>();
  private readonly fxListeners = new Set<(fx: Fx) => void>();
  private readonly timers: Timers;
  private pace: ((e: GameEvent) => number) | null;

  private queue: QueueItem[] = [];
  private queuedEvents = 0;
  private nextAt = 0;
  private drainTimer: unknown = null;
  private resyncing = false;

  private toastId = 0;
  private pendingTimer: unknown = null;
  private busyTimer: unknown = null;
  private syncTimer: unknown = null;
  private autoJoinTimer: unknown = null;
  private autoJoin: string | null = null;
  private started = false;
  /** 這次開啟頁面後,玩家是否自己開了託管(用來分辨伺服器因斷線代開的託管)。 */
  private wantAutoPlay = false;

  constructor(
    private readonly transport: Transport,
    opts: StoreOptions = {},
  ) {
    this.timers = opts.timers ?? realTimers;
    this.pace = opts.pace ?? null;
  }

  // ---------- React 介面 ----------
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): GameState => this.state;

  onFx(fn: (fx: Fx) => void): () => void {
    this.fxListeners.add(fn);
    return () => this.fxListeners.delete(fn);
  }

  /** 開關事件節奏(prefers-reduced-motion 時關掉)。 */
  setPace(pace: ((e: GameEvent) => number) | null): void {
    this.pace = pace;
  }

  /** 連上線後自動加入這個房號(分享連結 ?room=1234)。要在 start() 前呼叫。 */
  setAutoJoin(roomId: string | null): void {
    this.autoJoin = roomId;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const listener: TransportListener = {
      status: (s) => this.onStatus(s),
      guest: (g) => this.set({ guest: g }),
      event: (name, payload) => this.onServerEvent(name, payload),
    };
    this.transport.open(listener);
  }

  stop(): void {
    this.started = false;
    this.transport.close();
    for (const t of [this.drainTimer, this.pendingTimer, this.busyTimer, this.syncTimer, this.autoJoinTimer]) {
      if (t !== null) this.timers.clear(t);
    }
    this.drainTimer = this.pendingTimer = this.busyTimer = this.syncTimer = this.autoJoinTimer = null;
  }

  get selfSeat(): Seat {
    return this.state.room?.yourSeat ?? this.state.table?.self ?? 0;
  }

  // ---------- 送出 ----------
  practice(aiLevel: AiLevel): void {
    if (!this.lobbyReady('practice')) return;
    this.transport.send('room:practice', { aiLevel }, (r) => {
      const room = this.onRoomAck(r);
      // 練習桌若沒有自動開打,就替玩家按開打(伺服器已開打時拒絕也無妨)。
      if (room && room.practice && room.phase === 'lobby') this.transport.send('room:start', () => {});
    });
  }

  createRoom(config: Partial<RoomConfig> = {}): void {
    if (!this.lobbyReady('create')) return;
    this.transport.send('room:create', config, (r) => this.onRoomAck(r));
  }

  joinRoom(roomId: string, fromLink = false): void {
    if (!/^\d{4}$/.test(roomId)) {
      this.set({ joinError: { roomId, message: '房號是 4 位數字', fromLink } });
      return;
    }
    if (!this.lobbyReady('join')) return;
    this.set({ joinError: null });
    this.transport.send('room:join', roomId, (r) => {
      this.clearBusy();
      if (r.ok) this.acceptRoom(r.value);
      else this.set({ joinError: { roomId, message: r.error, fromLink } });
    });
  }

  clearJoinError(): void {
    if (this.state.joinError) this.set({ joinError: null });
  }

  leave(): void {
    if (this.state.room) this.transport.send('room:leave');
    this.resetQueue();
    this.setPending(null);
    this.set({
      room: null,
      table: null,
      turn: null,
      claim: null,
      handEnd: null,
      autoPlay: false,
      rematchRequested: false,
      joinError: null,
    });
  }

  setReady(ready: boolean): void {
    if (this.online()) this.transport.send('room:ready', ready);
  }

  startGame(): void {
    if (!this.lobbyReady('start')) return;
    this.transport.send('room:start', (r) => {
      this.clearBusy();
      if (!r.ok) this.toast(r.error, 'error');
    });
  }

  rematch(): void {
    if (!this.online() || this.state.rematchRequested) return;
    this.transport.send('room:rematch');
    this.set({ rematchRequested: true });
  }

  /** 自己回合的動作。回傳是否真的送出。 */
  act(action: TurnAction): boolean {
    const { turn, pending } = this.state;
    if (pending || !turn || !turn.options || turn.seat !== this.selfSeat || !this.online()) return false;
    this.transport.send('game:action', action);
    this.setPending('action');
    return true;
  }

  /** 對棄牌的回應。回傳是否真的送出。 */
  claim(choice: ClaimChoice): boolean {
    const { claim, pending } = this.state;
    if (pending || !claim || !this.online()) return false;
    this.transport.send('game:claim', choice);
    this.setPending('claim');
    return true;
  }

  setAutoPlay(on: boolean): void {
    if (!this.online()) return;
    this.wantAutoPlay = on;
    this.transport.send('game:autoPlay', on);
    // 樂觀更新;伺服器會回 'game:autoPlay' 為準。
    this.set({ autoPlay: on });
  }

  dismissToast(id?: number): void {
    if (this.state.toast && (id === undefined || this.state.toast.id === id)) this.set({ toast: null });
  }

  // ---------- 內部:狀態 ----------
  private set(patch: Partial<GameState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of [...this.listeners]) fn();
  }

  private toast(text: string, kind: Toast['kind']): void {
    this.set({ toast: { id: ++this.toastId, text, kind } });
  }

  private online(): boolean {
    if (this.state.conn === 'online') return true;
    this.toast('尚未連上伺服器,請稍候', 'error');
    return false;
  }

  private lobbyReady(kind: NonNullable<GameState['busy']>): boolean {
    if (this.state.busy || !this.online()) return false;
    this.set({ busy: kind });
    if (this.busyTimer !== null) this.timers.clear(this.busyTimer);
    this.busyTimer = this.timers.set(() => {
      this.busyTimer = null;
      if (this.state.busy) {
        this.set({ busy: null });
        this.toast('伺服器沒有回應,請再試一次', 'error');
      }
    }, ACK_TIMEOUT_MS);
    return true;
  }

  private clearBusy(): void {
    if (this.busyTimer !== null) this.timers.clear(this.busyTimer);
    this.busyTimer = null;
    if (this.state.busy) this.set({ busy: null });
  }

  private onRoomAck(r: Ack<RoomState>): RoomState | null {
    this.clearBusy();
    if (r.ok) {
      this.acceptRoom(r.value);
      return r.value;
    }
    this.toast(r.error, 'error');
    return null;
  }

  private setPending(pending: GameState['pending']): void {
    if (this.pendingTimer !== null) this.timers.clear(this.pendingTimer);
    this.pendingTimer = null;
    if (pending) {
      // 保險:伺服器遲遲沒有回應就解鎖,讓玩家可以再按一次。
      this.pendingTimer = this.timers.set(() => {
        this.pendingTimer = null;
        if (this.state.pending) this.set({ pending: null });
      }, PENDING_TIMEOUT_MS);
    }
    if (this.state.pending !== pending) this.set({ pending });
  }

  // ---------- 內部:連線狀態 ----------
  private onStatus(conn: ConnStatus): void {
    const was = this.state.conn;
    if (conn === was) return;
    this.set({ conn });
    if (conn !== 'online') {
      this.setPending(null);
      this.clearBusy();
      return;
    }
    this.resyncing = false;
    if (this.state.restarting) this.set({ restarting: false });

    if (this.state.room) {
      // 重連後伺服器應該重送快照;等不到表示牌桌已不存在。
      this.clearSyncTimer();
      this.syncTimer = this.timers.set(() => {
        this.syncTimer = null;
        if (!this.state.room) return;
        this.resetQueue();
        this.set({ room: null, table: null, turn: null, claim: null, handEnd: null, rematchRequested: false });
        this.toast('牌桌已經結束,回到大廳', 'info');
      }, SYNC_TIMEOUT_MS);
    } else if (this.autoJoin) {
      // 稍等一下:若伺服器送來快照(本來就在某桌),就不必再加入。
      const roomId = this.autoJoin;
      this.autoJoin = null;
      this.autoJoinTimer = this.timers.set(() => {
        this.autoJoinTimer = null;
        if (!this.state.room && this.state.conn === 'online') this.joinRoom(roomId, true);
      }, AUTOJOIN_DELAY_MS);
    }
  }

  private clearSyncTimer(): void {
    if (this.syncTimer !== null) this.timers.clear(this.syncTimer);
    this.syncTimer = null;
  }

  private requestResync(): void {
    if (this.resyncing) return;
    this.resyncing = true;
    this.resetQueue();
    this.transport.resync();
  }

  // ---------- 內部:伺服器訊息 ----------
  private onServerEvent<E extends ServerEventName>(name: E, payload: ServerPayload<E>): void {
    switch (name) {
      case 'room:state':
        this.acceptRoom(payload as RoomState);
        break;
      case 'game:start': {
        const room = this.state.room;
        if (!room) {
          this.requestResync();
          break;
        }
        this.resetQueue();
        this.setPending(null);
        this.set({
          table: createTable(payload as ServerPayload<'game:start'>, room.yourSeat),
          animate: true,
          turn: null,
          claim: null,
          handEnd: null,
          rematchRequested: false,
        });
        break;
      }
      case 'game:events':
        this.onEvents(payload as ServerPayload<'game:events'>);
        break;
      case 'game:turn': {
        if (this.resyncing) break;
        const n = payload as TurnNotice;
        this.enqueue({ k: 'turn', turn: { ...n, deadline: this.timers.now() + n.timeoutMs } });
        break;
      }
      case 'game:claim': {
        if (this.resyncing) break;
        const n = payload as ClaimNotice;
        this.enqueue({ k: 'claim', claim: { ...n, deadline: this.timers.now() + n.timeoutMs } });
        break;
      }
      case 'game:end':
        if (this.resyncing) break;
        this.enqueue({ k: 'end', end: payload as HandEnd });
        break;
      case 'game:snapshot':
        this.onSnapshot(payload as GameSnapshot);
        break;
      case 'game:autoPlay':
        // 伺服器的確認;連續逾時被代開託管時也會收到 true。
        if (!payload) this.wantAutoPlay = false;
        this.set({ autoPlay: payload as boolean });
        break;
      case 'room:error':
        // 動作被拒:解除鎖定,玩家可以重新操作。
        this.clearBusy();
        this.setPending(null);
        this.toast(String(payload), 'error');
        break;
      case 'server:restarting':
        this.set({ restarting: true });
        this.toast('伺服器即將更新,稍後會自動重新連線', 'info');
        break;
    }
  }

  private acceptRoom(room: RoomState): void {
    this.clearSyncTimer();
    this.autoJoin = null;
    if (room.phase === 'lobby') {
      this.resetQueue();
      this.set({ room, table: null, turn: null, claim: null, handEnd: null, rematchRequested: false, joinError: null });
    } else {
      this.set({ room, joinError: null });
    }
  }

  private onSnapshot(s: GameSnapshot): void {
    this.clearSyncTimer();
    this.autoJoin = null;
    this.resyncing = false;
    this.resetQueue();
    this.setPending(null);
    const now = this.timers.now();
    let table: TableState | null = null;
    if (s.start) {
      try {
        table = replay(s.start, s.events, s.room.yourSeat);
      } catch {
        table = null;
        this.toast('牌局資料不一致,請重新整理', 'error');
      }
    }
    this.set({
      room: s.room,
      table,
      animate: false,
      turn: s.turn ? { ...s.turn, deadline: now + s.turn.timeoutMs } : null,
      claim: s.claim ? { ...s.claim, deadline: now + s.claim.timeoutMs } : null,
      autoPlay: s.autoPlay,
      handEnd: null,
      joinError: null,
    });
    // 斷線時伺服器會代開託管,而且重連後不會自己關。玩家沒有自己開的話,
    // 回到牌桌就替他關掉(伺服器會回 'game:autoPlay' 並重送回合提示)。
    if (s.autoPlay && !this.wantAutoPlay && table?.phase === 'playing') {
      this.transport.send('game:autoPlay', false);
    }
  }

  private onEvents(batch: { seq: number; events: GameEvent[] }): void {
    if (this.resyncing) return;
    const table = this.state.table;
    if (!table) {
      this.requestResync();
      return;
    }
    const expected = table.eventCount + this.queuedEvents;
    if (batch.seq > expected) {
      // 中間掉了事件:重連拿快照。
      this.requestResync();
      return;
    }
    // 重複送達的部分略過。
    const fresh = batch.events.slice(expected - batch.seq);
    if (fresh.length === 0) return;
    for (const e of fresh) this.queue.push({ k: 'event', e });
    this.queuedEvents += fresh.length;
    this.drain();
  }

  // ---------- 內部:佇列 ----------
  private enqueue(item: QueueItem): void {
    this.queue.push(item);
    this.drain();
  }

  private resetQueue(): void {
    this.queue = [];
    this.queuedEvents = 0;
    this.nextAt = 0;
    if (this.drainTimer !== null) this.timers.clear(this.drainTimer);
    this.drainTimer = null;
  }

  private drain(): void {
    if (this.drainTimer !== null) return;
    const patch: Partial<GameState> = {};
    const fx: Fx[] = [];
    let table: TableState | null = null;
    let failed = false;

    while (this.queue.length > 0) {
      const wait = this.pace ? this.nextAt - this.timers.now() : 0;
      if (wait > 0) {
        this.drainTimer = this.timers.set(() => {
          this.drainTimer = null;
          this.drain();
        }, wait);
        break;
      }
      const item = this.queue.shift()!;
      if (item.k === 'event') {
        this.queuedEvents -= 1;
        if (!table) {
          const cur = this.state.table;
          if (!cur) {
            failed = true;
            break;
          }
          table = structuredClone(cur);
        }
        try {
          applyEvent(table, item.e);
        } catch {
          failed = true;
          break;
        }
        this.afterEvent(item.e, table, patch, fx);
        if (this.pace) this.nextAt = this.timers.now() + this.pace(item.e);
      } else if (item.k === 'turn') {
        patch.turn = item.turn;
        patch.claim = null;
        patch.pending = null;
      } else if (item.k === 'claim') {
        patch.claim = item.claim;
        patch.pending = null;
      } else {
        patch.handEnd = item.end;
      }
    }

    if (failed) {
      this.requestResync();
      return;
    }
    if (table) {
      patch.table = table;
      patch.animate = true;
    }
    if (patch.pending === null) {
      if (this.pendingTimer !== null) this.timers.clear(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (Object.keys(patch).length > 0) this.set(patch);
    for (const f of fx) for (const fn of [...this.fxListeners]) fn(f);
  }

  /** 套用一筆事件後,整理提示與待送狀態。 */
  private afterEvent(e: GameEvent, table: TableState, patch: Partial<GameState>, fx: Fx[]): void {
    const self = table.self;
    // 任何新事件都代表先前的棄牌回應視窗已經結束、送出的動作已有結果。
    patch.claim = null;
    patch.pending = null;
    const turn = 'turn' in patch ? patch.turn : this.state.turn;
    if (turn) {
      const acted = e.type === 'discard' || e.type === 'meld' || e.type === 'win' || e.type === 'drawGame';
      const moved = e.type === 'draw' && e.seat !== turn.seat;
      if (acted || moved) patch.turn = null;
    }
    switch (e.type) {
      case 'deal':
        fx.push({ type: 'deal' });
        break;
      case 'draw':
      case 'discard':
      case 'flower':
        fx.push({ type: e.type, seat: e.seat, self: e.seat === self });
        break;
      case 'meld':
        fx.push({ type: 'meld', seat: e.seat, self: e.seat === self, meld: e.meld.type });
        break;
      case 'win':
        fx.push({ type: 'win', seat: e.seat, self: e.seat === self, selfDraw: e.from === null });
        break;
      case 'drawGame':
        fx.push({ type: 'drawGame' });
        break;
    }
  }
}
