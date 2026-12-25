import { describe, expect, it } from 'vitest';
import { makeFakeGame, replay, viewEvent } from '@mj/rules';
import type { GameEvent, Seat } from '@mj/rules';
import type { RoomState } from '@mj/protocol';
import { FakeTransport } from './fakeTransport';
import { GameStore } from './store';
import type { Fx, Timers } from './store';

/** 可手動推進的假時鐘。 */
class FakeClock implements Timers {
  t = 1000;
  private id = 0;
  private jobs = new Map<number, { at: number; fn: () => void }>();
  now = () => this.t;
  set = (fn: () => void, ms: number) => {
    this.jobs.set(++this.id, { at: this.t + ms, fn });
    return this.id;
  };
  clear = (h: unknown) => {
    this.jobs.delete(h as number);
  };
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | null = null;
      for (const j of this.jobs) if (j[1].at <= end && (!next || j[1].at < next[1].at)) next = j;
      if (!next) break;
      this.jobs.delete(next[0]);
      this.t = next[1].at;
      next[1].fn();
    }
    this.t = end;
  }
}

function makeRoom(yourSeat: Seat = 0, phase: RoomState['phase'] = 'playing'): RoomState {
  const seat = (name: string, isBot: boolean) => ({ name, isBot, ready: true, connected: true, score: 0 });
  return {
    id: '4321',
    hostSeat: 0,
    seats: [seat('甲', false), seat('乙', true), seat('丙', true), seat('丁', true)],
    yourSeat,
    phase,
    config: { base: 100, perTai: 30, turnMs: 20000, claimMs: 10000, aiLevel: 'novice' },
    practice: true,
    handNo: 1,
  };
}

function setup(seat: Seat = 0, pace: ((e: GameEvent) => number) | null = null) {
  const clock = new FakeClock();
  const tx = new FakeTransport();
  const store = new GameStore(tx, { timers: clock, pace });
  store.start();
  tx.online();
  const game = makeFakeGame(3);
  const view = game.events.map((e) => viewEvent(e, seat));
  const begin = () => {
    tx.serve('room:state', makeRoom(seat));
    tx.serve('game:start', game.start);
  };
  return { clock, tx, store, game, view, begin };
}

/** 把事件切成大小不一的批次。 */
function batches(events: GameEvent[]): { seq: number; events: GameEvent[] }[] {
  const out: { seq: number; events: GameEvent[] }[] = [];
  let i = 0;
  let n = 1;
  while (i < events.length) {
    out.push({ seq: i, events: events.slice(i, i + n) });
    i += n;
    n = (n % 5) + 1;
  }
  return out;
}

