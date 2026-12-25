/**
 * 壓力測試(goal.md I5):N 桌練習局同時進行,每桌一個真實 socket 玩家 + 三家電腦,
 * 各打 HANDS 局。檢查沒有卡局、沒有序號錯誤,並觀察記憶體是否持續成長。
 *   pnpm --filter @mj/server exec tsx src/stress.ts [tables=100] [hands=5]
 */
import { connectClient, randomPolicy, startServer, waitFor, type TestClient } from './testkit';

const TABLES = Number(process.argv[2] ?? 100);
const HANDS = Number(process.argv[3] ?? 5);
const mb = () => Math.round(process.memoryUsage().heapUsed / 1048576);

async function main() {
  const errors: string[] = [];
  const h = await startServer({ botDelayMs: 5, log: (...a: unknown[]) => errors.push(a.map(String).join(' ')) });
  const t0 = Date.now();
  const clients: TestClient[] = [];
  for (let i = 0; i < TABLES; i++) clients.push(await connectClient(h));
  console.log(`connected ${TABLES} clients in ${Date.now() - t0}ms, heap ${mb()}MB`);

  const heaps: number[] = [];
  for (let hand = 1; hand <= HANDS; hand++) {
    const t1 = Date.now();
    await Promise.all(
      clients.map(async (c, i) => {
        if (hand === 1) {
          const r = await c.practice(i % 2 ? 'standard' : 'novice');
          if (!r.ok) throw new Error(`practice failed: ${r.error}`);
          c.play(randomPolicy(1000 + i, { kongs: true }));
        } else {
          c.socket.emit('room:rematch');
        }
        await waitFor(() => c.ends.length >= hand, `table ${i} hand ${hand} to end`, 120000);
      }),
    );
    // 測試端自己記錄的封包不算伺服器的記憶體,每局清掉
    for (const c of clients) c.packets.length = 0;
    global.gc?.();
    heaps.push(mb());
    console.log(`hand ${hand}: all ${TABLES} tables finished in ${Date.now() - t1}ms, heap ${mb()}MB`);
  }
  const seqErrors = clients.flatMap((c) => c.seqErrors);
  const roomErrors = clients.flatMap((c) => c.errors);
  const badSums = clients.flatMap((c) => c.ends).filter((e) => e.deltas.reduce((a, b) => a + b, 0) !== 0).length;
  for (const c of clients) c.socket.disconnect();
  await h.stop();
  console.log(JSON.stringify({ tables: TABLES, hands: HANDS, totalMs: Date.now() - t0, heaps, seqErrors: seqErrors.length, roomErrors: roomErrors.length, badSums, serverErrors: errors.length }));
  if (roomErrors.length) console.log('sample room errors:', roomErrors.slice(0, 5));
  if (errors.length) console.log('sample server errors:', errors.slice(0, 5));
  const ok = !seqErrors.length && !badSums && !errors.length;
  process.exit(ok ? 0 : 1);
}
main().catch((e) => {
  console.error('STRESS FAILED', e);
  process.exit(1);
});
