/** 測試共用工具(不是測試檔)。 */
import { io as ioClient } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type {
  Ack,
  ClaimNotice,
  ClientToServerEvents,
  GameSnapshot,
  HandEnd,
  RoomState,
  ServerToClientEvents,
  TurnNotice,
} from '@mj/protocol';
import {
  Game,
  IllegalMoveError,
  applyEvent,
  chooseAction,
  chooseClaim,
  createTable,
  fullWall,
  isFlower,
  nextSeat,
  replay,
  seededRng,
  shuffle,
  sortTiles,
  viewEvent,
} from '@mj/rules';
import type {
  ClaimChoice,
  ClaimOptions,
  GameEvent,
  GameOptions,
  GameStart,
  Seat,
  TableState,
  Tile,
  TurnAction,
  TurnOptions,
} from '@mj/rules';
import { createServer } from './app';
import type { MjServer, ServerOptions } from './app';
import type { AiFns, Conn, GameLike } from './rooms';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function waitFor(cond: () => boolean, what = 'condition', timeoutMs = 10000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(2);
  }
}

/** 規則引擎 / 電腦對手是否已經實作(另一條線平行開發中)。 */
export function gameImplemented(): boolean {
  try {
    new Game({ dealer: 0, roundWind: 0, dealerStreak: 0, rng: seededRng(1), base: 100, perTai: 30 });
    return true;
  } catch (e) {
    return !(e instanceof Error && e.message === 'not implemented');
  }
}

export function aiImplemented(): boolean {
  try {
    const g = new Game({ dealer: 0, roundWind: 0, dealerStreak: 0, rng: seededRng(1), base: 100, perTai: 30 });
    if (g.phase !== 'turn') return true;
    chooseAction(g.view(g.turnSeat), g.turnOptions(), 'novice', seededRng(2));
    return true;
  } catch (e) {
    return !(e instanceof Error && e.message === 'not implemented');
  }
}

/** 最陽春的電腦:能胡就胡,否則打第一張;別家的牌只胡不吃碰。 */
export const simpleAi: AiFns = {
  chooseAction: (_v, o) => (o.canWin ? { type: 'win' } : { type: 'discard', tile: o.discards[0] }),
  chooseClaim: (_v, o) => (o.canWin ? { type: 'win' } : { type: 'pass' }),
};

/** 真的電腦對手已實作就用真的,否則退回 simpleAi。 */
export const testAi = (): AiFns => (aiImplemented() ? { chooseAction, chooseClaim } : simpleAi);

// ------------------------------------------------------------------ 伺服器/連線

export interface Harness {
  srv: MjServer;
  port: number;
  url: string;
  logs: string[];
  stop(): Promise<void>;
}

export async function startServer(opts: ServerOptions = {}): Promise<Harness> {
  const logs: string[] = [];
  const srv = createServer({
    botDelayMs: 0,
    webDist: null,
    log: (m, e) => logs.push(`${m} ${e instanceof Error ? e.stack : (e ?? '')}`),
    ...opts,
  });
  const port = await srv.listen(0, '127.0.0.1');
  const sockets: ClientSocket[] = [];
  const h: Harness & { sockets: ClientSocket[] } = {
    srv,
    port,
    url: `http://127.0.0.1:${port}`,
    logs,
    sockets,
    stop: async () => {
      for (const s of sockets) s.disconnect();
      await srv.close();
    },
  };
  return h;
}

export interface Guest {
  id: string;
  name: string;
  cookie: string;
}

export async function newGuest(h: Harness): Promise<Guest> {
  const res = await fetch(`${h.url}/api/guest/bootstrap`, { method: 'POST' });
  const body = (await res.json()) as { id: string; name: string };
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
  return { ...body, cookie };
}

export async function getTicket(h: Harness, g: Guest): Promise<string> {
  const res = await fetch(`${h.url}/api/socket-ticket`, { method: 'POST', headers: { cookie: g.cookie } });
  if (res.status !== 200) throw new Error(`ticket request failed: ${res.status}`);
  return ((await res.json()) as { ticket: string }).ticket;
}

