import { describe, expect, it } from 'vitest';
import type { GameOptions, Seat } from '@mj/rules';
import { replay, seededRng } from '@mj/rules';
import type { GameSnapshot } from '@mj/protocol';
import { ManualClock } from './clock';
import { RoomManager, defaultGameFactory } from './rooms';
import { MemoryStore } from './store';
import { FakeConn, FakeGame, gameImplemented, simpleAi, testAi } from './testkit';
import type { FakeGameScript } from './testkit';

const TURN = 20000;
const CLAIM = 10000;

function setup(scripts: FakeGameScript[] = [{}], botDelayMs = 0) {
  const clock = new ManualClock();
  const store = new MemoryStore();
  const logs: string[] = [];
  const created: GameOptions[] = [];
  const games: FakeGame[] = [];
  let n = 0;
  const mgr = new RoomManager({
    store,
    clock,
    rng: seededRng(7),
    createGame: (o) => {
      created.push({ ...o });
      const g = new FakeGame(o, scripts[Math.min(n++, scripts.length - 1)]);
      games.push(g);
      return g;
    },
    ai: simpleAi,
    botDelayMs,
    graceMs: 60000,
    defaultConfig: {},
    log: (m, e) => logs.push(`${m} ${e ?? ''}`),
  });
  return { clock, store, mgr, logs, created, games };
}

/** 開一間房:humans 位真人(依序坐 0..),其餘補電腦,並開打。 */
function startRoom(mgr: RoomManager, humans: number) {
  const conns = Array.from({ length: humans }, (_, i) => new FakeConn(`u${i}`));
  for (const c of conns) mgr.connect(c);
  let roomId = '';
  mgr.create(conns[0], {}, (r: any) => (roomId = r.value.id));
  for (const c of conns.slice(1)) {
    mgr.join(c, roomId, () => {});
    mgr.ready(c, true);
  }
  let started: any = null;
  mgr.start(conns[0], (r: any) => (started = r));
  expect(started).toEqual({ ok: true, value: null });
  return { conns, room: mgr.rooms.get(roomId)! };
}

