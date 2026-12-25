import type {
  ClaimChoice,
  ClaimOptions,
  GameEvent,
  GameStart,
  Meld,
  Seat,
  Tile,
  TurnAction,
  TurnOptions,
  Wind,
  WinContext,
} from './types';
import type { TableState } from './table';
import { applyEvent, createTable, replay, viewEvent } from './table';
import { DEAD_WALL, HAND_SIZE, SEATS, WALL_SIZE, fullWall, isFlower, isSuited, nextSeat, shuffle, sortTiles } from './tiles';
import { isWinningHand } from './hand';
import { scoreHand, settle } from './score';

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

/** 這一手牌是怎麼摸進來的(算槓上開花、花上自摸用)。 */
type DrawCause = 'normal' | 'kong' | 'flower';

interface PendingClaim {
  kind: 'discard' | 'robKong';
  tile: Tile;
  from: Seat;
  options: Map<Seat, ClaimOptions>;
  responses: Map<Seat, ClaimChoice>;
}

const countOf = (hand: Tile[], tile: Tile): number => {
  let n = 0;
  for (const t of hand) if (t === tile) n++;
  return n;
};

const without = (hand: Tile[], tile: Tile): Tile[] => {
  const out = [...hand];
  const i = out.indexOf(tile);
  if (i >= 0) out.splice(i, 1);
  return out;
};

const cloneOptions = (o: ClaimOptions): ClaimOptions => ({ ...o, chi: o.chi.map((p) => [p[0], p[1]] as [Tile, Tile]) });

/** 回應的優先序:胡 3 > 碰/槓 2 > 吃 1 > 過 0。 */
const rankOfChoice = (c: ClaimChoice): number =>
  c.type === 'win' ? 3 : c.type === 'pong' || c.type === 'kong' ? 2 : c.type === 'chi' ? 1 : 0;