/** 以指定的 auth 連線;成功回傳 socket,被拒則丟錯。 */
export function rawConnect(h: Harness, auth: unknown, onCreate?: (s: ClientSocket) => void): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const s: ClientSocket = ioClient(h.url, {
      path: '/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      auth: auth as Record<string, unknown>,
    });
    (h as Harness & { sockets: ClientSocket[] }).sockets.push(s);
    // 監聽要在連上之前掛好:伺服器連線當下就可能送 game:snapshot。
    onCreate?.(s);
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => {
      s.close();
      reject(err);
    });
  });
}

type Policy = {
  /** 回傳 null = 這一手先不動。 */
  turn(c: TestClient, o: TurnOptions): TurnAction | null;
  claim(c: TestClient, o: ClaimOptions): ClaimChoice;
};

/** 只從伺服器給的選項裡挑合法動作。 */
export function randomPolicy(seed: number, opts: { kongs?: boolean } = {}): Policy {
  const rng = seededRng(seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rng() * xs.length)];
  return {
    turn: (_c, o) => {
      if (o.canWin) return { type: 'win' };
      if (opts.kongs && o.concealedKongs.length) return { type: 'concealedKong', tile: o.concealedKongs[0] };
      if (opts.kongs && o.addedKongs.length) return { type: 'addedKong', tile: o.addedKongs[0] };
      return { type: 'discard', tile: pick(o.discards) };
    },
    claim: (_c, o) => {
      if (o.canWin) return { type: 'win' };
      if (rng() < 0.5) {
        if (o.canKong && opts.kongs) return { type: 'kong' };
        if (o.canPong) return { type: 'pong' };
        if (o.chi.length) return { type: 'chi', tiles: pick(o.chi) };
      }
      return { type: 'pass' };
    },
  };
}

/** 模擬前端:照協定套用事件、核對序號,並可自動出牌。 */
export class TestClient {
  room: RoomState | null = null;
  start: GameStart | null = null;
  events: GameEvent[] = [];
  table: TableState | null = null;
  turn: TurnNotice | null = null;
  claim: ClaimNotice | null = null;
  autoPlay: boolean | null = null;
  errors: string[] = [];
  ends: HandEnd[] = [];
  starts: GameStart[] = [];
  snapshots: GameSnapshot[] = [];
  seqErrors: string[] = [];
  restarting = false;
  disconnected = false;
  /** 收到的每一個封包(原樣)。 */
  packets: { ev: string; args: unknown[] }[] = [];
  policy: Policy | null = null;

  constructor(
    readonly socket: ClientSocket,
    readonly guest: Guest,
  ) {
    socket.onAny((ev: string, ...args: unknown[]) => this.packets.push({ ev, args: structuredClone(args) }));
    socket.on('disconnect', () => (this.disconnected = true));
    socket.on('room:state', (r) => (this.room = r));
    socket.on('room:error', (m) => this.errors.push(m));
    socket.on('server:restarting', () => (this.restarting = true));
    socket.on('game:autoPlay', (on) => (this.autoPlay = on));
    socket.on('game:start', (s) => {
      this.start = s;
      this.starts.push(s);
      this.events = [];
      this.turn = null;
      this.claim = null;
      this.table = createTable(s, this.seat);
    });
    socket.on('game:events', (b) => {
      if (b.seq !== this.events.length) this.seqErrors.push(`expected seq ${this.events.length}, got ${b.seq}`);
      for (const e of b.events) {
        this.events.push(e);
        try {
          applyEvent(this.table!, e);
        } catch (err) {
          this.seqErrors.push(`applyEvent failed: ${(err as Error).message}`);
        }
      }
      this.claim = null;
      // 事件之後若還是我的回合,伺服器會再送 game:turn。
      this.turn = null;
    });
    socket.on('game:turn', (n) => {
      this.turn = n;
      this.claim = null;
      if (this.policy && n.options && n.seat === this.seat) {
        const a = this.policy.turn(this, n.options);
        if (a) socket.emit('game:action', a);
      }
    });
    socket.on('game:claim', (n) => {
      this.claim = n;
      if (this.policy) socket.emit('game:claim', this.policy.claim(this, n.options));
    });
    socket.on('game:end', (e) => this.ends.push(e));
    socket.on('game:snapshot', (s) => {
      this.snapshots.push(s);
      this.room = s.room;
      this.start = s.start;
      this.events = [...s.events];
      this.table = s.start ? replay(s.start, s.events, s.room.yourSeat) : null;
      this.turn = s.turn;
      this.claim = s.claim;
      this.autoPlay = s.autoPlay;
    });
  }

