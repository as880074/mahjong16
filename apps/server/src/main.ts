import { createServer } from './app';
import { MemoryStore, PgStore } from './store';
import type { Store } from './store';

async function main(): Promise<void> {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST; // 未設定 = 所有介面
  let store: Store;
  if (process.env.DATABASE_URL) {
    store = await PgStore.connect(process.env.DATABASE_URL);
  } else {
    store = new MemoryStore();
  }
  await store.init();

  const botDelayMs = process.env.BOT_DELAY_MS !== undefined ? Number(process.env.BOT_DELAY_MS) : undefined;
  const dropMs = Number(process.env.DISCONNECT_AUTO_MS ?? 5000);
  const server = createServer({
    store,
    botDelayMs: Number.isFinite(botDelayMs) ? botDelayMs : undefined,
    // 重新整理或短暫斷線不會立刻被電腦接手
    disconnectAutoMs: Number.isFinite(dropMs) ? dropMs : 5000,
  });
  const actual = await server.listen(port, host);
  console.log(`[server] listening on :${actual} (db: ${store.kind})`);

  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    console.log(`[server] ${signal} received, shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    server
      .close({ notify: true })
      .then(() => store.close())
      .catch((err) => console.error('[server] shutdown error', err))
      .finally(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[server] failed to start', err);
  process.exit(1);
});
