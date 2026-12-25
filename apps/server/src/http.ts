import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { COOKIE_NAME } from './auth';
import type { Auth } from './auth';
import type { Store } from './store';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
};

const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export interface HttpOptions {
  auth: Auth;
  store: Store;
  /** 前端建置輸出的資料夾;null 表示不提供靜態檔。 */
  webDist: string | null;
  log: (msg: string, err?: unknown) => void;
}

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}): void {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(data);
}

function isHttps(req: IncomingMessage): boolean {
  const xf = req.headers['x-forwarded-proto'];
  return (Array.isArray(xf) ? xf[0] : xf)?.split(',')[0].trim() === 'https';
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

async function serveStatic(req: IncomingMessage, res: ServerResponse, root: string, pathname: string): Promise<void> {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (rel.includes('\0')) {
    res.writeHead(400).end();
    return;
  }
  const base = path.resolve(root);
  let file = path.resolve(base, '.' + path.posix.normalize('/' + rel));
  if (file !== base && !file.startsWith(base + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  if (file === base || !(await isFile(file))) {
    // 有副檔名的路徑找不到就是 404;其餘交給前端路由(index.html)。
    if (path.extname(rel) !== '' && rel !== '/index.html') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
      return;
    }
    file = path.join(base, 'index.html');
    if (!(await isFile(file))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
      return;
    }
  }
  const ext = path.extname(file).toLowerCase();
  const relFile = path.relative(base, file).split(path.sep).join('/');
  // Vite 的 assets/ 檔名帶內容雜湊,可以放心長期快取。
  const cache = relFile.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  const st = await stat(file);
  res.writeHead(200, {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

export function createHttpHandler(o: HttpOptions) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const p = url.pathname;
      req.resume(); // API 不讀 body

      if (p === '/api/health') {
        if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method not allowed' });
        if (o.store.kind === 'memory') return json(res, 200, { ok: true, db: 'memory' });
        const up = await o.store.ping();
        return json(res, up ? 200 : 503, { ok: up, db: up ? 'up' : 'down' });
      }

      if (p === '/api/guest/bootstrap') {
        if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
        const existing = await o.auth.guestFromCookie(req.headers.cookie);
        if (existing) return json(res, 200, existing);
        const { guest, token } = await o.auth.createGuest();
        const cookie =
          `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}` +
          (isHttps(req) ? '; Secure' : '');
        return json(res, 200, guest, { 'Set-Cookie': cookie });
      }

      if (p === '/api/socket-ticket') {
        if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
        const guest = await o.auth.guestFromCookie(req.headers.cookie);
        if (!guest) return json(res, 401, { error: 'unauthorized' });
        return json(res, 200, { ticket: o.auth.issueTicket(guest) });
      }

      if (p.startsWith('/api/') || p === '/api') return json(res, 404, { error: 'not found' });

      if (o.webDist && (req.method === 'GET' || req.method === 'HEAD')) {
        return await serveStatic(req, res, o.webDist, p);
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
    } catch (err) {
      o.log('http handler failed', err);
      if (!res.headersSent) json(res, 500, { error: 'internal error' });
      else res.destroy();
    }
  };
}