describe('計時與託管(假時鐘)', () => {
  it('出牌逾時會自動打牌;時間沒到不會動', () => {
    const { clock, mgr } = setup();
    const { conns } = startRoom(mgr, 1);
    const me = conns[0];
    expect(me.last('game:turn')).toMatchObject({ seat: 0, timeoutMs: TURN });
    expect(me.last('game:turn').options.discards.length).toBeGreaterThan(0);
    const before = me.gameEvents().length;

    clock.advance(TURN - 1);
    expect(me.gameEvents().length).toBe(before);

    clock.advance(1);
    const evs = me.gameEvents().slice(before);
    expect(evs[0]).toMatchObject({ type: 'discard', seat: 0 });
    // 逾時一次還不會進託管
    expect(me.of('game:autoPlay').filter((x) => x === true)).toEqual([]);
    // 電腦(延遲 0)接著打完一輪,又輪到我
    expect(me.last('game:turn')).toMatchObject({ seat: 0, timeoutMs: TURN });
    expect(me.last('game:turn').options).not.toBeNull();
  });

  it('逾時時打出的是剛摸進來的那張(電腦選擇失敗時的後備)', () => {
    const s = setup();
    // 讓 AI 壞掉,強迫走後備路徑
    (s.mgr as any).o.ai = {
      chooseAction: () => {
        throw new Error('boom');
      },
      chooseClaim: () => ({ type: 'pass' }),
    };
    const { conns } = startRoom(s.mgr, 4);
    const drawn = conns[0].gameEvents().find((e) => e.type === 'draw' && e.seat === 0) as any;
    s.clock.advance(TURN);
    const d = conns[0].gameEvents().find((e) => e.type === 'discard') as any;
    expect(d).toMatchObject({ seat: 0, tile: drawn.tile });
  });

  it('能自摸時逾時會自動胡', () => {
    const { clock, mgr, store } = setup([{ winner: 0 }]);
    const { conns } = startRoom(mgr, 1);
    expect(conns[0].last('game:turn').options.canWin).toBe(true);
    clock.advance(TURN);
    expect(conns[0].last('game:end')).toEqual({ deltas: [30, -10, -10, -10], scores: [30, -10, -10, -10] });
    expect(store.hands.length).toBe(1);
  });

  it('連續兩次逾時進入託管,之後立即代打;手動關閉後恢復計時', () => {
    const { clock, mgr } = setup([{ maxDraws: 40 }]);
    const { conns } = startRoom(mgr, 1);
    const me = conns[0];
    clock.advance(TURN);
    expect(me.of('game:autoPlay')).toEqual([false]); // 開局時的重設
    clock.advance(TURN - 1);
    expect(me.of('game:autoPlay')).toEqual([false]);
    clock.advance(1);
    expect(me.of('game:autoPlay')).toEqual([false, true]);

    // 託管中:不用等 20 秒,時間一動就一路打到流局
    clock.advance(5);
    const myDiscards = me.gameEvents().filter((e) => e.type === 'discard' && e.seat === 0).length;
    expect(myDiscards).toBeGreaterThan(2);
    expect(me.of('game:end').length).toBe(1);
  });

  it('中間有手動出牌就不算連續逾時', () => {
    const { clock, mgr } = setup([{ maxDraws: 40 }]);
    const { conns } = startRoom(mgr, 1);
    const me = conns[0];
    clock.advance(TURN); // 第一次逾時
    mgr.action(me, { type: 'discard', tile: me.last('game:turn').options.discards[0] });
    clock.advance(0);
    clock.advance(TURN); // 又逾時,但不是連續
    expect(me.of('game:autoPlay')).toEqual([false]);
    clock.advance(TURN); // 這次才是連續第二次
    expect(me.of('game:autoPlay')).toEqual([false, true]);
  });

  it('game:autoPlay 開關:開啟後立即代打並回報,關閉後重新給完整時限', () => {
    const { clock, mgr } = setup([{ maxDraws: 8 }], 700);
    const { conns } = startRoom(mgr, 4);
    const me = conns[0];
    clock.advance(5000);
    mgr.autoPlay(me, true);
    expect(me.last('game:autoPlay')).toBe(true);
    const before = me.gameEvents().length;
    clock.advance(699);
    expect(me.gameEvents().length).toBe(before);
    clock.advance(1);
    expect(me.gameEvents()[before]).toMatchObject({ type: 'discard', seat: 0 });

    // 其他三家是真人,各等 20 秒逾時
    clock.advance(TURN * 3);
    expect(me.last('game:turn').seat).toBe(0);
    mgr.autoPlay(me, false);
    expect(me.last('game:autoPlay')).toBe(false);
    expect(me.last('game:turn')).toMatchObject({ seat: 0, timeoutMs: TURN });
    const n = me.gameEvents().length;
    clock.advance(TURN - 1);
    expect(me.gameEvents().length).toBe(n);
    clock.advance(1);
    expect(me.gameEvents().length).toBeGreaterThan(n);
    mgr.autoPlay(me, 'yes' as any);
    expect(me.last('room:error')).toBeTruthy();
  });

  it('回應逾時視為過;選項只送給有選項的座位', () => {
    const { clock, mgr } = setup([{ claimSeat: 2, maxDraws: 6 }]);
    const { conns } = startRoom(mgr, 4);
    const [a, b, c, d] = conns;
    mgr.action(a, { type: 'discard', tile: a.last('game:turn').options.discards[0] });
    expect(c.last('game:claim')).toMatchObject({ timeoutMs: CLAIM, options: { from: 0 } });
    for (const x of [a, b, d]) expect(x.of('game:claim')).toEqual([]);
    const n = b.gameEvents().length;

    clock.advance(CLAIM - 1);
    expect(b.gameEvents().length).toBe(n);
    // 不是自己被問的人回應:安靜忽略(可能只是晚到),不回錯誤、狀態不變
    mgr.claim(b, { type: 'pass' });
    expect(b.last('room:error')).toBeFalsy();
    // 沒被提供的選項會被拒,而且狀態不變
    mgr.claim(c, { type: 'pong' });
    expect(c.last('room:error')).toBeTruthy();
    expect(b.gameEvents().length).toBe(n);

    clock.advance(1);
    expect(b.gameEvents()[n]).toMatchObject({ type: 'draw', seat: 1 });
    expect(b.last('game:turn')).toMatchObject({ seat: 1 });
    // 回應逾時不計入「連續逾時」
    expect(c.of('game:autoPlay')).toEqual([false]);
  });

  it('主動回應 pass 立刻繼續,且舊計時器不會再觸發', () => {
    const { clock, mgr, logs } = setup([{ claimSeat: 2, maxDraws: 6 }]);
    const { conns } = startRoom(mgr, 4);
    const [a, b, c] = conns;
    mgr.action(a, { type: 'discard', tile: a.last('game:turn').options.discards[0] });
    mgr.claim(c, { type: 'pass' });
    expect(b.last('game:turn')).toMatchObject({ seat: 1 });
    const n = b.gameEvents().length;
    clock.advance(CLAIM);
    expect(b.gameEvents().length).toBe(n);
    expect(logs).toEqual([]);
  });

  it('斷線即託管;重連快照帶剩餘時間與 autoPlay,序號連續', () => {
    const { clock, mgr } = setup([{ claimSeat: 1, maxDraws: 30 }], 700);
    const { conns, room } = startRoom(mgr, 2);
    const [a, b] = conns;
    // a 打牌 → b 被問
    mgr.action(a, { type: 'discard', tile: a.last('game:turn').options.discards[0] });
    clock.advance(4000);
    const b2 = new FakeConn('u1');
    mgr.connect(b2);
    expect(b.kicked).toBe(true);
    mgr.disconnect(b); // 舊連線的斷線事件不該影響新連線
    expect(room.seats[1]!.connected).toBe(true);
    let snap: GameSnapshot = b2.last('game:snapshot');
    expect(snap.autoPlay).toBe(false);
    expect(snap.claim).toMatchObject({ timeoutMs: CLAIM - 4000 });
    expect(snap.turn).toBeNull();
    expect(snap.events).toEqual(b.gameEvents());
    expect(replay(snap.start!, snap.events, 1).eventCount).toBe(snap.events.length);

    // 真的斷線 → 託管,700ms 後代為回應
    mgr.disconnect(b2);
    expect(room.seats[1]!.autoPlay).toBe(true);
    expect(a.last('room:state').seats[1].connected).toBe(false);
    clock.advance(700);
    expect(a.last('game:turn').seat).toBe(1);

    const b3 = new FakeConn('u1');
    mgr.connect(b3);
    snap = b3.last('game:snapshot');
    expect(snap.autoPlay).toBe(true);
    expect(snap.turn).toMatchObject({ seat: 1 });
    expect(snap.turn!.options).not.toBeNull();
    expect(snap.events.length).toBe(a.gameEvents().length);
    expect(replay(snap.start!, snap.events, 1).hands[1]).toEqual(room.game!.view(1).hands[1]);
    const count = snap.events.length;
    clock.advance(700);
    const batches = b3.of('game:events');
    expect(batches[0].seq).toBe(count);
    let next = count;
    for (const bt of batches) {
      expect(bt.seq).toBe(next);
      next += bt.events.length;
    }
  });

  it('沒有真人連線時,房間在寬限期後回收;期間回來就取消', () => {
    const { clock, mgr } = setup([{ maxDraws: 400 }], 700);
    const { conns, room } = startRoom(mgr, 1);
    mgr.disconnect(conns[0]);
    clock.advance(59000);
    expect(mgr.rooms.has(room.id)).toBe(true);
    const again = new FakeConn('u0');
    mgr.connect(again);
    clock.advance(59000);
    expect(mgr.rooms.has(room.id)).toBe(true);
    mgr.disconnect(again);
    clock.advance(60000);
    expect(mgr.rooms.has(room.id)).toBe(false);
    expect(mgr.roomOf('u0')).toBeUndefined();
    expect(clock.pending).toBe(0);
  });
});