describe('GameStore 事件套用', () => {
  it.each([0, 1, 2, 3] as Seat[])('座位 %i:整局分批套用後與 replay() 一致', (seat) => {
    const { tx, store, game, view, begin } = setup(seat);
    begin();
    expect(store.getState().table?.phase).toBe('waiting');
    for (const b of batches(view)) tx.serve('game:events', b);
    const table = store.getState().table!;
    expect(table).toEqual(replay(game.start, view, seat));
    expect(table.eventCount).toBe(view.length);
    expect(table.phase).toBe('ended');
    expect(tx.resyncs).toBe(0);
  });

  it('每次更新都換新的 table 物件', () => {
    const { tx, store, view, begin } = setup();
    begin();
    const t0 = store.getState().table;
    tx.serve('game:events', { seq: 0, events: view.slice(0, 1) });
    const t1 = store.getState().table;
    tx.serve('game:events', { seq: 1, events: view.slice(1, 2) });
    const t2 = store.getState().table;
    expect(t1).not.toBe(t0);
    expect(t2).not.toBe(t1);
    expect(t1!.eventCount).toBe(1);
    expect(t2!.eventCount).toBe(2);
    expect(store.getState().animate).toBe(true);
  });

  it('重複送達的批次會略過', () => {
    const { tx, store, game, view, begin } = setup();
    begin();
    tx.serve('game:events', { seq: 0, events: view.slice(0, 10) });
    tx.serve('game:events', { seq: 0, events: view.slice(0, 10) });
    tx.serve('game:events', { seq: 4, events: view.slice(4, 8) });
    expect(store.getState().table!.eventCount).toBe(10);
    // 部分重疊:只套用還沒看過的後半
    tx.serve('game:events', { seq: 7, events: view.slice(7, 15) });
    expect(store.getState().table).toEqual(replay(game.start, view.slice(0, 15), 0));
    expect(tx.resyncs).toBe(0);
  });

  it('序號跳號時不套用並要求重新同步,之後由快照恢復', () => {
    const { tx, store, game, view, begin } = setup();
    begin();
    tx.serve('game:events', { seq: 0, events: view.slice(0, 5) });
    tx.serve('game:events', { seq: 8, events: view.slice(8, 12) });
    expect(tx.resyncs).toBe(1);
    expect(store.getState().table!.eventCount).toBe(5);
    // 等快照期間的批次一律忽略,也不重複要求
    tx.serve('game:events', { seq: 12, events: view.slice(12, 14) });
    tx.serve('game:events', { seq: 5, events: view.slice(5, 6) });
    expect(tx.resyncs).toBe(1);
    expect(store.getState().table!.eventCount).toBe(5);

    tx.serve('game:snapshot', {
      room: makeRoom(0),
      start: game.start,
      events: view.slice(0, 14),
      turn: null,
      claim: null,
      autoPlay: false,
    });
    expect(store.getState().table).toEqual(replay(game.start, view.slice(0, 14), 0));
    expect(store.getState().animate).toBe(false);
    tx.serve('game:events', { seq: 14, events: view.slice(14, 16) });
    expect(store.getState().table!.eventCount).toBe(16);
    expect(store.getState().animate).toBe(true);
  });

  it('沒收到 game:start 就來事件 → 重新同步', () => {
    const { tx, store, view } = setup();
    tx.serve('room:state', makeRoom(0));
    tx.serve('game:events', { seq: 0, events: view.slice(0, 3) });
    expect(tx.resyncs).toBe(1);
    expect(store.getState().table).toBeNull();
  });

  it('套用失敗(內容對不上)→ 重新同步', () => {
    const { tx, store, view, begin } = setup();
    begin();
    tx.serve('game:events', { seq: 0, events: view.slice(0, 1) });
    tx.serve('game:events', { seq: 1, events: [{ type: 'discard', seat: 0, tile: 41 }] });
    expect(tx.resyncs).toBe(1);
    expect(store.getState().table!.eventCount).toBe(1);
  });
});

describe('GameStore 快照', () => {
  it('從零重建:房間、牌桌、提示、託管', () => {
    const { clock, tx, store, game, view } = setup(2);
    tx.serve('game:snapshot', {
      room: makeRoom(2),
      start: game.start,
      events: view.slice(0, 40),
      turn: { seat: 2, options: { discards: [1], concealedKongs: [], addedKongs: [], canWin: false }, timeoutMs: 7000 },
      claim: null,
      autoPlay: true,
    });
    const s = store.getState();
    expect(s.room?.yourSeat).toBe(2);
    expect(s.table).toEqual(replay(game.start, view.slice(0, 40), 2));
    expect(s.table!.self).toBe(2);
    expect(s.animate).toBe(false);
    expect(s.turn?.deadline).toBe(clock.now() + 7000);
    expect(s.autoPlay).toBe(true);
    expect(s.pending).toBeNull();
  });

  it('斷線代開的託管:重連後自動取消;自己開的則保留', () => {
    const { tx, store, game, view } = setup(0);
    const snap = { room: makeRoom(0), start: game.start, events: view.slice(0, 40), turn: null, claim: null, autoPlay: true };
    tx.serve('game:snapshot', snap);
    expect(tx.last('game:autoPlay')).toEqual([false]);
    tx.serve('game:autoPlay', false);
    expect(store.getState().autoPlay).toBe(false);

    store.setAutoPlay(true);
    tx.sent.length = 0;
    tx.serve('game:snapshot', snap);
    expect(tx.last('game:autoPlay')).toBeUndefined();
    expect(store.getState().autoPlay).toBe(true);
  });

  it('不在牌局中的快照:table 為 null', () => {
    const { tx, store } = setup();
    tx.serve('game:snapshot', { room: makeRoom(0, 'lobby'), start: null, events: [], turn: null, claim: null, autoPlay: false });
    expect(store.getState().room?.phase).toBe('lobby');
    expect(store.getState().table).toBeNull();
  });

  it('快照會丟掉舊牌局與排隊中的事件', () => {
    const { clock, tx, store, game, view, begin } = setup(0, () => 100);
    begin();
    tx.serve('game:events', { seq: 0, events: view.slice(0, 10) });
    expect(store.getState().table!.eventCount).toBe(1);
    tx.serve('game:snapshot', { room: makeRoom(0), start: game.start, events: view.slice(0, 30), turn: null, claim: null, autoPlay: false });
    clock.advance(5000);
    expect(store.getState().table!.eventCount).toBe(30);
  });
});

