import type { GuestInfo } from '@mj/protocol';
import type { GameEvent, GameStart } from '@mj/rules';

export interface GuestRecord extends GuestInfo {
  /** sha256(cookie token) 的 hex;原始 token 不落地。 */
  tokenHash: string;
}

export interface HandPlayer {
  seat: number;
  name: string;
  isBot: boolean;
  userId: string | null;
}

/** 一局的完整(全知)紀錄。 */
export interface HandRecord {
  id: string;
  roomId: string;
  handNo: number;
  startedAt: number;
  endedAt: number;
  start: GameStart;
  events: GameEvent[];
  result: { type: 'win' | 'draw'; deltas: number[]; scores: number[] };
  players: HandPlayer[];
}

export interface Store {
  readonly kind: 'pg' | 'memory';
  init(): Promise<void>;
  createGuest(g: GuestRecord): Promise<void>;
  findGuestByTokenHash(tokenHash: string): Promise<GuestInfo | null>;
  saveHand(h: HandRecord): Promise<void>;
  listHands(roomId: string): Promise<HandRecord[]>;
  /** 資料庫是否可用。 */
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

export class MemoryStore implements Store {
  readonly kind = 'memory' as const;
  private guests = new Map<string, GuestInfo>();
  readonly hands: HandRecord[] = [];
  /** 記憶體模式只留最近這麼多局,避免長時間執行時無限成長。 */
  constructor(private maxHands = 1000) {}

  async init(): Promise<void> {}
  async createGuest(g: GuestRecord): Promise<void> {
    this.guests.set(g.tokenHash, { id: g.id, name: g.name });
  }
  async findGuestByTokenHash(tokenHash: string): Promise<GuestInfo | null> {
    return this.guests.get(tokenHash) ?? null;
  }
  async saveHand(h: HandRecord): Promise<void> {
    this.hands.push(structuredClone(h));
    if (this.hands.length > this.maxHands) this.hands.splice(0, this.hands.length - this.maxHands);
  }
  async listHands(roomId: string): Promise<HandRecord[]> {
    return this.hands.filter((h) => h.roomId === roomId).sort((a, b) => a.handNo - b.handNo);
  }
  async ping(): Promise<boolean> {
    return true;
  }
  async close(): Promise<void> {}
}

/** pg.Pool 用到的最小介面(測試可替換)。 */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
  end(): Promise<void>;
}

export const SCHEMA_SQL = [
  `CREATE TABLE IF NOT EXISTS guests (
     id uuid PRIMARY KEY,
     name text NOT NULL,
     token_hash text NOT NULL UNIQUE,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS hands (
     id uuid PRIMARY KEY,
     room_id text NOT NULL,
     hand_no integer NOT NULL,
     started_at timestamptz NOT NULL,
     ended_at timestamptz NOT NULL,
     start jsonb NOT NULL,
     events jsonb NOT NULL,
     result jsonb NOT NULL,
     players jsonb NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS hands_room_idx ON hands (room_id, hand_no)`,
];

export class PgStore implements Store {
  readonly kind = 'pg' as const;
  constructor(private db: Queryable) {}

  static async connect(connectionString: string): Promise<PgStore> {
    const pg = await import('pg');
    const Pool = pg.default?.Pool ?? (pg as any).Pool;
    const pool = new Pool({ connectionString, max: 5 });
    // 閒置連線出錯不該讓行程掛掉。
    pool.on('error', (err: Error) => console.error('[pg] idle client error', err.message));
    return new PgStore(pool as Queryable);
  }

  async init(): Promise<void> {
    for (const sql of SCHEMA_SQL) await this.db.query(sql);
  }
  async createGuest(g: GuestRecord): Promise<void> {
    await this.db.query('INSERT INTO guests (id, name, token_hash) VALUES ($1, $2, $3)', [g.id, g.name, g.tokenHash]);
  }
  async findGuestByTokenHash(tokenHash: string): Promise<GuestInfo | null> {
    const r = await this.db.query('SELECT id, name FROM guests WHERE token_hash = $1', [tokenHash]);
    const row = r.rows[0];
    return row ? { id: String(row.id), name: String(row.name) } : null;
  }
  async saveHand(h: HandRecord): Promise<void> {
    // jsonb 參數一律自己 stringify:pg 會把 JS 陣列當成 PostgreSQL 陣列。
    await this.db.query(
      `INSERT INTO hands (id, room_id, hand_no, started_at, ended_at, start, events, result, players)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb)`,
      [
        h.id,
        h.roomId,
        h.handNo,
        new Date(h.startedAt),
        new Date(h.endedAt),
        JSON.stringify(h.start),
        JSON.stringify(h.events),
        JSON.stringify(h.result),
        JSON.stringify(h.players),
      ],
    );
  }
  async listHands(roomId: string): Promise<HandRecord[]> {
    const r = await this.db.query(
      `SELECT id, room_id, hand_no, started_at, ended_at, start, events, result, players
       FROM hands WHERE room_id = $1 ORDER BY hand_no, ended_at`,
      [roomId],
    );
    return r.rows.map((row) => ({
      id: String(row.id),
      roomId: String(row.room_id),
      handNo: Number(row.hand_no),
      startedAt: new Date(row.started_at).getTime(),
      endedAt: new Date(row.ended_at).getTime(),
      start: row.start,
      events: row.events,
      result: row.result,
      players: row.players,
    }));
  }
  async ping(): Promise<boolean> {
    try {
      await this.db.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }
  async close(): Promise<void> {
    await this.db.end();
  }
}