  get seat(): Seat {
    return this.room!.yourSeat;
  }

  /** 開始自動出牌;若此刻正輪到自己也立刻處理。 */
  play(policy: Policy): void {
    this.policy = policy;
    if (this.turn?.options && this.turn.seat === this.seat) {
      const a = policy.turn(this, this.turn.options);
      if (a) this.socket.emit('game:action', a);
    } else if (this.claim) {
      this.socket.emit('game:claim', policy.claim(this, this.claim.options));
    }
  }

  practice(aiLevel: 'novice' | 'standard' = 'novice'): Promise<Ack<RoomState>> {
    return new Promise((r) => this.socket.emit('room:practice', { aiLevel }, r));
  }
  create(cfg: Partial<RoomState['config']> = {}): Promise<Ack<RoomState>> {
    return new Promise((r) => this.socket.emit('room:create', cfg, r));
  }
  join(id: string): Promise<Ack<RoomState>> {
    return new Promise((r) => this.socket.emit('room:join', id, r));
  }
  startGame(): Promise<Ack<null>> {
    return new Promise((r) => this.socket.emit('room:start', r));
  }
}

export async function connectClient(h: Harness, guest?: Guest): Promise<TestClient> {
  const g = guest ?? (await newGuest(h));
  let client!: TestClient;
  await rawConnect(h, { ticket: await getTicket(h, g) }, (s) => (client = new TestClient(s, g)));
  return client;
}

// ------------------------------------------------------------------ 假連線(不經網路)

export class FakeConn implements Conn {
  sent: { ev: string; args: any[] }[] = [];
  kicked = false;
  constructor(
    readonly userId: string,
    readonly name = `玩家${userId}`,
  ) {}
  emit(ev: string, ...args: any[]): void {
    this.sent.push({ ev, args: structuredClone(args) });
  }
  kick(): void {
    this.kicked = true;
  }
  of(ev: string): any[] {
    return this.sent.filter((s) => s.ev === ev).map((s) => s.args[0]);
  }
  last(ev: string): any {
    const xs = this.of(ev);
    return xs[xs.length - 1];
  }
  /** 這條連線收到的所有牌局事件(依序)。 */
  gameEvents(): GameEvent[] {
    return this.of('game:events').flatMap((b) => b.events as GameEvent[]);
  }
  clear(): void {
    this.sent = [];
  }
}

// ------------------------------------------------------------------ 假牌局

export interface FakeGameScript {
  /** 這個座位第一次輪到時可以自摸。 */
  winner?: Seat | null;
  /** 每次別家打牌後,這個座位會被問要不要(只能 pass)。 */
  claimSeat?: Seat | null;
  /** 摸幾張後流局。 */
  maxDraws?: number;
}

/**
 * 極簡的假 Game:發牌、輪流摸打、可選的「只能過」回應階段、指定贏家或流局。
 * 不判斷胡牌,只用來測伺服器的流程與計時。事件可被 replay() 正常套用。
 */
