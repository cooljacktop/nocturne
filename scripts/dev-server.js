// ============================================================
//  本地開發伺服器  ─  npm run dev
//
//  - serve 專案根目錄的靜態檔(index.html)
//  - 用記憶體模擬 /api/kv,讓連線對戰在本機就能兩個分頁對打
//    (資料存在 process 記憶體,重啟即清空,僅供開發測試)
//
//  正式部署到 Vercel 時不會用到這支;Vercel 會直接跑 api/kv.js。
// ============================================================
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PORT = process.env.PORT || 3000;
const TTL = 60 * 60 * 1000;

const store = new Map(); // key -> { val, exp }
function kvGet(k) {
  const e = store.get(k);
  if (!e) return null;
  if (e.exp && Date.now() > e.exp) { store.delete(k); return null; }
  return e.val;
}
function kvSet(k, v) { store.set(k, { val: v, exp: Date.now() + TTL }); }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => resolve(b));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // ---- 模擬 /api/kv ----
  if (url.pathname === '/api/kv') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET') {
      const key = url.searchParams.get('key');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // dev-memory:單一 Node process,同機多分頁共享,適合本地測試連線對戰
      if (key === '__health__') return res.end(JSON.stringify({ ok: true, store: 'dev-memory' }));
      return res.end(JSON.stringify({ value: key ? kvGet(key) : null, store: 'dev-memory' }));
    }
    if (req.method === 'POST') {
      try {
        const { key, value } = JSON.parse(await readBody(req) || '{}');
        if (!key || typeof value !== 'string') {
          res.writeHead(400); return res.end(JSON.stringify({ error: 'bad body' }));
        }
        kvSet(key, value);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ ok: true, store: 'dev-memory' }));
      } catch {
        res.writeHead(400); return res.end(JSON.stringify({ error: 'bad json' }));
      }
    }
    res.writeHead(405); return res.end();
  }

  // ---- 靜態檔 ----
  let path = url.pathname === '/' ? '/index.html' : url.pathname;
  try {
    const buf = await readFile(join(ROOT, path));
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`\n  🏰 夜襲城塞 dev server`);
  console.log(`  ▸ http://localhost:${PORT}`);
  console.log(`  ▸ /api/kv 已用記憶體模擬,可開兩個分頁測試連線對戰`);
  console.log(`  ▸ Ctrl+C 結束\n`);
});
