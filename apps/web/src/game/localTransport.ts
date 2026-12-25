import { DEFAULT_ROOM_CONFIG } from '@mj/protocol';
import type { ClaimNotice, ClientToServerEvents, GameSnapshot, RoomState, TurnNotice } from '@mj/protocol';
import { Game, IllegalMoveError, chooseAction, chooseClaim, viewEvent } from '@mj/rules';
import type { AiLevel, ClaimChoice, Seat, TurnAction, Wind } from '@mj/rules';
import type { ClientEventName, ServerEventName, ServerPayload, Transport, TransportListener } from './transport';

/**
 * 單機連線層:不連伺服器,規則引擎與三家電腦直接在瀏覽器裡跑。
 * 給純靜態主機(例如 GitHub Pages)用 —— 只有單人練習,沒有多人房間。
 * 對 store 來說它送出的事件與正式伺服器的練習桌一樣(順序、序號、遮蔽都相同)。
 */
export interface LocalOptions {
  /** 電腦出牌延遲(毫秒)。 */
  botDelayMs?: number;
  rng?: () => number;
  /** 測試用:改掉出牌/回應時限。 */
  turnMs?: number;
  claimMs?: number;
}

const ME: Seat = 0;
const BOT_NAMES = ['電腦・阿土', '電腦・小滿', '電腦・豆花', '電腦・芋圓', '電腦・茶米', '電腦・阿福'];
export const LOCAL_ONLY_MESSAGE = '這個版本只有單人練習;朋友同桌需要連線伺服器';

export class LocalTransport implements Transport {
  private listener: TransportListener | null = null;
  private readonly rng: () => number;
  private readonly botDelayMs: number;
  private game: Game | null = null;
  private room: RoomState | null = null;
  private level: AiLevel = 'novice';
  private sent = 0;
  private autoPlay = false;
  private timeouts = 0;
  private dealer: Seat = 0;
  private roundWind: Wind = 0;
  private dealerStreak = 0;
  private dealerChanges = 0;
  private turn: (TurnNotice & { deadline: number }) | null = null;
  private claim: (ClaimNotice & { deadline: number }) | null = null;
  /** 已經對這一輪回應發過通知(以事件數當這一輪的代號)。 */
  private claimNoticeAt = -1;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  /** 每次換局/離開就加一,讓舊計時器失效。 */
  private epoch = 0;

  constructor(private readonly opts: LocalOptions = {}) {
    this.rng = opts.rng ?? Math.random;
    this.botDelayMs = opts.botDelayMs ?? 650;
  }

  open(listener: TransportListener): void {
    this.listener = listener;
    listener.status('online');
    listener.guest({ id: 'local', name: '你' });
  }

  close(): void {
    this.reset();
    this.listener = null;
  }

  resync(): void {
    if (!this.room) return;
    const snapshot: GameSnapshot = {
      room: this.room,
      start: this.game ? this.game.start : null,
      events: this.game ? this.game.events.map((e) => viewEvent(e, ME)) : [],
      turn: this.turn ? { seat: this.turn.seat, options: this.turn.options, timeoutMs: Math.max(0, this.turn.deadline - Date.now()) } : null,
      claim: this.claim ? { options: this.claim.options, timeoutMs: Math.max(0, this.claim.deadline - Date.now()) } : null,
      autoPlay: this.autoPlay,
    };
    this.sent = snapshot.events.length;
    this.emit('game:snapshot', snapshot);
  }

