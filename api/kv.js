// ============================================================
//  /api/kv  ─ 夜襲城塞 連線對戰的房間配對後端(通用 KV store)
//
//  GET  /api/kv?key=<k>        → { value: <string|null> }
//  POST /api/kv  { key, value }→ { ok: true }
//
//  儲存後端優先順序:
//    1. Vercel KV / Upstash Redis(偵測到環境變數時自動啟用)
//    2. In-memory Map(本地 `vercel dev` 用,單一 instance、重啟即失效)
//
//  遊戲前端的 sGet / sSet 只依賴這兩個路由,
//  所以要換成別的資料庫,只需改這個檔案。
// ============================================================

const TTL_SECONDS = 60 * 60; // 房間資料 1 小時後自動過期,避免 KV 累積垃圾

// ---- 本地 fallback(僅單 instance 有效)----
const mem = globalThis.__siegeMem || (globalThis.__siegeMem = new Map());
function memGet(key) {
  const e = mem.get(key);
  if (!e) return null;
  if (e.exp && Date.now() > e.exp) { mem.delete(key); return null; }
  return e.val;
}
function memSet(key, val) {
  mem.set(key, { val, exp: Date.now() + TTL_SECONDS * 1000 });
}

// ---- Vercel KV / Upstash(有環境變數才載入)----
function hasKV() {
  return !!(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) ||
         !!(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}
let _kv = null;
async function getKV() {
  if (_kv) return _kv;
  const { kv } = await import('@vercel/kv');
  _kv = kv;
  return _kv;
}

export default async function handler(req, res) {
  // CORS(方便日後前後端分離部署;同源部署可忽略)
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  // store === 'kv'    → 跨 instance 持久共享,連線對戰可正常運作
  // store === 'memory'→ 單 instance 記憶體,serverless 多 instance 下房間不互通
  const store = hasKV() ? 'kv' : 'memory';

  try {
    if (req.method === 'GET') {
      const key = req.query.key;
      if (!key) return res.status(400).json({ error: 'missing key' });
      // 健康檢查:前端用來判斷後端是否為跨裝置可用的共享儲存
      if (key === '__health__') {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({ ok: true, store });
      }
      let value = null;
      if (hasKV()) {
        const kv = await getKV();
        const o = await kv.get(key);           // 我們存的是 { payload: <string> }
        value = o && typeof o === 'object' ? o.payload ?? null : null;
      } else {
        value = memGet(key);
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ value, store });
    }

    if (req.method === 'POST') {
      const { key, value } = req.body || {};
      if (!key || typeof value !== 'string') {
        return res.status(400).json({ error: 'need { key, value:string }' });
      }
      if (hasKV()) {
        const kv = await getKV();
        // 包一層 wrapper,避免 KV 對「看起來像 JSON 的字串」自動反序列化
        await kv.set(key, { payload: value }, { ex: TTL_SECONDS });
      } else {
        memSet(key, value);
      }
      return res.status(200).json({ ok: true, store });
    }

    return res.status(405).json({ error: 'method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err && err.message || err) });
  }
}
