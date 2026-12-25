import { afterEach, describe, expect, it } from 'vitest';
import { connectClient, gameImplemented, sleep, startServer, waitFor, type Harness } from './testkit';

/** 對局中斷線:寬限時間內回來,回合還在自己手上;超過才由電腦代打。 */
describe.skipIf(!gameImplemented())('斷線寬限', () => {
  let h: Harness;
  afterEach(async () => {
    await h?.stop();
  });

  it('寬限內重連:不會被託管,還是輪到自己、選項還在', async () => {
    h = await startServer({ disconnectAutoMs: 400, botDelayMs: 0 });
    const a = await connectClient(h);
    expect((await a.practice()).ok).toBe(true);
    // 沒有出牌策略:等到輪到自己(莊家是座位 0,也就是這位玩家)
    await waitFor(() => !!a.turn?.options && a.turn.seat === a.seat, 'my turn');
    const count = a.events.length;
    a.socket.disconnect();
    await sleep(120);
    const b = await connectClient(h, a.guest);
    await waitFor(() => b.snapshots.length > 0, 'snapshot');
    const snap = b.snapshots[0];
    expect(snap.autoPlay).toBe(false);
    expect(snap.events.length).toBe(count);
    expect(snap.turn?.seat).toBe(b.seat);
    expect(snap.turn?.options).toBeTruthy();
    // 過了原本的寬限時間也不會被接手
    await sleep(500);
    expect(b.autoPlay).toBe(false);
    expect(b.events.length).toBe(count);
  });

  it('超過寬限沒回來:電腦接手繼續打', async () => {
    h = await startServer({ disconnectAutoMs: 150, botDelayMs: 0 });
    const a = await connectClient(h);
    expect((await a.practice()).ok).toBe(true);
    await waitFor(() => !!a.turn?.options && a.turn.seat === a.seat, 'my turn');
    const count = a.events.length;
    a.socket.disconnect();
    await sleep(600);
    const b = await connectClient(h, a.guest);
    await waitFor(() => b.snapshots.length > 0, 'snapshot');
    expect(b.snapshots[0].autoPlay).toBe(true);
    expect(b.snapshots[0].events.length).toBeGreaterThan(count);
  });
});
