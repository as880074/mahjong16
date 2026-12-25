import { makeFakeGame, replay, sortTiles, tileName, viewEvent } from '@mj/rules';
import type { ClaimOptions, GameEvent, GameStart, Seat, Tile, TurnAction } from '@mj/rules';
import type { ClientToServerEvents, RoomConfig, RoomState, SeatInfo } from '@mj/protocol';
import type { ClientEventName, Transport, TransportListener } from './transport';

/**
 * 離線示範連線:不需要伺服器,把 makeFakeGame 的假牌局從座位 0 的視角,
 * 照時間一筆一筆餵給 store(走和正式連線完全相同的訊息)。
 *
 * 劇本是寫死的:輪到自己時只有劇本上那張牌可以打(逾時會自動打出)。
 *
 * mode:
 *   'play'   直接開一局從頭播
 *   'lobby'  從大廳開始(練習/開房/加入都有假回應;房號 1234 可加入)
 *   'claim'  快轉到上家打牌,跳出一個選項齊全的吃碰槓胡提示
 *   'result' 快轉到自摸結算   'ron' 快轉到被胡結算   'draw' 快轉到流局
 */
export type DemoMode = 'play' | 'lobby' | 'claim' | 'result' | 'ron' | 'draw';

export interface DemoOptions {
  mode?: DemoMode;
  seed?: number;
  /** 每筆事件的間隔(毫秒)。 */
  stepMs?: number;
  /** 輪到自己時等多久自動出牌。 */
  turnMs?: number;
}

const CONFIG: RoomConfig = { base: 100, perTai: 30, turnMs: 12000, claimMs: 10000, aiLevel: 'novice' };
const SELF: Seat = 0;
const BOT_NAMES = ['阿滿', '阿水伯', '小芸'];

export class DemoTransport implements Transport {
  private listener: TransportListener | null = null;
  private readonly mode: DemoMode;
  private seed: number;
  private readonly stepMs: number;
  private readonly turnMs: number;

  private room: RoomState | null = null;
  private start: GameStart | null = null;
  private script: GameEvent[] = [];
  private pos = 0;
  private scores = [0, 0, 0, 0];
  private autoPlay = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** 正在等玩家的什麼回應。 */
  private waiting: 'discard' | 'claim' | null = null;
  private handNo = 0;

  constructor(opts: DemoOptions = {}) {
    this.mode = opts.mode ?? 'play';
    this.seed = opts.seed ?? 7;
    this.stepMs = opts.stepMs ?? 520;
    this.turnMs = opts.turnMs ?? CONFIG.turnMs;
  }

  open(listener: TransportListener): void {
    this.listener = listener;
    listener.status('connecting');
    this.later(() => {
      listener.guest({ id: 'demo', name: '示範玩家' });
      listener.status('online');
      if (this.mode === 'lobby') return;
      this.room = this.makeRoom('0000', true);
      if (this.mode === 'play') {
        this.emit('room:state', this.room);
        this.beginHand();
      } else {
        this.beginFastForward();
      }
    }, 30);
  }

  close(): void {
    this.clearTimer();
    this.listener = null;
  }

  resync(): void {
    // 示範模式沒有真的連線;重送一份目前進度的快照。
    if (!this.room || !this.start) return;
    this.sendSnapshot();
  }

  send<E extends ClientEventName>(name: E, ...args: Parameters<ClientToServerEvents[E]>): void {
    // 模擬網路:回應一律非同步。
    setTimeout(() => this.handle(name, args as unknown[]), 40);
  }

