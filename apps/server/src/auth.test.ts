import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ManualClock } from './clock';
import { getTicket, newGuest, rawConnect, sleep, startServer, TestClient, waitFor } from './testkit';
import type { Harness } from './testkit';

describe('HTTP 與訪客身分', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startServer();
  });
  afterAll(() => h.stop());

  it('health', async () => {
    const res = await fetch(`${h.url}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, db: 'memory' });
  });

  it('bootstrap 建立訪客並設 httpOnly cookie;帶 cookie 再打是同一人', async () => {
    const res = await fetch(`${h.url}/api/guest/bootstrap`, { method: 'POST' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; name: string };
    expect(body.name).toMatch(/^玩家\d{4}$/);
    expect(typeof body.id).toBe('string');
    const setCookie = res.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/^mj_sid=[A-Za-z0-9_-]{43};/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Path=\//);
    // 原始 token 不會出現在回應內容
    expect(JSON.stringify(body)).not.toContain(setCookie.split(';')[0].split('=')[1]);

    const cookie = setCookie.split(';')[0];
    const again = await fetch(`${h.url}/api/guest/bootstrap`, { method: 'POST', headers: { cookie } });
    expect(await again.json()).toEqual(body);
    expect(again.headers.get('set-cookie')).toBeNull();

    // 亂寫的 cookie 會拿到新身分
    const other = await fetch(`${h.url}/api/guest/bootstrap`, {
      method: 'POST',
      headers: { cookie: 'mj_sid=' + 'x'.repeat(43) },
    });
    expect(((await other.json()) as { id: string }).id).not.toBe(body.id);
    expect(other.headers.get('set-cookie')).toMatch(/^mj_sid=/);
  });

  it('經 HTTPS 反向代理時 cookie 帶 Secure', async () => {
    const res = await fetch(`${h.url}/api/guest/bootstrap`, { method: 'POST', headers: { 'x-forwarded-proto': 'https' } });
    expect(res.headers.get('set-cookie')).toMatch(/; Secure/);
  });

  it('socket-ticket 需要 cookie', async () => {
    const no = await fetch(`${h.url}/api/socket-ticket`, { method: 'POST' });
    expect(no.status).toBe(401);
    const bad = await fetch(`${h.url}/api/socket-ticket`, { method: 'POST', headers: { cookie: 'mj_sid=' + 'y'.repeat(43) } });
    expect(bad.status).toBe(401);
    const g = await newGuest(h);
    const t1 = await getTicket(h, g);
    const t2 = await getTicket(h, g);
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(8);
  });

  it('方法不對 405、未知 API 404、沒有靜態檔時其他路徑 404', async () => {
    expect((await fetch(`${h.url}/api/guest/bootstrap`)).status).toBe(405);
    expect((await fetch(`${h.url}/api/socket-ticket`)).status).toBe(405);
    expect((await fetch(`${h.url}/api/nope`)).status).toBe(404);
    expect((await fetch(`${h.url}/`)).status).toBe(404);
  });
});

describe('Socket 連線票券', () => {
  let h: Harness;
  const clock = new ManualClock();
  beforeAll(async () => {
    h = await startServer({ clock, ticketTtlMs: 30000 });
  });
  afterAll(() => h.stop());

  it('沒有票券、格式錯、亂寫的票券都被拒', async () => {
    await expect(rawConnect(h, {})).rejects.toThrow(/unauthorized/);
    await expect(rawConnect(h, { ticket: 123 })).rejects.toThrow(/unauthorized/);
    await expect(rawConnect(h, { ticket: 'short' })).rejects.toThrow(/unauthorized/);
    await expect(rawConnect(h, { ticket: 'definitely-not-a-real-ticket' })).rejects.toThrow(/unauthorized/);
    await expect(rawConnect(h, { ticket: 'definitely-not-a-real-ticket', extra: 1 })).rejects.toThrow(/unauthorized/);
  });

  it('有效票券可連線;同一張再用被拒', async () => {
    const g = await newGuest(h);
    const ticket = await getTicket(h, g);
    const s = await rawConnect(h, { ticket });
    expect(s.connected).toBe(true);
    await expect(rawConnect(h, { ticket })).rejects.toThrow(/unauthorized/);
    s.disconnect();
  });

  it('過期票券被拒(30 秒)', async () => {
    const g = await newGuest(h);
    const stale = await getTicket(h, g);
    const fresh1 = await getTicket(h, g);
    clock.advance(29999);
    const ok = await rawConnect(h, { ticket: fresh1 });
    ok.disconnect();
    clock.advance(1);
    await expect(rawConnect(h, { ticket: stale })).rejects.toThrow(/unauthorized/);
  });

  it('只接受 websocket,不開 polling', async () => {
    const res = await fetch(`${h.url}/socket.io/?EIO=4&transport=polling`);
    expect(res.status).toBe(400);
  });
});

describe('靜態檔與關機通知', () => {
  it('提供前端建置檔:正確的 Content-Type、快取標頭、SPA fallback、不能跳出目錄', async () => {
    const parent = mkdtempSync(path.join(tmpdir(), 'mj-dist-'));
    const dist = path.join(parent, 'dist');
    mkdirSync(path.join(dist, 'assets'), { recursive: true });
    writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>t</title>');
    writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
    writeFileSync(path.join(dist, '..', 'mj-secret.txt'), 'secret');
    const h = await startServer({ webDist: dist });
    try {
      const idx = await fetch(`${h.url}/`);
      expect(idx.status).toBe(200);
      expect(idx.headers.get('content-type')).toMatch(/text\/html/);
      expect(idx.headers.get('cache-control')).toBe('no-cache');
      expect(await idx.text()).toContain('<title>t</title>');

      const js = await fetch(`${h.url}/assets/app-abc123.js`);
      expect(js.headers.get('content-type')).toMatch(/javascript/);
      expect(js.headers.get('cache-control')).toMatch(/max-age=31536000/);
      expect(js.headers.get('cache-control')).toMatch(/immutable/);

      const spa = await fetch(`${h.url}/room/1234?room=1234`);
      expect(spa.status).toBe(200);
      expect(await spa.text()).toContain('<title>t</title>');

      expect((await fetch(`${h.url}/assets/missing.js`)).status).toBe(404);
      expect((await fetch(`${h.url}/api/unknown`)).status).toBe(404);
      for (const evil of ['/..%2fmj-secret.txt', '/%2e%2e/mj-secret.txt', '/assets/..%2f..%2fmj-secret.txt']) {
        const r = await fetch(`${h.url}${evil}`);
        expect(await r.text()).not.toContain('secret');
      }
      // API 仍然正常
      expect(((await (await fetch(`${h.url}/api/health`)).json()) as { ok: boolean }).ok).toBe(true);
    } finally {
      await h.stop();
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it('close({notify:true}) 先送 server:restarting 再斷線', async () => {
    const h = await startServer();
    const g = await newGuest(h);
    const c = new TestClient(await rawConnect(h, { ticket: await getTicket(h, g) }), g);
    await sleep(20);
    await h.srv.close({ notify: true });
    await waitFor(() => c.disconnected, 'disconnect');
    expect(c.restarting).toBe(true);
  });
});
