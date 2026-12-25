import { io } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import type { ClientToServerEvents, GuestInfo, ServerToClientEvents } from '@mj/protocol';
import { SERVER_EVENTS } from './transport';
import type { ClientEventName, Transport, TransportListener } from './transport';

/**
 * 正式連線:訪客身分(cookie)→ 一次性票券 → Socket.IO(僅 WebSocket)。
 * 票券只能用一次,所以每次(重新)連線都透過 auth callback 現拿一張。
 */
export class SocketTransport implements Transport {
  private socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
  private listener: TransportListener | null = null;
  private guest: GuestInfo | null = null;
  private retry = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  open(listener: TransportListener): void {
    this.listener = listener;
    this.closed = false;
    listener.status('connecting');

    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
      path: '/socket.io',
      transports: ['websocket'],
      autoConnect: false,
      reconnection: true,
      reconnectionDelay: 600,
      reconnectionDelayMax: 6000,
      auth: (cb) => {
        this.fetchTicket().then(
          (ticket) => cb({ ticket }),
          // 拿不到票券:送空票券讓伺服器拒絕,走 connect_error 的退避重試。
          () => cb({ ticket: '' }),
        );
      },
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.retry = 0;
      listener.status('online');
    });
    socket.on('disconnect', () => {
      if (this.closed) return;
      listener.status('reconnecting');
      // 伺服器主動踢線(重啟、同帳號別處登入)時 socket.io 不會自己重連。
      if (!socket.active) this.scheduleReconnect();
    });
    socket.on('connect_error', () => {
      if (this.closed) return;
      listener.status(this.retry >= 4 ? 'offline' : 'reconnecting');
      // 被 middleware 拒絕(票券無效)不會自動重試,自己退避重連。
      if (!socket.active) this.scheduleReconnect();
      else this.retry += 1;
    });
    for (const name of SERVER_EVENTS) {
      // 各事件的 payload 型別由 ServerToClientEvents 保證,這裡統一轉交。
      (socket as unknown as { on(n: string, fn: (p: unknown) => void): void }).on(name, (p) =>
        listener.event(name, p as never),
      );
    }
    socket.connect();
  }

  close(): void {
    this.closed = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.socket?.disconnect();
    this.socket = null;
  }

  resync(): void {
    const socket = this.socket;
    if (!socket || this.closed) return;
    this.listener?.status('reconnecting');
    socket.disconnect();
    this.retry = 0;
    this.scheduleReconnect(150);
  }

  send<E extends ClientEventName>(name: E, ...args: Parameters<ClientToServerEvents[E]>): void {
    this.socket?.emit(name, ...args);
  }

  private scheduleReconnect(delay?: number): void {
    if (this.retryTimer || this.closed) return;
    const ms = delay ?? Math.min(8000, 500 * 2 ** this.retry) + Math.random() * 300;
    this.retry += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.closed && this.socket && !this.socket.connected) this.socket.connect();
    }, ms);
  }

  private async bootstrap(): Promise<void> {
    const r = await fetch('/api/guest/bootstrap', { method: 'POST', credentials: 'same-origin' });
    if (!r.ok) throw new Error(`bootstrap ${r.status}`);
    this.guest = (await r.json()) as GuestInfo;
    this.listener?.guest(this.guest);
  }

  private async fetchTicket(): Promise<string> {
    if (!this.guest) await this.bootstrap();
    let r = await fetch('/api/socket-ticket', { method: 'POST', credentials: 'same-origin' });
    if (r.status === 401 || r.status === 403) {
      // cookie 過期或被清掉:重新建立訪客身分再拿一次。
      await this.bootstrap();
      r = await fetch('/api/socket-ticket', { method: 'POST', credentials: 'same-origin' });
    }
    if (!r.ok) throw new Error(`ticket ${r.status}`);
    const body = (await r.json()) as { ticket: string };
    return body.ticket;
  }
}