  // ---------- 假伺服器 ----------
  private handle(name: ClientEventName, args: unknown[]): void {
    if (!this.listener) return;
    const ack = args[args.length - 1] as (r: unknown) => void;
    switch (name) {
      case 'room:practice':
        this.room = this.makeRoom('0000', true);
        this.scores = [0, 0, 0, 0];
        ack({ ok: true, value: this.room });
        this.beginHand();
        break;
      case 'room:create':
        this.room = this.makeRoom('5168', false);
        this.room.seats = [this.human('示範玩家', false), null, this.human('阿哲', true), null];
        ack({ ok: true, value: this.room });
        break;
      case 'room:join': {
        const id = args[0] as string;
        if (id !== '1234') {
          ack({ ok: false, error: '找不到這個房間,可能已經解散' });
          break;
        }
        this.room = this.makeRoom('1234', false);
        this.room.hostSeat = 1;
        this.room.seats = [this.human('示範玩家', false), this.human('房主阿哲', true), null, null];
        ack({ ok: true, value: this.room });
        break;
      }
      case 'room:ready':
        if (this.room?.seats[SELF]) {
          this.room = { ...this.room, seats: this.room.seats.map((s, i) => (i === SELF && s ? { ...s, ready: !!args[0] } : s)) };
          this.emit('room:state', this.room);
        }
        break;
      case 'room:start':
        ack({ ok: true, value: null });
        if (this.room && this.room.phase === 'lobby') {
          this.room = { ...this.room, seats: this.room.seats.map((s, i) => s ?? this.bot(i)) };
          this.beginHand();
        }
        break;
      case 'room:rematch':
        this.later(() => this.beginHand(), 600);
        break;
      case 'room:leave':
        this.clearTimer();
        this.room = null;
        this.start = null;
        this.waiting = null;
        break;
      case 'game:autoPlay':
        this.autoPlay = !!args[0];
        this.emit('game:autoPlay', this.autoPlay);
        if (this.autoPlay && this.waiting) this.resolveWaiting();
        break;
      case 'game:action': {
        const action = args[0] as TurnAction;
        const next = this.script[this.pos];
        if (this.waiting !== 'discard' || !next || next.type !== 'discard') {
          this.emit('room:error', '現在不是你的回合');
        } else if (action.type !== 'discard' || action.tile !== next.tile) {
          this.emit('room:error', `示範牌局只能打${tileName(next.tile)}`);
        } else {
          this.resolveWaiting();
        }
        break;
      }
      case 'game:claim':
        // 劇本寫死:不論選什麼都照劇本往下走。
        if (this.waiting !== 'claim') this.emit('room:error', '現在沒有可以回應的牌');
        else this.resolveWaiting();
        break;
    }
  }

  private human(name: string, ready: boolean): SeatInfo {
    return { name, isBot: false, ready, connected: true, score: 0 };
  }
  private bot(i: number): SeatInfo {
    return { name: BOT_NAMES[(i + 2) % 3], isBot: true, ready: true, connected: true, score: 0 };
  }

  private makeRoom(id: string, practice: boolean): RoomState {
    return {
      id,
      hostSeat: 0,
      seats: [this.human('示範玩家', true), this.bot(1), this.bot(2), this.bot(3)],
      yourSeat: SELF,
      phase: 'lobby',
      config: { ...CONFIG, turnMs: this.turnMs },
      practice,
      handNo: 0,
    };
  }

  private emit: TransportListener['event'] = (name, payload) => {
    this.listener?.event(name, payload);
  };

  private later(fn: () => void, ms: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }
  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private withScores(room: RoomState): RoomState {
    return { ...room, seats: room.seats.map((s, i) => (s ? { ...s, score: this.scores[i] } : s)) };
  }

  private loadScript(): void {
    const g = makeFakeGame(this.seed++);
    this.handNo += 1;
    this.start = { ...g.start, dealerStreak: this.handNo - 1 };
    this.script = g.events;
    this.pos = 0;
    this.waiting = null;
  }

  private beginHand(): void {
    if (!this.room) return;
    this.loadScript();
    this.room = this.withScores({ ...this.room, phase: 'playing', handNo: this.handNo });
    this.emit('room:state', this.room);
    this.emit('game:start', this.start!);
    // 開局:發牌與四家補花一次送(測試 store 的批次與節奏)。
    let end = 1;
    while (end < this.script.length) {
      const e = this.script[end];
      if (e.type === 'flower' || (e.type === 'draw' && e.tail)) end++;
      else break;
    }
    this.sendEvents(0, end);
    this.pos = end;
    this.later(() => this.step(), this.stepMs + 1200);
  }

