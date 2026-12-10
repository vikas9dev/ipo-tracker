// IPO tracker — a small local site. No dependencies: Node 20+ only.
//
//   node server.mjs            → http://127.0.0.1:39531
//   PORT=4000 node server.mjs  → another port
//
// The server also runs the fetcher: on start (if data is over 1 hour old) and then
// every REFRESH_HOURS. Run it on ONE machine only — two machines writing
// gmp_history.json would conflict on git sync.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFetch } from './lib/fetcher.mjs';
import { ID_RE, detailPayload, listPayload, load } from './lib/api.mjs';
import { FILES, readJson } from './lib/store.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 39531;
const HOST = process.env.HOST || '127.0.0.1';
const REFRESH_HOURS = Number(process.env.REFRESH_HOURS) || 3;

let running = null;
function refresh() {
  if (!running) {
    running = runFetch({ log: console.log })
      .catch((e) => console.error('[ipo] fetch crashed:', e))
      .finally(() => {
        running = null;
      });
  }
  return running;
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    // Same paths as the static GitHub Pages build, so the page works unchanged on both.
    if (req.method === 'GET' && url.pathname === '/api/list.json') {
      return send(res, 200, listPayload(load(), { mode: 'server', running: !!running, refreshHours: REFRESH_HOURS }));
    }
    const m = /^\/api\/ipo\/([^/]+)\.json$/.exec(url.pathname);
    if (req.method === 'GET' && m && ID_RE.test(m[1])) {
      const p = detailPayload(load(), m[1]);
      return p ? send(res, 200, p) : send(res, 404, { error: 'not found' });
    }
    if (req.method === 'POST' && url.pathname === '/api/refresh') {
      // A custom header blocks simple cross-site form posts.
      if (req.headers['x-ipo-refresh'] !== '1') return send(res, 403, { error: 'missing header' });
      refresh();
      return send(res, 202, { running: true });
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });

    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    }
    return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[ipo] http://${HOST}:${PORT}  (auto-refresh every ${REFRESH_HOURS}h)`);
  const lastOk = Date.parse(readJson(FILES.meta, {}).lastOk || 0) || 0;
  if (Date.now() - lastOk > 36e5) refresh();
  setInterval(refresh, REFRESH_HOURS * 36e5).unref();
});