describe('GameStore 回合、回應與待送狀態', () => {
  /** 播到座位 0 第一次要打牌之前。 */
  function toSelfTurn() {
    const ctx = setup(0);
    ctx.begin();
    const at = ctx.view.findIndex((e, i) => e.type === 'discard' && e.seat === 0 && i > 0);
    ctx.tx.serve('game:events', { seq: 0, events: ctx.view.slice(0, at) });
    const tile = (ctx.view[at] as { tile: number }).tile;
    return { ...ctx, at, tile };
  }

  it('game:turn 記下絕對期限', () => {
    const { clock, tx, store, tile } = toSelfTurn();
    clock.advance(250);
    tx.serve('game:turn', { seat: 0, options: { discards: [tile], concealedKongs: [], addedKongs: [], canWin: false }, timeoutMs: 20000 });
    const turn = store.getState().turn!;
    expect(turn.seat).toBe(0);
    expect(turn.deadline).toBe(clock.now() + 20000);
    clock.advance(3000);
    expect(store.getState().turn!.deadline - clock.now()).toBe(17000);
  });

  it('送出動作後鎖住,事件回來後解鎖並清掉回合提示', () => {
    const { tx, store, view, at, tile } = toSelfTurn();
    tx.serve('game:turn', { seat: 0, options: { discards: [tile], concealedKongs: [], addedKongs: [], canWin: false }, timeoutMs: 20000 });
    expect(store.act({ type: 'discard', tile })).toBe(true);
    expect(store.getState().pending).toBe('action');
    expect(tx.last('game:action')).toEqual([{ type: 'discard', tile }]);
    // 鎖住期間不會重複送
    expect(store.act({ type: 'discard', tile })).toBe(false);
    expect(tx.sent.filter((m) => m.name === 'game:action')).toHaveLength(1);

    tx.serve('game:events', { seq: at, events: [view[at]] });
    expect(store.getState().pending).toBeNull();
    expect(store.getState().turn).toBeNull();
    expect(store.getState().table!.turn).toBeNull();
  });

  it("'room:error' 解除待送狀態、保留選項並顯示訊息", () => {
    const { tx, store, tile } = toSelfTurn();
    tx.serve('game:turn', { seat: 0, options: { discards: [tile], concealedKongs: [], addedKongs: [], canWin: false }, timeoutMs: 20000 });
    store.act({ type: 'discard', tile });
    expect(store.getState().pending).toBe('action');
    tx.serve('room:error', '這張牌不能打');
    const s = store.getState();
    expect(s.pending).toBeNull();
    expect(s.toast?.text).toBe('這張牌不能打');
    expect(s.toast?.kind).toBe('error');
    expect(s.turn?.options?.discards).toEqual([tile]);
    // 可以再送一次
    expect(store.act({ type: 'discard', tile })).toBe(true);
  });

  it('伺服器沒有回應時,待送狀態會自動解除', () => {
    const { clock, tx, store, tile } = toSelfTurn();
    tx.serve('game:turn', { seat: 0, options: { discards: [tile], concealedKongs: [], addedKongs: [], canWin: false }, timeoutMs: 20000 });
    store.act({ type: 'discard', tile });
    clock.advance(4000);
    expect(store.getState().pending).toBe('action');
    clock.advance(1500);
    expect(store.getState().pending).toBeNull();
  });

  it('不是自己的回合或沒有選項時不送', () => {
    const { tx, store } = toSelfTurn();
    expect(store.act({ type: 'discard', tile: 0 })).toBe(false);
    tx.serve('game:turn', { seat: 1, options: null, timeoutMs: 20000 });
    expect(store.act({ type: 'discard', tile: 0 })).toBe(false);
    expect(tx.last('game:action')).toBeUndefined();
  });

  it('棄牌回應:期限、送出、被拒可重選、下一筆事件清除', () => {
    const { clock, tx, store, view, begin } = setup(0);
    begin();
    const at = view.findIndex((e) => e.type === 'discard' && e.seat === 3);
    tx.serve('game:events', { seq: 0, events: view.slice(0, at + 1) });
    const tile = (view[at] as { tile: number }).tile;
    tx.serve('game:claim', { options: { tile, from: 3, canWin: false, canPong: true, canKong: false, chi: [] }, timeoutMs: 10000 });
    expect(store.getState().claim?.deadline).toBe(clock.now() + 10000);

    expect(store.claim({ type: 'pong' })).toBe(true);
    expect(store.getState().pending).toBe('claim');
    expect(store.claim({ type: 'pass' })).toBe(false);
    tx.serve('room:error', '不能碰');
    expect(store.getState().pending).toBeNull();
    expect(store.getState().claim).not.toBeNull();

    expect(store.claim({ type: 'pass' })).toBe(true);
    expect(tx.last('game:claim')).toEqual([{ type: 'pass' }]);
    tx.serve('game:events', { seq: at + 1, events: [view[at + 1]] });
    expect(store.getState().claim).toBeNull();
    expect(store.getState().pending).toBeNull();
  });

  it('別家摸牌會清掉上一家的回合提示;自己補花不會清掉自己的', () => {
    const { tx, store, tile } = toSelfTurn();
    tx.serve('game:turn', { seat: 0, options: { discards: [tile], concealedKongs: [], addedKongs: [], canWin: false }, timeoutMs: 20000 });
    const n = store.getState().table!.eventCount;
    tx.serve('game:events', { seq: n, events: [{ type: 'draw', seat: 0, tile: 5, tail: true }] });
    expect(store.getState().turn?.seat).toBe(0);
    tx.serve('game:events', { seq: n + 1, events: [{ type: 'draw', seat: 1, tile: -1, tail: false }] });
    expect(store.getState().turn).toBeNull();
  });

  it("'game:end' 與 'game:autoPlay'", () => {
    const { tx, store, view, begin } = setup(0);
    begin();
    tx.serve('game:events', { seq: 0, events: view });
    tx.serve('game:end', { deltas: [0, 0, 0, 0], scores: [10, 20, 30, 40] });
    expect(store.getState().handEnd?.scores).toEqual([10, 20, 30, 40]);
    expect(store.getState().table?.result).toEqual({ type: 'draw' });
    tx.serve('game:autoPlay', true);
    expect(store.getState().autoPlay).toBe(true);
    // 新的一局開始會清掉上一局的結算
    store.rematch();
    expect(store.getState().rematchRequested).toBe(true);
    tx.serve('game:start', makeFakeGame(4).start);
    expect(store.getState().handEnd).toBeNull();
    expect(store.getState().rematchRequested).toBe(false);
    expect(store.getState().table?.eventCount).toBe(0);
  });
});

