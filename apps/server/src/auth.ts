import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { GuestInfo } from '@mj/protocol';
import type { Clock } from './clock';
import type { Store } from './store';

export const COOKIE_NAME = 'mj_sid';
const MAX_TICKETS = 50000;

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) out[k] = part.slice(i + 1).trim();
  }
  return out;
}

/** 訪客身分(cookie)與一次性連線票券。 */
export class Auth {
  private tickets = new Map<string, { guest: GuestInfo; expires: number }>();

  constructor(
    private store: Store,
    private clock: Clock,
    private ticketTtlMs: number,
  ) {}

  /** cookie 對應的訪客;沒有或無效回傳 null。 */
  async guestFromCookie(cookieHeader: string | undefined): Promise<GuestInfo | null> {
    const token = parseCookies(cookieHeader)[COOKIE_NAME];
    if (!token || !/^[A-Za-z0-9_-]{20,128}$/.test(token)) return null;
    return this.store.findGuestByTokenHash(hashToken(token));
  }

  /** 建立新訪客,回傳原始 token(只會出現在 Set-Cookie)。 */
  async createGuest(): Promise<{ guest: GuestInfo; token: string }> {
    const token = randomBytes(32).toString('base64url');
    const guest: GuestInfo = { id: randomUUID(), name: `玩家${String(randomInt(0, 10000)).padStart(4, '0')}` };
    await this.store.createGuest({ ...guest, tokenHash: hashToken(token) });
    return { guest, token };
  }

  issueTicket(guest: GuestInfo): string {
    const now = this.clock.now();
    if (this.tickets.size >= MAX_TICKETS / 2) {
      for (const [k, v] of this.tickets) if (v.expires <= now) this.tickets.delete(k);
    }
    if (this.tickets.size >= MAX_TICKETS) {
      // 仍然爆量就丟掉最舊的(Map 依插入順序)。
      const oldest = this.tickets.keys().next().value;
      if (oldest !== undefined) this.tickets.delete(oldest);
    }
    const ticket = randomBytes(24).toString('base64url');
    this.tickets.set(ticket, { guest, expires: now + this.ticketTtlMs });
    return ticket;
  }

  /** 票券只能用一次;過期或不存在回傳 null。 */
  consumeTicket(ticket: string): GuestInfo | null {
    const t = this.tickets.get(ticket);
    if (!t) return null;
    this.tickets.delete(ticket);
    return t.expires > this.clock.now() ? t.guest : null;
  }
}
