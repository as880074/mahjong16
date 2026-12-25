import { existsSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { socketAuthSchema } from '@mj/protocol';
import type { ClientToServerEvents, GuestInfo, RoomConfig, ServerToClientEvents } from '@mj/protocol';
import { seededRng } from '@mj/rules';
import { Auth } from './auth';
import { realClock } from './clock';
import type { Clock } from './clock';
import { createHttpHandler } from './http';
import { RoomManager, defaultAi, defaultGameFactory } from './rooms';
import type { AiFns, Conn, GameFactory } from './rooms';
import { MemoryStore } from './store';
import type { Store } from './store';

export interface ServerOptions {
  /** 預設用記憶體;正式環境傳 PgStore。呼叫端負責先 init()。 */
  store?: Store;
  /** 所有計時器的來源(測試可傳 ManualClock)。 */
  clock?: Clock;
  /** 電腦/託管動作延遲,預設 700ms。 */
  botDelayMs?: number;
  /** 沒有真人連線時房間保留多久,預設 60s。 */
  graceMs?: number;
  /** 對局中斷線後多久才由電腦代打;預設 0(立刻)。正式環境由 main.ts 設為數秒。 */
  disconnectAutoMs?: number;
  /** 連線票券效期,預設 30s。 */
  ticketTtlMs?: number;
  /** 蓋在 DEFAULT_ROOM_CONFIG 上的伺服器預設(turnMs、claimMs…;不受 schema 上下限限制)。 */
  defaultConfig?: Partial<RoomConfig>;
  /** 固定亂數種子(洗牌、電腦),給了就整台伺服器可重現。 */
  rngSeed?: number;
  /** 直接給亂數函式(優先於 rngSeed)。 */
  rng?: () => number;
  createGame?: GameFactory;
  ai?: AiFns;
  /** 前端建置輸出資料夾;undefined = 自動找 apps/web/dist,null = 不提供靜態檔。 */
  webDist?: string | null;
  log?: (msg: string, err?: unknown) => void;
}

interface SocketData {
  user: GuestInfo;
}

export type MjIoServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

export interface MjServer {
  httpServer: http.Server;
  io: MjIoServer;
  store: Store;
  rooms: RoomManager;
  /** 開始監聽,回傳實際的 port(port 0 = 隨機)。 */
  listen(port?: number, host?: string): Promise<number>;
  /** 關閉。notify=true 時先對所有連線送 'server:restarting'。 */
  close(opts?: { notify?: boolean }): Promise<void>;
}

function defaultWebDist(): string | null {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  return existsSync(dir) ? dir : null;
}

export function createServer(opts: ServerOptions = {}): MjServer {
  const store = opts.store ?? new MemoryStore();
  const clock = opts.clock ?? realClock;
  const log = opts.log ?? ((msg, err) => console.error(`[server] ${msg}`, err ?? ''));
  const rng = opts.rng ?? (opts.rngSeed !== undefined ? seededRng(opts.rngSeed) : Math.random);
  const auth = new Auth(store, clock, opts.ticketTtlMs ?? 30_000);
  const rooms = new RoomManager({
    store,
    clock,
    rng,
    createGame: opts.createGame ?? defaultGameFactory,
    ai: opts.ai ?? defaultAi,
    botDelayMs: opts.botDelayMs ?? 700,
    graceMs: opts.graceMs ?? 60_000,
    disconnectAutoMs: opts.disconnectAutoMs ?? 0,
    defaultConfig: opts.defaultConfig ?? {},
    log,
  });

  const webDist = opts.webDist === undefined ? defaultWebDist() : opts.webDist;
  const handler = createHttpHandler({ auth, store, webDist, log });
  const httpServer = http.createServer((req, res) => void handler(req, res));

  const io: MjIoServer = new Server(httpServer, {
    path: '/socket.io',
    transports: ['websocket'],
    serveClient: false,
    maxHttpBufferSize: 16 * 1024,
  });

  io.use((socket, next) => {
    const p = socketAuthSchema.safeParse(socket.handshake.auth);
    const user = p.success ? auth.consumeTicket(p.data.ticket) : null;
    if (!user) return next(new Error('unauthorized'));
    socket.data.user = user;
    next();
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    const conn: Conn = {
      userId: user.id,
      name: user.name,
      emit: (ev, ...args) => {
        socket.emit(ev, ...args);
      },
      kick: () => {
        socket.disconnect(true);
      },
    };
    /** 任何處理常式丟錯都不能讓行程掛掉。 */
    const safe = (fn: () => void): void => {
      try {
        fn();
      } catch (err) {
        log(`handler failed for user ${user.id}`, err);
        socket.emit('room:error', '伺服器發生錯誤');
      }
    };

    socket.on('room:practice', (o, ack) => safe(() => rooms.practice(conn, o, ack)));
    socket.on('room:create', (o, ack) => safe(() => rooms.create(conn, o, ack)));
    socket.on('room:join', (id, ack) => safe(() => rooms.join(conn, id, ack)));
    socket.on('room:leave', () => safe(() => rooms.leave(conn)));
    socket.on('room:ready', (r) => safe(() => rooms.ready(conn, r)));
    socket.on('room:start', (ack) => safe(() => rooms.start(conn, ack)));
    socket.on('room:rematch', () => safe(() => rooms.rematch(conn)));
    socket.on('game:action', (a) => safe(() => rooms.action(conn, a)));
    socket.on('game:claim', (c) => safe(() => rooms.claim(conn, c)));
    socket.on('game:autoPlay', (on) => safe(() => rooms.autoPlay(conn, on)));
    socket.on('disconnect', () => safe(() => rooms.disconnect(conn)));

    safe(() => rooms.connect(conn));
  });

  let closed = false;
  return {
    httpServer,
    io,
    store,
    rooms,
    listen(port = 0, host?: string) {
      return new Promise<number>((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(port, host, () => {
          httpServer.off('error', reject);
          resolve((httpServer.address() as AddressInfo).port);
        });
      });
    },
    async close({ notify = false } = {}) {
      if (closed) return;
      closed = true;
      if (notify) {
        io.emit('server:restarting');
        // 讓通知有機會送出去再斷線。
        await new Promise((r) => setTimeout(r, 200));
      }
      rooms.dispose();
      await rooms.flushSaves();
      await new Promise<void>((resolve) => {
        void io.close(() => resolve());
      });
      httpServer.closeAllConnections?.();
    },
  };
}