export class FakeGame implements GameLike {
  readonly start: GameStart;
  readonly events: GameEvent[] = [];
  phase: 'turn' | 'claim' | 'ended' = 'turn';
  turnSeat: Seat;
  private wall: Tile[];
  private hands: Tile[][] = [[], [], [], []];
  private draws = 0;
  private pending: { seat: Seat; from: Seat; tile: Tile } | null = null;

  constructor(
    readonly opts: GameOptions,
    private script: FakeGameScript = {},
  ) {
    this.start = { dealer: opts.dealer, roundWind: opts.roundWind, dealerStreak: opts.dealerStreak, dice: [1, 2, 3] };
    this.wall = shuffle(
      fullWall().filter((t) => !isFlower(t)),
      opts.rng,
    );
    for (const s of [0, 1, 2, 3]) this.hands[s] = sortTiles(this.wall.splice(0, 16));
    this.events.push({ type: 'deal', hands: this.hands.map((h) => [...h]) });
    this.turnSeat = opts.dealer;
    this.draw(opts.dealer);
  }

  private draw(seat: Seat): void {
    if (this.draws >= (this.script.maxDraws ?? 12)) {
      this.events.push({ type: 'drawGame', hands: this.hands.map((h) => [...h]) });
      this.phase = 'ended';
      return;
    }
    this.draws++;
    const tile = this.wall.shift()!;
    this.hands[seat].push(tile);
    sortTiles(this.hands[seat]);
    this.events.push({ type: 'draw', seat, tile, tail: false });
    this.turnSeat = seat;
    this.phase = 'turn';
  }

  turnOptions(): TurnOptions {
    if (this.phase !== 'turn') throw new IllegalMoveError('not in turn phase');
    return {
      discards: [...new Set(this.hands[this.turnSeat])],
      concealedKongs: [],
      addedKongs: [],
      canWin: this.script.winner === this.turnSeat,
    };
  }
  pendingClaimSeats(): Seat[] {
    return this.phase === 'claim' && this.pending ? [this.pending.seat] : [];
  }
  claimOptions(seat: Seat): ClaimOptions | null {
    const p = this.pending;
    if (this.phase !== 'claim' || !p || p.seat !== seat) return null;
    return { tile: p.tile, from: p.from, canWin: false, canPong: false, canKong: false, chi: [] };
  }
  act(seat: Seat, action: TurnAction): void {
    if (this.phase !== 'turn' || seat !== this.turnSeat) throw new IllegalMoveError('not your turn');
    if (action.type === 'win') {
      if (this.script.winner !== seat) throw new IllegalMoveError('cannot win');
      const deltas = [-10, -10, -10, -10];
      deltas[seat] = 30;
      this.events.push({
        type: 'win',
        seat,
        from: null,
        tile: this.hands[seat][0],
        hands: this.hands.map((h) => [...h]),
        score: { items: [{ name: '自摸', tai: 1 }], tai: 1 },
        deltas,
      });
      this.phase = 'ended';
      return;
    }
    if (action.type !== 'discard') throw new IllegalMoveError('unsupported');
    const i = this.hands[seat].indexOf(action.tile);
    if (i < 0) throw new IllegalMoveError('tile not in hand');
    this.hands[seat].splice(i, 1);
    this.events.push({ type: 'discard', seat, tile: action.tile });
    const cs = this.script.claimSeat;
    if (cs !== undefined && cs !== null && cs !== seat) {
      this.pending = { seat: cs, from: seat, tile: action.tile };
      this.phase = 'claim';
    } else {
      this.draw(nextSeat(seat));
    }
  }
  claim(seat: Seat, choice: ClaimChoice): void {
    const p = this.pending;
    if (this.phase !== 'claim' || !p || p.seat !== seat) throw new IllegalMoveError('nothing to claim');
    if (choice.type !== 'pass') throw new IllegalMoveError('not offered');
    this.pending = null;
    this.draw(nextSeat(p.from));
  }
  view(seat: Seat | null): TableState {
    return replay(this.start, seat === null ? this.events : this.events.map((e) => viewEvent(e, seat)), seat);
  }
}
