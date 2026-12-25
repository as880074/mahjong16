import type { ClientToServerEvents } from '@mj/protocol';
import type { ClientEventName, ServerEventName, ServerPayload, Transport, TransportListener } from './transport';

/** 測試用假連線:記下送出的訊息,並讓測試扮演伺服器。 */
export class FakeTransport implements Transport {
  listener: TransportListener | null = null;
  sent: { name: ClientEventName; args: unknown[] }[] = [];
  resyncs = 0;
  closed = false;

  open(listener: TransportListener): void {
    this.listener = listener;
    listener.status('connecting');
  }
  close(): void {
    this.closed = true;
  }
  resync(): void {
    this.resyncs += 1;
  }
  send<E extends ClientEventName>(name: E, ...args: Parameters<ClientToServerEvents[E]>): void {
    this.sent.push({ name, args });
  }

  // ---- 測試端 ----
  online(): void {
    this.listener!.guest({ id: 'g1', name: '測試客' });
    this.listener!.status('online');
  }
  serve<E extends ServerEventName>(name: E, payload: ServerPayload<E>): void {
    this.listener!.event(name, payload);
  }
  last(name: ClientEventName): unknown[] | undefined {
    for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i].name === name) return this.sent[i].args;
    return undefined;
  }
  /** 回覆最後一次帶 ack 的請求。 */
  ack(name: ClientEventName, result: unknown): void {
    const args = this.last(name);
    const cb = args?.[args.length - 1];
    if (typeof cb !== 'function') throw new Error(`no ack pending for ${name}`);
    (cb as (r: unknown) => void)(result);
  }
}