  send<E extends ClientEventName>(name: E, ...args: Parameters<ClientToServerEvents[E]>): void {
    const a = args as unknown[];
    switch (name) {
      case 'room:practice': {
        const opts = a[0] as { aiLevel: AiLevel };
        const ack = a[1] as (r: { ok: true; value: RoomState }) => void;
        this.reset();
        this.level = opts?.aiLevel === 'standard' ? 'standard' : 'novice';
        this.newRoom();
        this.startHand(ack);
        break;
      }
      case 'room:create':
      case 'room:join': {
        const ack = a[1] as ((r: { ok: false; error: string }) => void) | undefined;
        if (typeof ack === 'function') ack({ ok: false, error: LOCAL_ONLY_MESSAGE });
        else this.emit('room:error', LOCAL_ONLY_MESSAGE);
        break;
      }
      case 'room:start': {
        const ack = a[0] as ((r: { ok: false; error: string }) => void) | undefined;
        if (typeof ack === 'function') ack({ ok: false, error: LOCAL_ONLY_MESSAGE });
        break;
      }
      case 'room:leave':
        this.reset();
        break;
      case 'room:rematch':
        // 跟真的連線一樣晚一拍才回應:呼叫端要先記下「已按再來一局」,新的一局才能把它清掉
        this.later(() => {
          if (this.room?.phase === 'result') this.nextHand();
        }, 0);
        break;
      case 'game:action':
        this.humanAct(a[0] as TurnAction);
        break;
      case 'game:claim':
        this.humanClaim(a[0] as ClaimChoice);
        break;
      case 'game:autoPlay':
        this.setAutoPlay(!!a[0]);
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ 房間與牌局

  private emit<E extends ServerEventName>(name: E, payload: ServerPayload<E>): void {
    this.listener?.event(name, payload);
  }

  private later(fn: () => void, ms: number): void {
    const epoch = this.epoch;
    const h = setTimeout(() => {
      this.timers.delete(h);
      if (epoch === this.epoch) fn();
    }, ms);
    this.timers.add(h);
  }

  private clearTimers(): void {
    for (const h of this.timers) clearTimeout(h);
    this.timers.clear();
    this.epoch++;
  }

  private reset(): void {
    this.clearTimers();
    this.game = null;
    this.room = null;
    this.turn = null;
    this.claim = null;
    this.sent = 0;
    this.autoPlay = false;
    this.timeouts = 0;
    this.dealer = 0;
    this.roundWind = 0;
    this.dealerStreak = 0;
    this.dealerChanges = 0;
  }

  private newRoom(): void {
    const names = [...BOT_NAMES];
    const pick = () => names.splice(Math.floor(this.rng() * names.length), 1)[0];
    const bot = () => ({ name: pick(), isBot: true, ready: true, connected: true, score: 0 });
    this.room = {
      id: '0000',
      hostSeat: ME,
      seats: [{ name: '你', isBot: false, ready: false, connected: true, score: 0 }, bot(), bot(), bot()],
      yourSeat: ME,
      phase: 'lobby',
      config: {
        ...DEFAULT_ROOM_CONFIG,
        aiLevel: this.level,
        turnMs: this.opts.turnMs ?? DEFAULT_ROOM_CONFIG.turnMs,
        claimMs: this.opts.claimMs ?? DEFAULT_ROOM_CONFIG.claimMs,
      },
      practice: true,
      handNo: 0,
    };
  }

  private patchRoom(patch: Partial<RoomState>): RoomState {
    this.room = { ...this.room!, ...patch };
    return this.room;
  }

  private startHand(ack?: (r: { ok: true; value: RoomState }) => void): void {
    const room = this.room!;
    this.clearTimers();
    this.game = new Game({
      dealer: this.dealer,
      roundWind: this.roundWind,
      dealerStreak: this.dealerStreak,
      rng: this.rng,
      base: room.config.base,
      perTai: room.config.perTai,
    });
    this.sent = 0;
    this.turn = null;
    this.claim = null;
    this.claimNoticeAt = -1;
    this.autoPlay = false;
    this.timeouts = 0;
    const playing = this.patchRoom({
      phase: 'playing',
      handNo: room.handNo + 1,
      seats: room.seats.map((s) => (s && !s.isBot ? { ...s, ready: false } : s)),
    });
    ack?.({ ok: true, value: playing });
    this.emit('room:state', playing);
    this.emit('game:start', this.game.start);
    this.emit('game:autoPlay', false);
    this.advance();
  }

  private nextHand(): void {
    const g = this.game;
    const r = g?.result ?? null;
    const dealerKeeps = !r || r.type === 'drawGame' || (r.type === 'win' && r.seat === this.dealer);
    if (dealerKeeps) this.dealerStreak += 1;
    else {
      this.dealer = ((this.dealer + 1) % 4) as Seat;
      this.dealerStreak = 0;
      this.dealerChanges += 1;
      if (this.dealerChanges % 4 === 0) this.roundWind = ((this.roundWind + 1) % 4) as Wind;
    }
    this.startHand();
  }

  private flush(): void {
    const g = this.game!;
    if (g.events.length <= this.sent) return;
    const events = g.events.slice(this.sent).map((e) => viewEvent(e, ME));
    const seq = this.sent;
    this.sent = g.events.length;
    this.emit('game:events', { seq, events });
  }

  /** 把新事件送出去,再依目前階段通知或排程下一步。 */
  private advance(): void {
    const g = this.game;
    const room = this.room;
    if (!g || !room) return;
    this.flush();

    if (g.phase === 'ended') {
      this.turn = null;
      this.claim = null;
      const r = g.result;
      const deltas = r && r.type === 'win' ? r.deltas : [0, 0, 0, 0];
      const seats = room.seats.map((s, i) => (s ? { ...s, score: s.score + deltas[i] } : s));
      const done = this.patchRoom({ phase: 'result', seats });
      this.emit('game:end', { deltas, scores: seats.map((s) => s?.score ?? 0) });
      this.emit('room:state', done);
      return;
    }

    if (g.phase === 'turn') {
      this.claim = null;
      const seat = g.turnSeat;
      const options = g.turnOptions();
      const mine = seat === ME;
      const timeoutMs = room.config.turnMs;
      this.turn = { seat, options: mine ? options : null, timeoutMs, deadline: Date.now() + timeoutMs };
      this.emit('game:turn', { seat, options: mine ? options : null, timeoutMs });
      const at = g.events.length;
      const stillThisTurn = () => this.game === g && g.phase === 'turn' && g.turnSeat === seat && g.events.length === at;
      if (!mine || this.autoPlay) {
        this.later(() => {
          if (!stillThisTurn()) return;
          this.safeAct(seat, chooseAction(g.view(seat), g.turnOptions(), this.level, this.rng));
        }, this.botDelayMs);
      } else {
        // 逾時:能自摸就胡,否則由電腦挑一張打;連續兩次逾時轉託管
        this.later(() => {
          if (!stillThisTurn() || this.autoPlay) return;
          const o = g.turnOptions();
          const pick = o.canWin ? ({ type: 'win' } as TurnAction) : chooseAction(g.view(ME), { ...o, concealedKongs: [], addedKongs: [] }, this.level, this.rng);
          this.timeouts += 1;
          if (this.timeouts >= 2) {
            this.autoPlay = true;
            this.emit('game:autoPlay', true);
          }
          this.safeAct(ME, pick);
        }, timeoutMs);
      }
      return;
    }

    // claim
    this.turn = null;
    const pending = g.pendingClaimSeats();
    const at = g.events.length;
    if (pending.includes(ME) && !this.autoPlay && this.claimNoticeAt !== at) {
      const options = g.claimOptions(ME);
      if (options) {
        this.claimNoticeAt = at;
        const timeoutMs = room.config.claimMs;
        this.claim = { options, timeoutMs, deadline: Date.now() + timeoutMs };
        this.emit('game:claim', { options, timeoutMs });
        this.later(() => {
          if (this.game !== g || g.phase !== 'claim' || g.events.length !== at || !g.pendingClaimSeats().includes(ME)) return;
          this.claim = null;
          g.claim(ME, { type: 'pass' });
          this.advance();
        }, timeoutMs);
      }
    }
    const bots = pending.filter((s) => s !== ME || this.autoPlay);
    if (bots.length) {
      this.later(() => {
        if (this.game !== g || g.events.length !== at) return;
        for (const s of bots) {
          if (g.phase !== 'claim' || !g.pendingClaimSeats().includes(s)) continue;
          const o = g.claimOptions(s);
          if (!o) continue;
          try {
            g.claim(s, chooseClaim(g.view(s), o, this.level, this.rng));
          } catch {
            if (g.phase === 'claim' && g.pendingClaimSeats().includes(s)) g.claim(s, { type: 'pass' });
          }
        }
        this.advance();
      }, this.botDelayMs);
    }
  }

  private safeAct(seat: Seat, action: TurnAction): void {
    const g = this.game!;
    try {
      g.act(seat, action);
    } catch {
      // 電腦不該選到非法動作;保底打出第一張可打的牌,牌局不能卡住
      const o = g.turnOptions();
      g.act(seat, { type: 'discard', tile: o.discards[0] });
    }
    this.advance();
  }

  // ------------------------------------------------------------------ 玩家輸入

  private humanAct(action: TurnAction): void {
    const g = this.game;
    if (!g || this.room?.phase !== 'playing') return this.emit('room:error', '牌局尚未開始');
    if (g.phase !== 'turn' || g.turnSeat !== ME) return this.emit('room:error', '還沒輪到你');
    try {
      g.act(ME, action);
    } catch (err) {
      if (err instanceof IllegalMoveError) return this.emit('room:error', '這個動作現在不能做');
      throw err;
    }
    this.timeouts = 0;
    this.epoch++; // 讓這一手的逾時計時器失效
    this.advance();
  }

  private humanClaim(choice: ClaimChoice): void {
    const g = this.game;
    // 晚到的回應(這一輪已裁決)安靜忽略,與伺服器行為一致
    if (!g || g.phase !== 'claim' || !g.pendingClaimSeats().includes(ME)) return;
    try {
      g.claim(ME, choice);
    } catch (err) {
      if (err instanceof IllegalMoveError) return this.emit('room:error', '這個動作現在不能做');
      throw err;
    }
    this.claim = null;
    this.advance();
  }

  private setAutoPlay(on: boolean): void {
    if (!this.game || this.room?.phase !== 'playing') return;
    const changed = this.autoPlay !== on;
    this.autoPlay = on;
    this.timeouts = 0;
    this.emit('game:autoPlay', on);
    if (!changed) return;
    // 重新安排目前這一步:開啟託管 → 電腦立刻接手;關閉 → 重新給選項與完整時限
    this.epoch++;
    this.claimNoticeAt = -1;
    this.advance();
  }
}