  private sendEvents(from: number, to: number): void {
    this.emit('game:events', { seq: from, events: this.script.slice(from, to).map((e) => viewEvent(e, SELF)) });
  }

  /** 播下一筆;輪到玩家要決定時停下來等。 */
  private step(): void {
    if (!this.room || !this.start) return;
    const e = this.script[this.pos];
    if (!e) return;

    if (e.type === 'discard' && e.seat === SELF && !this.autoPlay) {
      this.waiting = 'discard';
      this.emit('game:turn', {
        seat: SELF,
        options: { discards: [e.tile], concealedKongs: [], addedKongs: [], canWin: false },
        timeoutMs: this.turnMs,
      });
      this.later(() => this.resolveWaiting(), this.turnMs);
      return;
    }
    if (e.type === 'meld' && e.seat === SELF && !this.autoPlay && e.meld.from !== null && e.meld.claimed !== null) {
      this.waiting = 'claim';
      const rest = [...e.meld.tiles];
      rest.splice(rest.indexOf(e.meld.claimed), 1);
      const options: ClaimOptions = {
        tile: e.meld.claimed,
        from: e.meld.from,
        canWin: false,
        canPong: e.meld.type === 'pong',
        canKong: false,
        chi: e.meld.type === 'chi' ? [[rest[0], rest[1]]] : [],
      };
      this.emit('game:claim', { options, timeoutMs: CONFIG.claimMs });
      this.later(() => this.resolveWaiting(), CONFIG.claimMs);
      return;
    }
    this.advance();
  }

  private resolveWaiting(): void {
    this.clearTimer();
    this.waiting = null;
    this.advance();
  }

  private advance(): void {
    const e = this.script[this.pos];
    if (!e) return;
    this.sendEvents(this.pos, this.pos + 1);
    this.pos += 1;
    if (e.type === 'drawGame' || e.type === 'win') {
      this.finishHand(e);
      return;
    }
    const next = this.script[this.pos];
    // 別家摸牌後告知輪到誰(沒有選項)。
    if (e.type === 'draw' && e.seat !== SELF && next?.type === 'discard') {
      this.emit('game:turn', { seat: e.seat, options: null, timeoutMs: CONFIG.turnMs });
    }
    const quick = e.type === 'flower' || (e.type === 'draw' && next?.type !== 'discard');
    this.later(() => this.step(), quick ? this.stepMs * 0.5 : this.stepMs);
  }

  private finishHand(e: GameEvent): void {
    if (!this.room) return;
    const deltas = e.type === 'win' ? e.deltas : [0, 0, 0, 0];
    this.scores = this.scores.map((s, i) => s + deltas[i]);
    this.emit('game:end', { deltas, scores: [...this.scores] });
    // 與伺服器一致:結算階段的 ready 代表「已按再來一局」。
    const room = this.withScores({ ...this.room, phase: 'result' });
    this.room = { ...room, seats: room.seats.map((x) => (x && !x.isBot ? { ...x, ready: false } : x)) };
    this.emit('room:state', this.room);
  }