describe('GameStore 節奏與音效事件', () => {
  it('有節奏時一筆一筆套用,提示排在事件之後,期限以收到的時間為準', () => {
    const { clock, tx, store, view, begin } = setup(0, () => 100);
    begin();
    const fx: Fx[] = [];
    store.onFx((f) => fx.push(f));
    tx.serve('game:events', { seq: 0, events: view.slice(0, 4) });
    tx.serve('game:turn', { seat: 0, options: null, timeoutMs: 5000 });
    const receivedAt = clock.now();
    expect(store.getState().table!.eventCount).toBe(1);
    expect(store.getState().turn).toBeNull();
    // 排隊中也要正確核對序號
    tx.serve('game:events', { seq: 2, events: view.slice(2, 4) });
    clock.advance(100);
    expect(store.getState().table!.eventCount).toBe(2);
    clock.advance(1000);
    expect(store.getState().table!.eventCount).toBe(4);
    expect(store.getState().turn?.deadline).toBe(receivedAt + 5000);
    expect(fx).toHaveLength(4);
    expect(fx[0]).toEqual({ type: 'deal' });
    expect(tx.resyncs).toBe(0);
  });

  it('快照重建不發音效事件', () => {
    const { tx, store, game, view } = setup(0);
    const fx: Fx[] = [];
    store.onFx((f) => fx.push(f));
    tx.serve('game:snapshot', { room: makeRoom(0), start: game.start, events: view, turn: null, claim: null, autoPlay: false });
    expect(fx).toHaveLength(0);
  });
});

