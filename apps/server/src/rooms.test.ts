import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ROOM_CONFIG } from '@mj/protocol';
import { connectClient, sleep, startServer, waitFor } from './testkit';
import type { Harness } from './testkit';
import { FakeGame, simpleAi } from './testkit';

describe('房間管理(多連線)', () => {
  let h: Harness;
  beforeAll(async () => {
    // 這組測試只看房間流程,用假牌局即可。
    h = await startServer({ createGame: (o) => new FakeGame(o, { maxDraws: 400 }), ai: simpleAi, botDelayMs: 50 });
  });
  afterAll(() => h.stop());

  it('建立、加入、準備、滿房、離開、房主轉移、開打', async () => {
    const [a, b, c, d, e] = await Promise.all([1, 2, 3, 4, 5].map(() => connectClient(h)));

    const created = await a.create({ turnMs: 15000, aiLevel: 'standard' });
    if (!created.ok) throw new Error(created.error);
    const id = created.value.id;
    expect(id).toMatch(/^\d{4}$/);
    expect(created.value).toMatchObject({
      hostSeat: 0,
      yourSeat: 0,
      phase: 'lobby',
      practice: false,
      handNo: 0,
      config: { ...DEFAULT_ROOM_CONFIG, turnMs: 15000, aiLevel: 'standard' },
    });
    expect(created.value.seats).toEqual([
      { name: a.guest.name, isBot: false, ready: false, connected: true, score: 0 },
      null,
      null,
      null,
    ]);

    // 找不到 / 格式錯
    const other = id === '0000' ? '0001' : '0000';
    expect(await e.join(other)).toMatchObject({ ok: false });
    expect(await e.join('12')).toMatchObject({ ok: false });
    expect(await e.join({ id } as any)).toMatchObject({ ok: false });

    const jb = await b.join(id);
    expect(jb).toMatchObject({ ok: true, value: { yourSeat: 1 } });
    const jc = await c.join(id);
    expect(jc).toMatchObject({ ok: true, value: { yourSeat: 2 } });
    const jd = await d.join(id);
    expect(jd).toMatchObject({ ok: true, value: { yourSeat: 3 } });
    await waitFor(() => a.room?.seats.filter(Boolean).length === 4, 'a sees 4 seats');
    expect(a.room!.yourSeat).toBe(0);
    expect(b.room!.yourSeat).toBe(1);
    expect(a.room!.seats[3]!.name).toBe(d.guest.name);

    // 滿房
    expect(await e.join(id)).toMatchObject({ ok: false });

    // 非房主不能開;有人沒準備不能開
    expect(await b.startGame()).toMatchObject({ ok: false });
    expect(await a.startGame()).toMatchObject({ ok: false });
    b.socket.emit('room:ready', true);
    c.socket.emit('room:ready', true);
    await waitFor(() => !!a.room?.seats[1]?.ready && !!a.room?.seats[2]?.ready, 'ready flags');
    expect(a.room!.seats[3]!.ready).toBe(false);
    expect(await a.startGame()).toMatchObject({ ok: false });

    // d 離開 → 位子空出,e 可以進來坐 3 號
    d.socket.emit('room:leave');
    await waitFor(() => a.room?.seats[3] === null, 'seat 3 freed');
    expect(await e.join(id)).toMatchObject({ ok: true, value: { yourSeat: 3 } });

    // 房主離開 → 轉給下一位真人
    a.socket.emit('room:leave');
    await waitFor(() => b.room?.hostSeat === 1 && b.room.seats[0] === null, 'host migrated');
    expect(c.room!.hostSeat).toBe(1);

    // 離開的人可以再回來,坐第一個空位(0)
    expect(await a.join(id)).toMatchObject({ ok: true, value: { yourSeat: 0, hostSeat: 1 } });
    a.socket.emit('room:leave');
    await waitFor(() => b.room?.seats[0] === null, 'seat 0 freed again');

    // e 還沒準備 → b(新房主)不能開
    expect(await b.startGame()).toMatchObject({ ok: false });
    e.socket.emit('room:ready', true);
    await waitFor(() => !!b.room?.seats[3]?.ready, 'e ready');
    expect(await c.startGame()).toMatchObject({ ok: false }); // c 不是房主
    expect(await b.startGame()).toEqual({ ok: true, value: null });

    await waitFor(() => [b, c, e].every((x) => x.start !== null && x.events.length > 0), 'game started');
    expect(b.room).toMatchObject({ phase: 'playing', handNo: 1 });
    // 空位由電腦補上,名字是我們自己取的
    expect(b.room!.seats[0]).toMatchObject({ isBot: true, connected: true, ready: true });
    expect(b.room!.seats[0]!.name).toMatch(/^電腦・/);
    // 已開打:別人不能加入
    expect(await d.join(id)).toMatchObject({ ok: false });
    // 已開打不能再 start / ready
    expect(await b.startGame()).toMatchObject({ ok: false });
    b.socket.emit('room:ready', false);
    await waitFor(() => b.errors.length > 0, 'ready rejected');

    // 對局中離開:位子留著改由電腦代打
    c.socket.emit('room:leave');
    await waitFor(() => b.room?.seats[2]?.isBot === true, 'c seat becomes bot');
    expect(b.room!.seats[2]!.name).toBe(c.guest.name);
    // c 已不在房內,可以另開新房
    const c2 = await c.create();
    expect(c2).toMatchObject({ ok: true });
    expect((c2 as any).value.id).not.toBe(id);
    for (const x of [a, b, c, d, e]) x.socket.disconnect();
  });

  it('一個人同時只能在一間房:開新房會離開舊房;空的大廳立刻回收', async () => {
    const a = await connectClient(h);
    const r1 = await a.create();
    const r2 = await a.create();
    if (!r1.ok || !r2.ok) throw new Error('create failed');
    expect(r2.value.id).not.toBe(r1.value.id);
    expect(h.srv.rooms.rooms.has(r1.value.id)).toBe(false);
    expect(h.srv.rooms.rooms.has(r2.value.id)).toBe(true);
    a.socket.emit('room:leave');
    await waitFor(() => !h.srv.rooms.rooms.has(r2.value.id), 'room destroyed');
    a.socket.disconnect();
  });

  it('已有座位的人再 join 同一間視為重連;在大廳斷線後回來座位還在', async () => {
    const a = await connectClient(h);
    const b = await connectClient(h);
    const r = await a.create();
    if (!r.ok) throw new Error('create failed');
    await b.join(r.value.id);
    expect(await b.join(r.value.id)).toMatchObject({ ok: true, value: { yourSeat: 1 } });
    expect(h.srv.rooms.rooms.get(r.value.id)!.seats.filter(Boolean).length).toBe(2);

    b.socket.disconnect();
    await waitFor(() => a.room?.seats[1]?.connected === false, 'b shown offline');
    const b2 = await connectClient(h, b.guest);
    await waitFor(() => b2.snapshots.length === 1, 'snapshot');
    expect(b2.snapshots[0]).toMatchObject({ start: null, events: [], turn: null, claim: null, autoPlay: false });
    expect(b2.snapshots[0].room).toMatchObject({ id: r.value.id, yourSeat: 1, phase: 'lobby' });
    await waitFor(() => a.room?.seats[1]?.connected === true, 'b shown online');
    a.socket.disconnect();
    b2.socket.disconnect();
  });

  it('不在線上的人開打時讓出座位', async () => {
    const a = await connectClient(h);
    const b = await connectClient(h);
    const r = await a.create();
    if (!r.ok) throw new Error('create failed');
    await b.join(r.value.id);
    b.socket.disconnect();
    await waitFor(() => a.room?.seats[1]?.connected === false, 'b offline');
    expect(await a.startGame()).toEqual({ ok: true, value: null });
    await waitFor(() => a.room?.phase === 'playing', 'playing');
    expect(a.room!.seats[1]).toMatchObject({ isBot: true });
    const b2 = await connectClient(h, b.guest);
    await sleep(30);
    expect(b2.snapshots.length).toBe(0); // 已不在房內
    a.socket.disconnect();
    b2.socket.disconnect();
  });

  it('不合法的資料:回 ack 失敗或 room:error,不影響狀態', async () => {
    const a = await connectClient(h);
    expect(await a.create({ turnMs: 5 } as any)).toMatchObject({ ok: false });
    expect(await a.create({ hack: true } as any)).toMatchObject({ ok: false });
    expect(await a.create('x' as any)).toMatchObject({ ok: false });
    expect(await new Promise((r) => a.socket.emit('room:practice', { aiLevel: 'god' } as any, r as any))).toMatchObject({
      ok: false,
    });
    expect(h.srv.rooms.roomOf(a.guest.id)).toBeUndefined();

    // 沒有 ack 的版本 → room:error
    (a.socket as any).emit('room:create', { turnMs: 'fast' });
    await waitFor(() => a.errors.length === 1, 'error for bad create');
    (a.socket as any).emit('room:join', 1234, 'not-a-function');
    await waitFor(() => a.errors.length === 2, 'error for bad join');
    // 不在房間裡做房內動作
    a.socket.emit('room:ready', true);
    a.socket.emit('room:rematch');
    a.socket.emit('game:action', { type: 'win' });
    a.socket.emit('game:claim', { type: 'pass' });
    a.socket.emit('game:autoPlay', true);
    await waitFor(() => a.errors.length === 7, '5 more errors');
    expect(await a.startGame()).toMatchObject({ ok: false });
    (a.socket as any).emit('room:ready', 'yes');
    (a.socket as any).emit('room:start');
    (a.socket as any).emit('game:action');
    (a.socket as any).emit('game:claim', null, null);
    await waitFor(() => a.errors.length === 11, '4 more errors');
    // 伺服器還活著
    expect(await a.create()).toMatchObject({ ok: true });
    expect(h.logs).toEqual([]);
    a.socket.disconnect();
  });
});