  // ---------- 快轉(截圖與手動檢查用) ----------
  private beginFastForward(): void {
    if (!this.room) return;
    this.loadScript();
    this.room = { ...this.room, phase: 'playing', handNo: 1 };
    const script = this.script;

    if (this.mode === 'draw') {
      this.pos = script.length - 1;
      this.sendSnapshot();
      this.later(() => this.advance(), 400);
      return;
    }

    if (this.mode === 'claim') {
      // 找一張上家(座位 3)在中盤打出的數牌,且打完後輪到別人摸牌。
      let at = script.findIndex(
        (e, i) => i > script.length * 0.35 && e.type === 'discard' && e.seat === 3 && e.tile < 27 && script[i + 1]?.type === 'draw',
      );
      if (at < 0) at = script.findIndex((e) => e.type === 'discard' && e.seat === 3);
      this.pos = at + 1;
      this.sendSnapshot();
      const tile = (script[at] as { tile: Tile }).tile;
      const r = tile % 9;
      const base = tile - r;
      const chi: [Tile, Tile][] = [];
      if (r >= 2) chi.push([base + r - 2, base + r - 1]);
      if (r >= 1 && r <= 7) chi.push([base + r - 1, base + r + 1]);
      if (r <= 6) chi.push([base + r + 1, base + r + 2]);
      this.waiting = 'claim';
      this.later(() => {
        this.emit('game:claim', {
          options: { tile, from: 3, canWin: true, canPong: true, canKong: true, chi },
          timeoutMs: CONFIG.claimMs,
        });
        this.later(() => this.resolveWaiting(), CONFIG.claimMs);
      }, 300);
      return;
    }

    // result / ron:在中後段切斷劇本,接上一筆假造的胡牌事件。
    const winner: Seat = this.mode === 'ron' ? 2 : SELF;
    let cut = script.findIndex((e, i) => i > script.length * 0.6 && e.type === 'discard' && e.seat === (this.mode === 'ron' ? SELF : 3));
    if (cut < 0) cut = script.length - 2;
    cut += 1; // 包含那張棄牌
    const before = replay(this.start!, script.slice(0, cut), null);
    const sets = 5 - before.melds[winner].length;
    const pool: Tile[][] = [
      [1, 2, 3],
      [12, 13, 14],
      [24, 25, 26],
      [27, 27, 27],
      [32, 32, 32],
    ];
    const selfDraw = this.mode === 'result';
    // 與伺服器一致:胡牌者攤開的手牌含胡的那張。自摸聽 13;被胡則單吊放槍的那張。
    const winTile: Tile = selfDraw ? 13 : (script[cut - 1] as { tile: Tile }).tile;
    const body = pool.slice(0, sets).flat();
    const hand: Tile[] = sortTiles(selfDraw ? [...body, 31, 31] : [...body, winTile, winTile]);
    const hands = before.hands.map((h, s) => (s === winner ? hand : h));
    const from: Seat | null = selfDraw ? null : SELF;
    const items = selfDraw
      ? [
          { name: '自摸', tai: 1 },
          { name: '門清', tai: 1 },
          { name: '東風', tai: 1 },
          { name: '莊家', tai: 1 },
          { name: '花牌', tai: before.flowers[winner].length > 0 ? 1 : 0 },
        ].filter((x) => x.tai > 0)
      : [
          { name: '獨聽', tai: 1 },
          { name: '發', tai: 1 },
          { name: '花牌', tai: 2 },
        ];
    const tai = items.reduce((n, x) => n + x.tai, 0);
    const unit = CONFIG.base + CONFIG.perTai * tai;
    const deltas = [0, 0, 0, 0];
    if (from === null) for (let s = 0; s < 4; s++) deltas[s] = s === winner ? unit * 3 : -unit;
    else {
      deltas[winner] = unit;
      deltas[from] = -unit;
    }
    this.script = [...script.slice(0, cut), { type: 'win', seat: winner, from, tile: winTile, hands, score: { items, tai }, deltas }];
    this.pos = cut;
    this.scores = [1260, -420, 310, -1150];
    this.room = this.withScores(this.room);
    this.sendSnapshot();
    this.later(() => this.advance(), 400);
  }

  private sendSnapshot(): void {
    if (!this.room || !this.start) return;
    this.emit('game:snapshot', {
      room: this.room,
      start: this.start,
      events: this.script.slice(0, this.pos).map((e) => viewEvent(e, SELF)),
      turn: null,
      claim: null,
      autoPlay: this.autoPlay,
    });
  }
}