describe('GameStore 大廳與連線', () => {
  it('單人練習:ack 帶回房間;若還在等待就自動開打', () => {
    const { tx, store } = setup();
    store.practice('standard');
    expect(store.getState().busy).toBe('practice');
    expect(tx.last('room:practice')?.[0]).toEqual({ aiLevel: 'standard' });
    tx.ack('room:practice', { ok: true, value: makeRoom(0, 'lobby') });
    expect(store.getState().busy).toBeNull();
    expect(store.getState().room?.id).toBe('4321');
    expect(tx.last('room:start')).toBeDefined();
  });

  it('加入失敗:記在 joinError;成功則清除', () => {
    const { tx, store } = setup();
    store.joinRoom('12');
    expect(store.getState().joinError?.message).toContain('4 位數字');
    expect(tx.last('room:join')).toBeUndefined();
    store.joinRoom('9999');
    tx.ack('room:join', { ok: false, error: 'room not found' });
    expect(store.getState().joinError).toEqual({ roomId: '9999', message: 'room not found', fromLink: false });
    expect(store.getState().room).toBeNull();
    store.joinRoom('4321');
    tx.ack('room:join', { ok: true, value: makeRoom(1, 'lobby') });
    expect(store.getState().joinError).toBeNull();
    expect(store.getState().room?.yourSeat).toBe(1);
  });

  it('分享連結:連上線後自動加入;已經在桌上(收到快照)就不重複加入', () => {
    const clock = new FakeClock();
    const tx = new FakeTransport();
    const store = new GameStore(tx, { timers: clock });
    store.setAutoJoin('1234');
    store.start();
    tx.online();
    expect(tx.last('room:join')).toBeUndefined();
    clock.advance(500);
    expect(tx.last('room:join')?.[0]).toBe('1234');
    tx.ack('room:join', { ok: false, error: '找不到房間' });
    expect(store.getState().joinError?.fromLink).toBe(true);

    const tx2 = new FakeTransport();
    const store2 = new GameStore(tx2, { timers: clock });
    store2.setAutoJoin('1234');
    store2.start();
    tx2.online();
    tx2.serve('game:snapshot', { room: makeRoom(0, 'lobby'), start: null, events: [], turn: null, claim: null, autoPlay: false });
    clock.advance(500);
    expect(tx2.last('room:join')).toBeUndefined();
  });

  it('離線時不送出並提示;斷線會解除待送狀態', () => {
    const { tx, store } = setup();
    tx.listener!.status('reconnecting');
    store.practice('novice');
    expect(tx.last('room:practice')).toBeUndefined();
    expect(store.getState().toast?.kind).toBe('error');
  });

  it('伺服器重啟通知;重連後等不到快照就回大廳', () => {
    const { clock, tx, store, begin } = setup();
    begin();
    tx.serve('server:restarting', undefined);
    expect(store.getState().restarting).toBe(true);
    tx.listener!.status('reconnecting');
    tx.listener!.status('online');
    expect(store.getState().restarting).toBe(false);
    expect(store.getState().room).not.toBeNull();
    clock.advance(3100);
    expect(store.getState().room).toBeNull();
    expect(store.getState().table).toBeNull();
  });

  it('重連後收到快照就留在桌上', () => {
    const { clock, tx, store, game, view, begin } = setup();
    begin();
    tx.listener!.status('reconnecting');
    tx.listener!.status('online');
    tx.serve('game:snapshot', { room: makeRoom(0), start: game.start, events: view.slice(0, 20), turn: null, claim: null, autoPlay: false });
    clock.advance(5000);
    expect(store.getState().room).not.toBeNull();
    expect(store.getState().table!.eventCount).toBe(20);
  });

  it('離開房間:通知伺服器並清空本地狀態', () => {
    const { tx, store, begin } = setup();
    begin();
    store.leave();
    expect(tx.last('room:leave')).toEqual([]);
    expect(store.getState().room).toBeNull();
    expect(store.getState().table).toBeNull();
  });

  it('回到等待室的 room:state 會清掉牌桌', () => {
    const { tx, store, view, begin } = setup();
    begin();
    tx.serve('game:events', { seq: 0, events: view.slice(0, 3) });
    tx.serve('room:state', makeRoom(0, 'lobby'));
    expect(store.getState().table).toBeNull();
  });
});
