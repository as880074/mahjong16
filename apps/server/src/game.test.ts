import { afterEach, describe, expect, it } from 'vitest';
import { Game, HIDDEN, fullWall, replay, seededRng, shuffle, viewEvent } from '@mj/rules';
import type { GameEvent, Seat, Tile } from '@mj/rules';
import type { MemoryStore } from './store';
import { connectClient, gameImplemented, randomPolicy, startServer, testAi, waitFor } from './testkit';
import type { Harness, TestClient } from './testkit';

/**
 * 接真的規則引擎跑完整牌局。規則引擎是另一條線平行開發的,
 * 還是介面樁(建構就丟 'not implemented')時整組跳過。
 */
const real = gameImplemented();
const d = real ? describe : describe.skip;

let h: Harness;
afterEach(async () => {
  await h?.stop();
});

const hands = (h: Harness) => (h.srv.store as MemoryStore).hands;

/** 驗證某座位收到的所有封包都沒有洩漏別家暗牌。回傳檢查過的事件數。 */
function assertNoLeak(c: TestClient, seat: Seat, omniscient: GameEvent[], untilSeq = Infinity): number {
  let checked = 0;
  const check = (e: GameEvent, seq: number) => {
    checked++;
    // 1) 必須正好等於全知事件經 viewEvent 遮蔽後的樣子
    expect(e).toEqual(viewEvent(omniscient[seq], seat));
    // 2) 不依賴 viewEvent 的獨立檢查
    if (e.type === 'deal') {
      e.hands.forEach((hand, s) => {
        expect(hand.length).toBe(16);
        if (s !== seat) expect(hand.every((t) => t === HIDDEN)).toBe(true);
        else expect(hand.every((t) => t >= 0)).toBe(true);
      });
    } else if (e.type === 'draw') {
      if (e.seat !== seat) expect(e.tile).toBe(HIDDEN);
      else expect(e.tile).toBe((omniscient[seq] as any).tile);
    } else if (e.type === 'meld' && e.meld.type === 'concealedKong' && e.seat !== seat) {
      expect(e.meld.tiles).toEqual([HIDDEN, HIDDEN, HIDDEN, HIDDEN]);
    } else if (e.type === 'win' || e.type === 'drawGame') {
      // 攤牌只會是最後一筆
      expect(seq).toBe(omniscient.length - 1);
    }
  };
  for (const p of c.packets) {
    if (p.ev === 'game:events') {
      const b = p.args[0] as { seq: number; events: GameEvent[] };
      b.events.forEach((e, i) => b.seq + i < untilSeq && check(e, b.seq + i));
    } else if (p.ev === 'game:snapshot') {
      (p.args[0] as { events: GameEvent[] }).events.forEach((e, i) => i < untilSeq && check(e, i));
    } else if (p.ev === 'game:turn') {
      const n = p.args[0] as { seat: Seat; options: unknown };
      if (n.seat !== seat) expect(n.options).toBeNull();
      else expect(n.options).not.toBeNull();
    } else if (p.ev === 'game:claim') {
      expect((p.args[0] as any).options.from).not.toBe(seat);
    } else {
      expect(['room:state', 'game:start', 'game:end', 'game:autoPlay', 'room:error']).toContain(p.ev);
      if (p.ev === 'game:start') expect(Object.keys(p.args[0] as object).sort()).toEqual(['dealer', 'dealerStreak', 'dice', 'roundWind']);
    }
  }
  return checked;
}

