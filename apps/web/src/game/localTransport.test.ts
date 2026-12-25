import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '@mj/protocol';
import { HIDDEN, applyEvent, createTable, seededRng } from '@mj/rules';
import type { GameEvent, GameStart, TableState } from '@mj/rules';
import { LOCAL_ONLY_MESSAGE, LocalTransport } from './localTransport';
import type { ServerEventName, ServerPayload, TransportListener } from './transport';

/** 模擬前端:照協定套用事件、核對序號,並從給的選項裡自動出牌。 */
function player(t: LocalTransport, seed: number, opts: { act?: boolean } = {}) {
  const rng = seededRng(seed);
  const s = {
    room: null as RoomState | null,
    table: null as TableState | null,
    start: null as GameStart | null,
    events: [] as GameEvent[],
    ends: [] as { deltas: number[]; scores: number[] }[],
    errors: [] as string[],
    seqErrors: [] as string[],
    leaks: 0,
    autoPlay: false,
    order: [] as string[],
  };
  const listener: TransportListener = {
    status: () => {},
    guest: () => {},
    event<E extends ServerEventName>(name: E, payload: ServerPayload<E>) {
      s.order.push(name);
      const p = payload as any;
      if (name === 'room:state') s.room = p;
      else if (name === 'game:start') {
        s.start = p;
        s.events = [];
        s.table = createTable(p, 0);
      } else if (name === 'game:events') {
        if (p.seq !== s.events.length) s.seqErrors.push(`expected ${s.events.length} got ${p.seq}`);
        for (const e of p.events as GameEvent[]) {
          s.events.push(e);
          applyEvent(s.table!, e);
          if (s.table!.phase === 'playing') {
            for (const seat of [1, 2, 3]) if (s.table!.hands[seat].some((x) => x !== HIDDEN)) s.leaks++;
            if (e.type === 'draw' && e.seat !== 0 && e.tile !== HIDDEN) s.leaks++;
          }
        }
      } else if (name === 'game:turn') {
        if (opts.act !== false && p.options && p.seat === 0) {
          const o = p.options;
          t.send('game:action', o.canWin ? { type: 'win' } : { type: 'discard', tile: o.discards[Math.floor(rng() * o.discards.length)] });
        }
      } else if (name === 'game:claim') {
        if (opts.act !== false) {
          const o = p.options;
          if (o.canWin) t.send('game:claim', { type: 'win' });
          else if (o.canPong && rng() < 0.5) t.send('game:claim', { type: 'pong' });
          else if (o.chi.length && rng() < 0.5) t.send('game:claim', { type: 'chi', tiles: o.chi[0] });
          else t.send('game:claim', { type: 'pass' });
        }
      } else if (name === 'game:end') s.ends.push(p);
      else if (name === 'game:autoPlay') s.autoPlay = p;
      else if (name === 'room:error') s.errors.push(p);
    },
  };
  t.open(listener);
  return s;
}

describe('LocalTransport(單機:規則與電腦在瀏覽器裡跑)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('連打 30 局:每局都結束、序號連續、輸贏總和為 0、看不到別家暗牌', async () => {
    const t = new LocalTransport({ botDelayMs: 0, rng: seededRng(11) });
    const s = player(t, 5);
    let acked: RoomState | null = null;
    t.send('room:practice', { aiLevel: 'novice' }, (r) => {
      if (r.ok) acked = r.value;
    });
    expect(acked!.phase).toBe('playing');
    expect(s.order.slice(0, 4)).toEqual(['room:state', 'game:start', 'game:autoPlay', 'game:events']);
    const dealers: number[] = [];
    for (let hand = 1; hand <= 30; hand++) {
      await vi.runAllTimersAsync();
      expect(s.ends.length).toBe(hand);
      expect(s.room!.phase).toBe('result');
      expect(s.table!.phase).toBe('ended');
      const end = s.ends[hand - 1];
      expect(end.deltas.reduce((a, b) => a + b, 0)).toBe(0);
      expect(end.scores.reduce((a, b) => a + b, 0)).toBe(0);
      dealers.push(s.start!.dealer);
      // 輪莊:莊家胡或流局連莊,否則換下家
      const r = s.table!.result!;
      const keeps = r.type === 'draw' || r.seat === s.start!.dealer;
      const prev = s.start!;
      t.send('room:rematch');
      expect(s.start).toBe(prev); // 不會在 send 裡同步開新局
      await vi.advanceTimersByTimeAsync(0);
      expect(s.start!.dealer).toBe(keeps ? prev.dealer : (prev.dealer + 1) % 4);
      expect(s.start!.dealerStreak).toBe(keeps ? prev.dealerStreak + 1 : 0);
    }
    expect(s.seqErrors).toEqual([]);
    expect(s.errors).toEqual([]);
    expect(s.leaks).toBe(0);
    expect(new Set(dealers).size).toBeGreaterThan(1);
  });

  it('不出牌:逾時自動打一張,連續兩次後轉託管並把這局打完', async () => {
    const t = new LocalTransport({ botDelayMs: 0, rng: seededRng(3), turnMs: 5000, claimMs: 2000 });
    const s = player(t, 1, { act: false });
    t.send('room:practice', { aiLevel: 'standard' }, () => {});
    await vi.runAllTimersAsync();
    expect(s.autoPlay).toBe(true);
    expect(s.ends.length).toBe(1);
    expect(s.errors).toEqual([]);
  });

  it('非法動作回 room:error、狀態不變;多人房間功能明確拒絕', async () => {
    const t = new LocalTransport({ botDelayMs: 0, rng: seededRng(8) });
    const s = player(t, 1, { act: false });
    t.send('room:practice', { aiLevel: 'novice' }, () => {});
    const n = s.events.length;
    // 莊家是座位 0(玩家):打一張不在選項裡的牌
    const hand = s.table!.hands[0];
    const missing = [...Array(34).keys()].find((x) => !hand.includes(x))!;
    t.send('game:action', { type: 'discard', tile: missing });
    expect(s.errors.length).toBe(1);
    expect(s.events.length).toBe(n);
    let res: unknown = null;
    t.send('room:create', {}, (r) => (res = r));
    expect(res).toEqual({ ok: false, error: LOCAL_ONLY_MESSAGE });
    t.send('room:join', '1234', (r) => (res = r));
    expect(res).toEqual({ ok: false, error: LOCAL_ONLY_MESSAGE });
  });

  it('離開後不再送事件', async () => {
    const t = new LocalTransport({ botDelayMs: 10, rng: seededRng(2) });
    const s = player(t, 1);
    t.send('room:practice', { aiLevel: 'novice' }, () => {});
    await vi.advanceTimersByTimeAsync(50);
    t.send('room:leave');
    const n = s.order.length;
    await vi.runAllTimersAsync();
    expect(s.order.length).toBe(n);
  });
});
