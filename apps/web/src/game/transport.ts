import type { ClientToServerEvents, GuestInfo, ServerToClientEvents } from '@mj/protocol';

/**
 * 連線層的最小介面。store 只認這個介面:正式連線(socketTransport)、
 * 離線示範(demoTransport)、單元測試用的假連線(fakeTransport)都實作它。
 */
export type ConnStatus = 'idle' | 'connecting' | 'online' | 'reconnecting' | 'offline';

export type ServerEventName = keyof ServerToClientEvents;
export type ClientEventName = keyof ClientToServerEvents;
export type ServerPayload<E extends ServerEventName> = Parameters<ServerToClientEvents[E]>[0];

export interface TransportListener {
  status(status: ConnStatus): void;
  guest(guest: GuestInfo): void;
  event<E extends ServerEventName>(name: E, payload: ServerPayload<E>): void;
}

export interface Transport {
  /** 開始連線;之後自行維持(斷線自動重連)。 */
  open(listener: TransportListener): void;
  close(): void;
  /** 放棄目前連線並重連,好讓伺服器重送快照(事件序號對不上時用)。 */
  resync(): void;
  send<E extends ClientEventName>(name: E, ...args: Parameters<ClientToServerEvents[E]>): void;
}

export const SERVER_EVENTS: ServerEventName[] = [
  'room:state',
  'game:start',
  'game:events',
  'game:turn',
  'game:claim',
  'game:snapshot',
  'game:end',
  'game:autoPlay',
  'room:error',
  'server:restarting',
];