d('完整牌局(真規則引擎)', () => {
  it('單人練習:打完一局、分數總和為 0、紀錄入庫;再來一局且輪莊正確', async () => {
    h = await startServer({ rngSeed: 20240, ai: testAi() });
    const me = await connectClient(h);
    me.policy = randomPolicy(1);
    const r = await me.practice('standard');
    if (!r.ok) throw new Error(r.error);
    expect(r.value).toMatchObject({ practice: true, phase: 'playing', handNo: 1, yourSeat: 0, hostSeat: 0 });
    expect(r.value.config.aiLevel).toBe('standard');
    expect(r.value.seats.map((s) => s!.isBot)).toEqual([false, true, true, true]);
    const names = r.value.seats.slice(1).map((s) => s!.name);
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(n).toMatch(/^電腦・/);

    let dealer: Seat = 0;
    let streak = 0;
    let passes = 0;
    for (let hand = 1; hand <= 5; hand++) {
      await waitFor(() => me.ends.length === hand, `hand ${hand} end`, 20000);
      await h.srv.rooms.flushSaves();
      const end = me.ends[hand - 1];
      expect(end.deltas.reduce((a, b) => a + b, 0)).toBe(0);
      expect(end.scores.reduce((a, b) => a + b, 0)).toBe(0);
      await waitFor(() => me.room?.phase === 'result', 'result phase');
      expect(me.room!.seats.map((s) => s!.score)).toEqual(end.scores);
      expect(me.seqErrors).toEqual([]);
      expect(me.errors).toEqual([]);

      // 入庫的是全知紀錄
      expect(hands(h).length).toBe(hand);
      const rec = hands(h)[hand - 1];
      expect(rec).toMatchObject({ roomId: r.value.id, handNo: hand });
      expect(rec.start).toEqual(me.starts[hand - 1]);
      expect(rec.start).toMatchObject({ dealer, dealerStreak: streak, roundWind: Math.floor(passes / 4) % 4 });
      expect(rec.players.map((p) => p.isBot)).toEqual([false, true, true, true]);
      expect(rec.players[0].userId).toBe(me.guest.id);
      expect(rec.result.deltas).toEqual(end.deltas);
      const last = rec.events[rec.events.length - 1];
      expect(['win', 'drawGame']).toContain(last.type);
      expect((rec.events[0] as any).hands.every((x: Tile[]) => x.every((t) => t >= 0))).toBe(true);
      // 客戶端重建的牌桌 = 伺服器紀錄以該座位視角重播
      expect(me.events.length).toBe(rec.events.length);
      expect(me.table).toEqual(replay(rec.start, rec.events.map((e) => viewEvent(e, 0)), 0));
      if (last.type === 'win') expect(end.deltas).toEqual(last.deltas);
      else expect(end.deltas).toEqual([0, 0, 0, 0]);

      // 預期的下一局莊家
      if (last.type !== 'win' || last.seat === dealer) streak += 1;
      else {
        dealer = ((dealer + 1) % 4) as Seat;
        streak = 0;
        passes += 1;
      }
      if (hand < 5) me.socket.emit('room:rematch');
    }
    expect(me.starts.length).toBe(5);
    expect(h.logs).toEqual([]);
  });

  it('資安:整局收到的封包裡,結束前看不到任何別家暗牌', async () => {
    let total = 0;
    for (const seed of [11, 12, 13]) {
      h = await startServer({ rngSeed: seed, ai: testAi() });
      const me = await connectClient(h);
      me.policy = randomPolicy(seed);
      await me.practice();
      await waitFor(() => me.ends.length === 1, 'hand end', 20000);
      await h.srv.rooms.flushSaves();
      const rec = hands(h)[0];
      const n = assertNoLeak(me, 0, rec.events);
      expect(n).toBe(rec.events.length);
      total += n;
      // 結束前的事件裡,別家手牌在我這邊重播出來全是 HIDDEN
      const before = replay(rec.start, me.events.slice(0, -1), 0);
      for (const s of [1, 2, 3]) expect(before.hands[s].every((t) => t === HIDDEN)).toBe(true);
      expect(before.hands[0].every((t) => t >= 0)).toBe(true);
      await h.stop();
    }
    expect(total).toBeGreaterThan(100);
  });

  it('資安:別家的暗槓對我是 4 張 HIDDEN(指定牌牆)', async () => {
    // 1 號起手有四張一萬,輪到他就暗槓。
    const wall = shuffle(fullWall(), seededRng(99));
    const want = [16, 17, 18, 19];
    for (const pos of want) {
      if (wall[pos] === 0) continue;
      const j = wall.findIndex((t, i) => t === 0 && !want.includes(i));
      [wall[pos], wall[j]] = [wall[j], wall[pos]];
    }
    h = await startServer({ createGame: (o) => new Game({ ...o, wall }), ai: testAi() });
    const cs = await Promise.all([0, 1, 2, 3].map(() => connectClient(h)));
    const r = await cs[0].create();
    if (!r.ok) throw new Error(r.error);
    for (const c of cs.slice(1)) {
      await c.join(r.value.id);
      c.socket.emit('room:ready', true);
    }
    await waitFor(() => cs[0].room?.seats.every((s, i) => s && (i === 0 || s.ready)) === true, 'all ready');
    // 不搶牌,確保輪得到 1 號
    const calm = (seed: number) => {
      const p = randomPolicy(seed, { kongs: true });
      return { turn: p.turn, claim: () => ({ type: 'pass' as const }) };
    };
    cs.forEach((c, i) => (c.policy = calm(i + 1)));
    expect(await cs[0].startGame()).toEqual({ ok: true, value: null });
    await waitFor(() => cs.every((c) => c.ends.length === 1), 'hand end', 20000);
    await h.srv.rooms.flushSaves();
    const rec = hands(h)[0];
    const kong = rec.events.findIndex((e) => e.type === 'meld' && e.meld.type === 'concealedKong' && e.seat === 1);
    expect(kong).toBeGreaterThan(0);
    expect((rec.events[kong] as any).meld.tiles).toEqual([0, 0, 0, 0]);
    for (const c of cs) {
      const seat = c.seat;
      expect(assertNoLeak(c, seat, rec.events)).toBe(rec.events.length);
      const seen = (c.events[kong] as any).meld.tiles;
      expect(seen).toEqual(seat === 1 ? [0, 0, 0, 0] : [-1, -1, -1, -1]);
    }
  });

  it('四位真人在私人房打完一局,四個視角各自一致', async () => {
    h = await startServer({ rngSeed: 4242, ai: testAi() });
    const cs = await Promise.all([0, 1, 2, 3].map(() => connectClient(h)));
    const r = await cs[0].create({ base: 50, perTai: 20 });
    if (!r.ok) throw new Error(r.error);
    for (const c of cs.slice(1)) {
      expect(await c.join(r.value.id)).toMatchObject({ ok: true });
      c.socket.emit('room:ready', true);
    }
    await waitFor(() => cs[0].room?.seats.every((s, i) => s && (i === 0 || s.ready)) === true, 'all ready');
    cs.forEach((c, i) => (c.policy = randomPolicy(100 + i, { kongs: true })));
    expect(await cs[0].startGame()).toEqual({ ok: true, value: null });

    for (let hand = 1; hand <= 2; hand++) {
      await waitFor(() => cs.every((c) => c.ends.length === hand), `hand ${hand} end`, 20000);
      await h.srv.rooms.flushSaves();
      const rec = hands(h)[hand - 1];
      expect(rec.players.every((p) => !p.isBot)).toBe(true);
      for (const c of cs) {
        expect(c.seqErrors).toEqual([]);
        expect(c.errors).toEqual([]);
        expect(c.ends[hand - 1]).toEqual(cs[0].ends[hand - 1]);
        expect(c.table).toEqual(replay(rec.start, rec.events.map((e) => viewEvent(e, c.seat)), c.seat));
        expect(c.table!.phase).toBe('ended');
      }
      expect(cs[0].ends[hand - 1].scores.reduce((a, b) => a + b, 0)).toBe(0);
      if (hand === 1) {
        // 要四個人都按才會開下一局
        for (const c of cs.slice(0, 3)) c.socket.emit('room:rematch');
        await waitFor(() => cs[3].room?.seats.slice(0, 3).every((s) => s!.ready) === true, 'rematch votes visible');
        expect(cs[3].room!.phase).toBe('result');
        expect(cs[3].starts.length).toBe(1);
        cs[3].socket.emit('room:rematch');
      }
    }
    expect(h.logs).toEqual([]);
  });

  it('重連:快照重播出與斷線前相同的牌桌,之後序號連續;舊連線被踢', async () => {
    h = await startServer({ rngSeed: 777, ai: testAi() });
    const me = await connectClient(h);
    const policy = randomPolicy(5);
    // 自動打到中盤,在輪到自己時停手
    let frozen = false;
    me.policy = {
      turn: (c, o) => {
        if (c.events.length > 40) {
          frozen = true;
          return null;
        }
        return policy.turn(c, o);
      },
      claim: policy.claim,
    };
    const r = await me.practice();
    if (!r.ok) throw new Error(r.error);
    await waitFor(() => frozen || me.ends.length > 0, 'mid-hand freeze', 20000);
    expect(frozen).toBe(true);
    expect(me.turn).toMatchObject({ seat: 0 });
    const table = structuredClone(me.table!);
    const count = me.events.length;
    const turn = me.turn!;
    expect(table.phase).toBe('playing');

    // 同帳號第二條連線
    const again = await connectClient(h, me.guest);
    await waitFor(() => again.snapshots.length === 1, 'snapshot');
    await waitFor(() => me.disconnected, 'old socket kicked');
    const snap = again.snapshots[0];
    expect(snap.room).toMatchObject({ id: r.value.id, yourSeat: 0, phase: 'playing', handNo: 1 });
    expect(snap.room.seats[0]!.connected).toBe(true);
    expect(snap.start).toEqual(me.start);
    expect(snap.events.length).toBe(count);
    expect(replay(snap.start!, snap.events, 0)).toEqual(table);
    expect(snap.autoPlay).toBe(false); // 被取代不算斷線
    expect(snap.claim).toBeNull();
    expect(snap.turn!.seat).toBe(0);
    expect(snap.turn!.options).toEqual(turn.options);
    expect(snap.turn!.timeoutMs).toBeGreaterThan(0);
    expect(snap.turn!.timeoutMs).toBeLessThanOrEqual(turn.timeoutMs);

    // 新連線接著打完;TestClient 會核對每一批的 seq
    again.play(policy);
    await waitFor(() => again.ends.length === 1, 'hand end', 20000);
    expect(again.seqErrors).toEqual([]);
    const firstBatch = again.packets.find((p) => p.ev === 'game:events')!.args[0] as { seq: number };
    expect(firstBatch.seq).toBe(count);
    await h.srv.rooms.flushSaves();
    const rec = hands(h)[0];
    expect(again.table).toEqual(replay(rec.start, rec.events.map((e) => viewEvent(e, 0)), 0));
    // 舊連線在被踢之後沒有再收到任何東西
    expect(me.events.length).toBe(count);
    expect(assertNoLeak(again, 0, rec.events)).toBe(rec.events.length);
  });

  it('真的斷線:進入託管由電腦代打,回來時快照 autoPlay=true,可關閉', async () => {
    h = await startServer({ rngSeed: 31, ai: testAi(), botDelayMs: 3 });
    const me = await connectClient(h);
    const r = await me.practice();
    if (!r.ok) throw new Error(r.error);
    await waitFor(() => me.turn !== null, 'first turn');
    const count = me.events.length;
    me.socket.disconnect();
    // 沒有人在線上,牌局仍由電腦繼續
    const room = h.srv.rooms.rooms.get(r.value.id)!;
    await waitFor(() => room.game!.events.length > count + 12 || room.phase === 'result', 'game goes on');
    const again = await connectClient(h, me.guest);
    await waitFor(() => again.snapshots.length === 1, 'snapshot');
    const snap = again.snapshots[0];
    expect(snap.events.length).toBeGreaterThan(count);
    if (snap.room.phase === 'playing') {
      expect(snap.autoPlay).toBe(true);
      again.socket.emit('game:autoPlay', false);
      await waitFor(() => again.autoPlay === false, 'autoPlay off');
    }
    again.play(randomPolicy(3));
    await waitFor(() => again.ends.length === 1 || again.room?.phase === 'result', 'hand end', 20000);
    expect(again.seqErrors).toEqual([]);
    await h.srv.rooms.flushSaves();
    const rec = hands(h)[0];
    expect(again.table).toEqual(replay(rec.start, rec.events.map((e) => viewEvent(e, 0)), 0));
  });

  it('不合法的動作:回 room:error,牌局狀態不變', async () => {
    h = await startServer({ rngSeed: 5150, ai: testAi(), botDelayMs: 5 });
    const me = await connectClient(h);
    const r = await me.practice();
    if (!r.ok) throw new Error(r.error);
    await waitFor(() => !!me.turn?.options, 'my first turn');
    const room = h.srv.rooms.rooms.get(r.value.id)!;
    const g = room.game!;
    const count = g.events.length;
    const opts = me.turn!.options!;
    const notInHand = [...Array(34).keys()].find((t) => !opts.discards.includes(t))!;
    const s = me.socket as any;
    let expected = 0;
    const bad = async (ev: string, ...args: unknown[]) => {
      s.emit(ev, ...args);
      expected++;
      await waitFor(() => me.errors.length === expected, `error #${expected} for ${ev} ${JSON.stringify(args)}`);
      expect(g.events.length).toBe(count);
      expect(g.phase).toBe('turn');
      expect(g.turnSeat).toBe(0);
    };
    // 型別/格式錯
    await bad('game:action', { type: 'discard', tile: '5' });
    await bad('game:action', { type: 'discard', tile: 34 });
    await bad('game:action', { type: 'discard', tile: -1 });
    await bad('game:action', { type: 'discard', tile: 1.5 });
    await bad('game:action', { type: 'discard', tile: opts.discards[0], extra: true });
    await bad('game:action', { type: 'fly' });
    await bad('game:action', 'discard');
    await bad('game:action', null);
    await bad('game:action', [{ type: 'win' }]);
    await bad('game:claim', { type: 'chi', tiles: [1] });
    await bad('game:claim', { type: 'chi', tiles: [1, 2, 3] });
    await bad('game:claim', { type: 'pong', tile: 3 });
    await bad('game:autoPlay', 1);
    // 沒被提供的選項
    await bad('game:action', { type: 'discard', tile: notInHand });
    if (!opts.canWin) await bad('game:action', { type: 'win' });
    const noKong = [...Array(34).keys()].find((t) => !opts.concealedKongs.includes(t))!;
    await bad('game:action', { type: 'concealedKong', tile: noKong });
    await bad('game:action', { type: 'addedKong', tile: noKong });
    // 現在是出牌階段:晚到/多餘的回應會被安靜忽略(不回錯誤,狀態不變;下面的 bad() 會確認事件數沒變)
    s.emit('game:claim', { type: 'pass' });
    s.emit('game:claim', { type: 'win' });
    // 對局中不能 ready / rematch
    await bad('room:ready', true);
    await bad('room:rematch');

    // 合法出牌後就不是我的回合了:再出牌要被拒
    const before = me.errors.length;
    me.socket.emit('game:action', { type: 'discard', tile: opts.discards[0] });
    me.socket.emit('game:action', { type: 'discard', tile: opts.discards[0] });
    await waitFor(() => me.errors.length === before + 1, 'out-of-turn rejected');
    expect(g.events[count]).toEqual({ type: 'discard', seat: 0, tile: opts.discards[0] });
    expect(g.events.filter((e) => e.type === 'discard' && e.seat === 0).length).toBe(1);
    expect(me.seqErrors).toEqual([]);
    expect(h.logs).toEqual([]);
  });
});

describe('規則引擎探測', () => {
  it('回報這次是否接了真的 Game', () => {
    expect(typeof real).toBe('boolean');
    if (!real) console.warn('[server tests] @mj/rules Game 尚未實作,完整牌局整合測試已跳過');
  });
});
