import { execFileSync } from 'node:child_process';
import { chownSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { makeFakeGame } from '@mj/rules';
import { hashToken } from './auth';
import { MemoryStore, PgStore, SCHEMA_SQL } from './store';
import type { HandRecord, Queryable, Store } from './store';
import { connectClient, FakeGame, simpleAi, startServer, waitFor } from './testkit';

function sampleHand(roomId: string, handNo: number): HandRecord {
  const g = makeFakeGame(handNo);
  return {
    id: `00000000-0000-4000-8000-${String(handNo).padStart(12, '0')}`,
    roomId,
    handNo,
    startedAt: 1_700_000_000_000 + handNo * 1000,
    endedAt: 1_700_000_300_000 + handNo * 1000,
    start: g.start,
    events: g.events,
    result: { type: 'draw', deltas: [0, 0, 0, 0], scores: [30, -10, -10, -10] },
    players: [0, 1, 2, 3].map((seat) => ({ seat, name: seat ? `電腦・${seat}` : "玩家'; DROP TABLE hands;--", isBot: seat > 0, userId: seat ? null : 'u0' })),
  };
}

async function contract(store: Store): Promise<void> {
  await store.init();
  await store.init(); // 重複建表不出錯
  expect(await store.ping()).toBe(true);
  const id = '11111111-1111-4111-8111-111111111111';
  const tokenHash = hashToken('secret-token');
  expect(await store.findGuestByTokenHash(tokenHash)).toBeNull();
  await store.createGuest({ id, name: '玩家0001', tokenHash });
  expect(await store.findGuestByTokenHash(tokenHash)).toEqual({ id, name: '玩家0001' });
  expect(await store.findGuestByTokenHash(hashToken('other'))).toBeNull();

  const h2 = sampleHand('1234', 2);
  const h1 = sampleHand('1234', 1);
  await store.saveHand(h2);
  await store.saveHand(h1);
  await store.saveHand({ ...sampleHand('9999', 1), id: '00000000-0000-4000-8000-999999999999' });
  const got = await store.listHands('1234');
  expect(got).toEqual([h1, h2]);
  expect(await store.listHands('0000')).toEqual([]);
}

describe('MemoryStore', () => {
  it('符合 Store 契約', async () => {
    await contract(new MemoryStore());
  });
  it('存的是複本,且有上限', async () => {
    const s = new MemoryStore(2);
    const h = sampleHand('1', 1);
    await s.saveHand(h);
    h.events.length = 0;
    expect((await s.listHands('1'))[0].events.length).toBeGreaterThan(10);
    await s.saveHand(sampleHand('1', 2));
    await s.saveHand(sampleHand('1', 3));
    expect(s.hands.map((x) => x.handNo)).toEqual([2, 3]);
  });
});

describe('PgStore(以假的 client 檢查 SQL)', () => {
  it('建表、參數化查詢、jsonb 一律字串化', async () => {
    const calls: { text: string; params?: unknown[] }[] = [];
    const db: Queryable = {
      query: async (text, params) => {
        calls.push({ text, params });
        return { rows: [] };
      },
      end: async () => {},
    };
    const s = new PgStore(db);
    await s.init();
    expect(calls.map((c) => c.text)).toEqual(SCHEMA_SQL);
    expect(SCHEMA_SQL.join('\n')).toMatch(/CREATE TABLE IF NOT EXISTS guests[\s\S]*token_hash/);
    expect(SCHEMA_SQL.join('\n')).toMatch(/CREATE TABLE IF NOT EXISTS hands[\s\S]*events jsonb/);
    calls.length = 0;
    const h = sampleHand('1234', 1);
    await s.saveHand(h);
    expect(calls[0].text).toMatch(/INSERT INTO hands/);
    expect(calls[0].text).not.toContain('DROP');
    const p = calls[0].params!;
    expect(p.slice(0, 3)).toEqual([h.id, '1234', 1]);
    expect(p[3]).toEqual(new Date(h.startedAt));
    for (const i of [5, 6, 7, 8]) expect(typeof p[i]).toBe('string');
    expect(JSON.parse(p[6] as string)).toEqual(h.events);
    await s.createGuest({ id: 'x', name: 'n', tokenHash: 'h' });
    expect(calls[1].params).toEqual(['x', 'n', 'h']);
  });
  it('ping 失敗回 false', async () => {
    const s = new PgStore({ query: async () => Promise.reject(new Error('down')), end: async () => {} });
    expect(await s.ping()).toBe(false);
  });
});

// ---------------------------------------------------------------- 真的 PostgreSQL

const BIN = process.env.PG_BIN ?? '/usr/lib/postgresql/16/bin';
let pgDir: string | null = null;
let pgUrl: string | null = process.env.TEST_DATABASE_URL ?? null;
let pgSkipReason = '';

function asPostgres(cmd: string, args: string[]): void {
  // postgres 不能用 root 跑;是 root 就切到 postgres 帳號。
  if (process.getuid?.() === 0) execFileSync('runuser', ['-u', 'postgres', '--', cmd, ...args], { stdio: 'pipe' });
  else execFileSync(cmd, args, { stdio: 'pipe' });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

async function startPg(): Promise<void> {
  if (pgUrl) return;
  if (!existsSync(path.join(BIN, 'initdb'))) {
    pgSkipReason = `找不到 ${BIN}/initdb`;
    return;
  }
  try {
    pgDir = mkdtempSync(path.join(tmpdir(), 'mj-pg-'));
    if (process.getuid?.() === 0) {
      const uid = Number(execFileSync('id', ['-u', 'postgres']).toString().trim());
      chownSync(pgDir, uid, 0);
    }
    const data = path.join(pgDir, 'data');
    const port = await freePort();
    asPostgres(path.join(BIN, 'initdb'), ['-D', data, '-A', 'trust', '-U', 'mj', '-E', 'UTF8', '--no-sync']);
    asPostgres(path.join(BIN, 'pg_ctl'), [
      '-D',
      data,
      '-w',
      '-t',
      '30',
      '-l',
      path.join(pgDir, 'log'),
      '-o',
      `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c fsync=off`,
      'start',
    ]);
    pgUrl = `postgres://mj@127.0.0.1:${port}/postgres`;
  } catch (err) {
    pgSkipReason = `無法啟動暫時的 PostgreSQL:${(err as Error).message.split('\n')[0]}`;
    pgUrl = null;
  }
}

await startPg();

describe.skipIf(!pgUrl)('PgStore(真的 PostgreSQL 16)', () => {
  afterAll(() => {
    if (!pgDir) return;
    try {
      asPostgres(path.join(BIN, 'pg_ctl'), ['-D', path.join(pgDir, 'data'), '-m', 'immediate', '-w', 'stop']);
    } catch {
      /* 已經停了 */
    }
    try {
      rmSync(pgDir, { recursive: true, force: true });
    } catch {
      /* 留給系統清 */
    }
  });

  it('開機自動建表,符合 Store 契約(jsonb 來回一致)', async () => {
    const store = await PgStore.connect(pgUrl!);
    try {
      await contract(store);
      // 第二個連線池(模擬重開機)看得到同樣的資料
      const again = await PgStore.connect(pgUrl!);
      await again.init();
      expect((await again.listHands('1234')).length).toBe(2);
      expect(await again.findGuestByTokenHash(hashToken('secret-token'))).toMatchObject({ name: '玩家0001' });
      await again.close();
    } finally {
      await store.close();
    }
  });

  it('伺服器接 PgStore:訪客身分落地、health 回報 up、打完一局查得到紀錄', async () => {
    const store = await PgStore.connect(pgUrl!);
    await store.init();
    const h = await startServer({ store, createGame: (o) => new FakeGame(o, { maxDraws: 8 }), ai: simpleAi });
    try {
      expect(await (await fetch(`${h.url}/api/health`)).json()).toEqual({ ok: true, db: 'up' });
      const me = await connectClient(h);
      me.policy = { turn: (_c, o) => ({ type: 'discard', tile: o.discards[0] }), claim: () => ({ type: 'pass' }) };
      const r = await me.practice();
      if (!r.ok) throw new Error(r.error);
      await waitFor(() => me.ends.length === 1, 'hand end');
      await h.srv.rooms.flushSaves();
      const saved = await store.listHands(r.value.id);
      expect(saved.length).toBe(1);
      expect(saved[0].events).toEqual(h.srv.rooms.rooms.get(r.value.id)!.game!.events);
      expect(saved[0].players[0]).toMatchObject({ userId: me.guest.id, name: me.guest.name, isBot: false });
      expect(saved[0].endedAt).toBeGreaterThanOrEqual(saved[0].startedAt);
      // cookie 只存雜湊
      const token = me.guest.cookie.split('=')[1];
      expect(await store.findGuestByTokenHash(hashToken(token))).toEqual({ id: me.guest.id, name: me.guest.name });
      expect(await store.findGuestByTokenHash(token)).toBeNull();
      expect(h.logs).toEqual([]);
    } finally {
      await h.stop();
      await store.close();
    }
  });
});

describe('PostgreSQL 探測', () => {
  it('回報真資料庫測試有沒有跑', () => {
    if (!pgUrl) console.warn(`[server tests] 真 PostgreSQL 測試已跳過:${pgSkipReason}`);
    expect(pgUrl !== null || pgSkipReason !== '').toBe(true);
  });
});