describe('輪莊(假牌局)', () => {
  function playHands(winners: (Seat | null)[]) {
    const s = setup(winners.map((w) => ({ winner: w, maxDraws: 4 })));
    const { conns, room } = startRoom(s.mgr, 1);
    for (let i = 0; i < winners.length; i++) {
      s.clock.advance(0);
      // 我是 0 號;電腦自己會胡/打,我這邊逾時自動處理
      for (let k = 0; k < 10 && room.phase === 'playing'; k++) s.clock.advance(TURN);
      expect(room.phase).toBe('result');
      if (i < winners.length - 1) s.mgr.rematch(conns[0]);
    }
    return { ...s, conns, room };
  }

  it('莊家胡或流局連莊,閒家胡輪莊;四家都做過莊換圈風', () => {
    //            莊0胡  流局   1胡→莊1  0胡→莊2  2胡(連) 0胡→莊3 1胡→莊0+圈風  流局
    const winners: (Seat | null)[] = [0, null, 1, 0, 2, 0, 1, null, null];
    const { created, conns, room, store } = playHands(winners);
    expect(created.map((o) => [o.dealer, o.dealerStreak, o.roundWind])).toEqual([
      [0, 0, 0],
      [0, 1, 0],
      [0, 2, 0],
      [1, 0, 0],
      [2, 0, 0],
      [2, 1, 0],
      [3, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
    ]);
    expect(conns[0].of('game:start').map((g) => g.dealer)).toEqual([0, 0, 0, 1, 2, 2, 3, 0, 0]);
    expect(room.handNo).toBe(9);
    expect(store.hands.map((h) => h.handNo)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const scores = conns[0].last('game:end').scores as number[];
    expect(scores.reduce((a, b) => a + b, 0)).toBe(0);
    expect(conns[0].last('room:state')).toMatchObject({ phase: 'result', handNo: 9 });
    expect(created[0]).toMatchObject({ base: 100, perTai: 30 });
  });

  it('要所有在線真人都按再來一局才開', () => {
    const s = setup([{ winner: 0, maxDraws: 4 }]);
    const { conns, room } = startRoom(s.mgr, 3);
    s.mgr.action(conns[0], { type: 'win' });
    expect(room.phase).toBe('result');
    s.mgr.rematch(conns[0]);
    expect(conns[1].last('room:state').seats[0].ready).toBe(true);
    expect(conns[1].last('room:state').seats[1].ready).toBe(false);
    s.mgr.rematch(conns[1]);
    expect(room.phase).toBe('result');
    // 第三位直接離開 → 不再擋,立刻開下一局,他的位子變電腦
    s.mgr.leave(conns[2]);
    expect(room.phase).toBe('playing');
    expect(room.handNo).toBe(2);
    expect(conns[0].last('room:state').seats[2]).toMatchObject({ isBot: true, connected: true });
    expect(s.mgr.roomOf('u2')).toBeUndefined();
  });
});

describe.skipIf(!gameImplemented())('長跑(真規則引擎 + 真電腦,假時鐘)', () => {
  it('20 桌各連打 10 局:全程託管不卡局、無錯誤紀錄、房間回收後不留計時器', () => {
    const clock = new ManualClock();
    const store = new MemoryStore();
    const logs: string[] = [];
    const mgr = new RoomManager({
      store,
      clock,
      rng: seededRng(2024),
      createGame: defaultGameFactory,
      ai: testAi(),
      botDelayMs: 700,
      graceMs: 60000,
      defaultConfig: {},
      log: (m, e) => logs.push(`${m} ${e instanceof Error ? e.message : (e ?? '')}`),
    });
    const conns = Array.from({ length: 20 }, (_, i) => new FakeConn(`soak${i}`));
    for (const [i, c] of conns.entries()) {
      mgr.connect(c);
      mgr.practice(c, { aiLevel: i % 2 ? 'standard' : 'novice' }, () => {});
      // 一半的桌子全程託管,另一半靠逾時(兩次後自動轉託管)
      if (i % 2) mgr.autoPlay(c, true);
    }
    expect(mgr.rooms.size).toBe(20);
    for (let hand = 1; hand <= 10; hand++) {
      for (let k = 0; k < 400 && [...mgr.rooms.values()].some((r) => r.phase === 'playing'); k++) clock.advance(10000);
      for (const r of mgr.rooms.values()) expect(r.phase).toBe('result');
      for (const c of conns) {
        expect(c.of('game:end').length).toBe(1);
        const scores = c.last('game:end').scores as number[];
        expect(scores.reduce((a, b) => a + b, 0)).toBe(0);
        c.clear();
        if (hand < 10) mgr.rematch(c);
      }
    }
    expect(store.hands.length).toBe(200);
    expect(store.hands.some((h) => h.result.type === 'win')).toBe(true);
    expect(logs).toEqual([]);
    for (const c of conns) mgr.leave(c);
    expect(mgr.rooms.size).toBe(0);
    expect(clock.pending).toBe(0);
  });
});