const maxRankOf = (o: ClaimOptions): number => (o.canWin ? 3 : o.canPong || o.canKong ? 2 : o.chi.length > 0 ? 1 : 0);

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

  private readonly opts: GameOptions;
  /** 牌牆:牌頭在 index 0,牌尾在最後。 */
  private readonly wall: Tile[];
  /** 全知牌桌,每筆事件都經 applyEvent 套用,保證事件流可重播。 */
  private readonly table: TableState;
  /** 這一回合是摸牌開始的(吃/碰之後為 false:只能打牌)。 */
  private drew = false;
  private drawCause: DrawCause = 'normal';
  /** 過水:放過可胡的牌之後,到自己下次摸牌前不能胡別人的牌。 */
  private readonly missedWin: boolean[] = [false, false, false, false];
  /** 各家從牌頭摸牌的次數(天胡、地胡用)。 */
  private readonly headDraws: number[] = [0, 0, 0, 0];
  private discardCount = 0;
  private meldCount = 0;
  private pending: PendingClaim | null = null;

  constructor(opts: GameOptions) {
    this.opts = opts;
    if (opts.wall) {
      if (opts.wall.length !== WALL_SIZE) throw new Error(`wall must have ${WALL_SIZE} tiles`);
      this.wall = [...opts.wall];
    } else {
      this.wall = shuffle(fullWall(), opts.rng);
    }
    const die = (): number => 1 + Math.floor(opts.rng() * 6);
    this.start = {
      dealer: opts.dealer,
      roundWind: opts.roundWind,
      dealerStreak: opts.dealerStreak,
      dice: [die(), die(), die()],
    };
    this.table = createTable(this.start, null);

    // 發牌:從莊家起依座位順序,每家連續拿 16 張。
    const hands: Tile[][] = [[], [], [], []];
    let seat = opts.dealer;
    for (let i = 0; i < 4; i++) {
      hands[seat] = sortTiles(this.wall.splice(0, HAND_SIZE));
      seat = nextSeat(seat);
    }
    this.emit({ type: 'deal', hands });

    // 補花:從莊家起依序補到沒有花為止。
    seat = opts.dealer;
    for (let i = 0; i < 4; i++) {
      if (!this.replaceFlowers(seat)) return;
      seat = nextSeat(seat);
    }
    this.drawFor(opts.dealer, false, 'normal');
  }

  /** 牌局結束後的最後一筆事件(win 或 drawGame);未結束為 null。 */
  get result(): Extract<GameEvent, { type: 'win' | 'drawGame' }> | null {
    if (this.phase !== 'ended') return null;
    const e = this.events[this.events.length - 1];
    return e.type === 'win' || e.type === 'drawGame' ? e : null;
  }

  /** 牌牆剩餘張數(含保留不摸的 DEAD_WALL 張)。 */
  get wallCount(): number {
    return this.wall.length;
  }

  /** 目前等待回應的是一般棄牌還是搶槓;phase 不是 'claim' 時為 null。 */
  get claimKind(): 'discard' | 'robKong' | null {
    return this.phase === 'claim' && this.pending ? this.pending.kind : null;
  }

  /** turnSeat 目前可做的事(phase 不是 'turn' 時丟錯)。 */
  turnOptions(): TurnOptions {
    if (this.phase !== 'turn') throw new IllegalMoveError(`turnOptions() in phase ${this.phase}`);
    const hand = this.table.hands[this.turnSeat];
    const discards = [...new Set(hand)].sort((a, b) => a - b);
    if (!this.drew) return { discards, concealedKongs: [], addedKongs: [], canWin: false };
    const canKong = this.wall.length > DEAD_WALL;
    const concealedKongs = canKong ? discards.filter((t) => countOf(hand, t) === 4) : [];
    const addedKongs = canKong
      ? this.table.melds[this.turnSeat]
          .filter((m) => m.type === 'pong' && hand.includes(m.tiles[0]))
          .map((m) => m.tiles[0])
          .sort((a, b) => a - b)
      : [];
    return { discards, concealedKongs, addedKongs, canWin: isWinningHand(hand) };
  }

  /** 還沒回應的座位。phase 不是 'claim' 時回傳空陣列。 */
  pendingClaimSeats(): Seat[] {
    const p = this.pending;
    if (this.phase !== 'claim' || !p) return [];
    const out: Seat[] = [];
    let s = nextSeat(p.from);
    for (let i = 0; i < 3; i++) {
      if (p.options.has(s) && !p.responses.has(s)) out.push(s);
      s = nextSeat(s);
    }
    return out;
  }

  /** seat 對現行棄牌的選項;該座位沒有可做的事或已回應則回傳 null。 */
  claimOptions(seat: Seat): ClaimOptions | null {
    const p = this.pending;
    if (this.phase !== 'claim' || !p) return null;
    const o = p.options.get(seat);
    if (!o || p.responses.has(seat)) return null;
    return cloneOptions(o);
  }

  /** 非法動作丟 IllegalMoveError,狀態不變。 */
  act(seat: Seat, action: TurnAction): void {
    if (this.phase !== 'turn') throw new IllegalMoveError(`act() in phase ${this.phase}`);
    if (seat !== this.turnSeat) throw new IllegalMoveError(`not seat ${seat}'s turn`);
    const opts = this.turnOptions();
    switch (action?.type) {
      case 'discard': {
        if (!opts.discards.includes(action.tile)) throw new IllegalMoveError('cannot discard that tile');
        this.emit({ type: 'discard', seat, tile: action.tile });
        this.discardCount++;
        this.openClaims('discard', seat, action.tile);
        return;
      }
      case 'concealedKong': {
        const t = action.tile;
        if (!opts.concealedKongs.includes(t)) throw new IllegalMoveError('cannot declare that concealed kong');
        this.emitMeld(seat, { type: 'concealedKong', tiles: [t, t, t, t], from: null, claimed: null });
        this.drawFor(seat, true, 'kong');
        return;
      }
      case 'addedKong': {
        if (!opts.addedKongs.includes(action.tile)) throw new IllegalMoveError('cannot declare that added kong');
        this.openClaims('robKong', seat, action.tile);
        return;
      }
      case 'win': {
        if (!opts.canWin) throw new IllegalMoveError('not a winning hand');
        const tile = this.table.lastDraw?.seat === seat ? this.table.lastDraw.tile : null;
        if (tile === null) throw new IllegalMoveError('no drawn tile to win on');
        this.win(seat, null, tile, false);
        return;
      }
      default:
        throw new IllegalMoveError('unknown action');
    }
  }

  claim(seat: Seat, choice: ClaimChoice): void {
    const p = this.pending;
    if (this.phase !== 'claim' || !p) throw new IllegalMoveError(`claim() in phase ${this.phase}`);
    const o = p.options.get(seat);
    if (!o || p.responses.has(seat)) throw new IllegalMoveError(`seat ${seat} has nothing to respond to`);
    let recorded: ClaimChoice;
    switch (choice?.type) {
      case 'pass':
        recorded = { type: 'pass' };
        break;
      case 'win':
        if (!o.canWin) throw new IllegalMoveError('win not offered');
        recorded = { type: 'win' };
        break;
      case 'pong':
        if (!o.canPong) throw new IllegalMoveError('pong not offered');
        recorded = { type: 'pong' };
        break;
      case 'kong':
        if (!o.canKong) throw new IllegalMoveError('kong not offered');
        recorded = { type: 'kong' };
        break;
      case 'chi': {
        const t = choice.tiles;
        const pair = Array.isArray(t) && t.length === 2 ? o.chi.find((c) => c[0] === t[0] && c[1] === t[1]) : undefined;
        if (!pair) throw new IllegalMoveError('chi not offered');
        recorded = { type: 'chi', tiles: [pair[0], pair[1]] };
        break;
      }
      default:
        throw new IllegalMoveError('unknown claim');
    }
    const missedBefore = this.missedWin[seat];
    p.responses.set(seat, recorded);
    // 可以胡卻沒胡(過、或改選吃碰槓)就是過水。
    if (o.canWin && recorded.type !== 'win') this.missedWin[seat] = true;
    try {
      this.tryResolve();
    } catch (err) {
      // 只有算台(scoreHand/settle)會在這裡丟錯,而且發生在任何事件送出之前:還原這次回應。
      p.responses.delete(seat);
      this.missedWin[seat] = missedBefore;
      throw err;
    }
  }

  /** seat 視角的牌桌(self=seat,別家暗牌為 HIDDEN)。傳 null 取得全知視角。 */
  view(seat: Seat | null): TableState {
    if (seat === null) return replay(this.start, this.events, null);
    return replay(
      this.start,
      this.events.map((e) => viewEvent(e, seat)),
      seat,
    );
  }

  // ───────────────────────── 內部 ─────────────────────────

  private emit(e: GameEvent): void {
    applyEvent(this.table, e);
    this.events.push(e);
  }

  private emitMeld(seat: Seat, meld: Meld): void {
    this.emit({ type: 'meld', seat, meld });
    this.meldCount++;
  }

  private endInDraw(): void {
    this.emit({ type: 'drawGame', hands: this.table.hands.map((h) => [...h]) });
    this.phase = 'ended';
    this.pending = null;
  }

  /** 把 seat 手上的花全部亮出並從牌尾補牌。牌牆不夠補則流局並回傳 false。 */
  private replaceFlowers(seat: Seat): boolean {
    const hand = this.table.hands[seat];
    for (;;) {
      const flower = hand.find(isFlower);
      if (flower === undefined) return true;
      this.emit({ type: 'flower', seat, tile: flower });
      if (this.wall.length <= DEAD_WALL) {
        this.endInDraw();
        return false;
      }
      this.emit({ type: 'draw', seat, tile: this.wall.pop() as Tile, tail: true });
      this.drawCause = 'flower';
    }
  }

  /** seat 摸牌(含補花)並開始他的回合。牌牆摸完則流局並回傳 false。 */
  private drawFor(seat: Seat, tail: boolean, cause: DrawCause): boolean {
    this.pending = null;
    if (this.wall.length <= DEAD_WALL) {
      this.endInDraw();
      return false;
    }
    const tile = (tail ? this.wall.pop() : this.wall.shift()) as Tile;
    this.emit({ type: 'draw', seat, tile, tail });
    if (!tail) this.headDraws[seat]++;
    this.drawCause = cause;
    if (!this.replaceFlowers(seat)) return false;
    // 槓後補到花再補進來的牌仍算槓上開花。
    if (cause === 'kong') this.drawCause = 'kong';
    this.missedWin[seat] = false;
    this.turnSeat = seat;
    this.drew = true;
    this.phase = 'turn';
    return true;
  }

  private claimOptionsFor(seat: Seat, from: Seat, tile: Tile): ClaimOptions | null {
    const hand = this.table.hands[seat];
    const n = countOf(hand, tile);
    const canWin = !this.missedWin[seat] && isWinningHand([...hand, tile]);
    const canPong = n >= 2;
    const canKong = n >= 3 && this.wall.length > DEAD_WALL;
    const chi: [Tile, Tile][] = [];
    if (seat === nextSeat(from) && isSuited(tile)) {
      const r = tile % 9;
      const tryPair = (a: Tile, b: Tile): void => {
        if (hand.includes(a) && hand.includes(b)) chi.push([a, b]);
      };
      if (r >= 2) tryPair(tile - 2, tile - 1);
      if (r >= 1 && r <= 7) tryPair(tile - 1, tile + 1);
      if (r <= 6) tryPair(tile + 1, tile + 2);
    }
    if (!canWin && !canPong && !canKong && chi.length === 0) return null;
    return { tile, from, canWin, canPong, canKong, chi };
  }

  /** 棄牌或加槓之後,收集別家可做的回應;沒人能回應就直接往下走。 */
  private openClaims(kind: 'discard' | 'robKong', from: Seat, tile: Tile): void {
    const options = new Map<Seat, ClaimOptions>();
    for (const s of SEATS) {
      if (s === from) continue;
      if (kind === 'discard') {
        const o = this.claimOptionsFor(s, from, tile);
        if (o) options.set(s, o);
      } else if (!this.missedWin[s] && isWinningHand([...this.table.hands[s], tile])) {
        options.set(s, { tile, from, canWin: true, canPong: false, canKong: false, chi: [] });
      }
    }
    this.pending = { kind, tile, from, options, responses: new Map() };
    if (options.size === 0) {
      this.resolve(null);
    } else {
      this.phase = 'claim';
    }
  }

  /** 已收到的回應足以裁決(全部回應,或剩下的人不可能蓋過目前最優先的回應)就裁決。 */
  private tryResolve(): void {
    const p = this.pending as PendingClaim;
    const dist = (s: Seat): number => (s - p.from + 4) % 4;
    let best: Seat | null = null;
    let bestRank = 0;
    for (const [s, c] of p.responses) {
      const r = rankOfChoice(c);
      if (r === 0) continue;
      if (best === null || r > bestRank || (r === bestRank && dist(s) < dist(best))) {
        best = s;
        bestRank = r;
      }
    }
    for (const [s, o] of p.options) {
      if (p.responses.has(s)) continue;
      if (best === null) return;
      const r = maxRankOf(o);
      if (r > bestRank || (r === bestRank && dist(s) < dist(best))) return;
    }
    this.resolve(best);
  }

  private resolve(winner: Seat | null): void {
    const p = this.pending as PendingClaim;
    const { tile, from } = p;
    const choice: ClaimChoice = winner === null ? { type: 'pass' } : (p.responses.get(winner) as ClaimChoice);
    if (winner !== null && choice.type === 'win') {
      this.win(winner, from, tile, p.kind === 'robKong');
      return;
    }
    this.pending = null;
    if (p.kind === 'robKong') {
      // 沒人搶槓:加槓成立,從牌尾補牌。
      const pong = this.table.melds[from].find((m) => m.type === 'pong' && m.tiles[0] === tile) as Meld;
      this.emitMeld(from, { type: 'addedKong', tiles: [tile, tile, tile, tile], from: pong.from, claimed: pong.claimed });
      this.drawFor(from, true, 'kong');
      return;
    }
    if (winner === null || choice.type === 'pass') {
      this.drawFor(nextSeat(from), false, 'normal');
      return;
    }
    if (choice.type === 'kong') {
      this.emitMeld(winner, { type: 'kong', tiles: [tile, tile, tile, tile], from, claimed: tile });
      this.drawFor(winner, true, 'kong');
      return;
    }
    const tiles = choice.type === 'chi' ? sortTiles([choice.tiles[0], choice.tiles[1], tile]) : [tile, tile, tile];
    this.emitMeld(winner, { type: choice.type === 'chi' ? 'chi' : 'pong', tiles, from, claimed: tile });
    this.turnSeat = winner;
    this.drew = false;
    this.phase = 'turn';
  }

  /** 胡牌。from=null 為自摸(tile 是剛摸進來、已在手上的那張)。算台丟錯時狀態不變。 */
  private win(seat: Seat, from: Seat | null, tile: Tile, robKong: boolean): void {
    const selfDraw = from === null;
    const concealed = this.table.hands[seat];
    const dealer = this.start.dealer;
    const firstDraw = selfDraw && this.headDraws[seat] === 1 && this.meldCount === 0;
    const ctx: WinContext = {
      hand: selfDraw ? without(concealed, tile) : [...concealed],
      melds: this.table.melds[seat].map((m) => ({ ...m, tiles: [...m.tiles] })),
      flowers: [...this.table.flowers[seat]],
      winTile: tile,
      selfDraw,
      seat,
      dealer,
      roundWind: this.start.roundWind,
      dealerStreak: this.start.dealerStreak,
      from,
      afterKong: selfDraw && this.drawCause === 'kong',
      afterFlower: selfDraw && this.drawCause === 'flower',
      lastTile: robKong ? false : selfDraw ? this.wall.length === DEAD_WALL : this.wall.length <= DEAD_WALL,
      robKong,
      heavenly: firstDraw && seat === dealer && this.discardCount === 0,
      earthly: firstDraw && seat !== dealer,
    };
    const score = scoreHand(ctx);
    const deltas = settle(ctx, score, this.opts.base, this.opts.perTai);
    const hands = this.table.hands.map((h) => [...h]);
    if (!selfDraw) {
      hands[seat] = sortTiles([...hands[seat], tile]);
      // 搶槓:那張牌還在加槓者手上,移到胡牌者這邊。
      if (robKong) hands[from] = without(hands[from], tile);
    }
    this.emit({ type: 'win', seat, from, tile, hands, score, deltas });
    this.phase = 'ended';
    this.pending = null;
  }
}
