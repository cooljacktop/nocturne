// ============================================================
//  /api/kv  ─ 夜襲城塞 連線對戰的房間配對後端(通用 KV store)
//
//  GET  /api/kv?key=<k>          → { value: <string|null>, store }
//  GET  /api/kv?key=__health__   → { ok:true, store }
//  POST /api/kv  { key, value }  → { ok:true, store }
//
//  儲存後端優先順序:
//    1. Vercel KV / Upstash Redis(偵測到環境變數時,明確 opt-in)
//    2. Supabase(預設即用:內建公開專案的 URL + publishable key)
//    3. In-memory Map(前兩者皆停用時的最後手段,單 instance)
//
//  Supabase 為預設,所以「部署完不必額外設定」即可跨裝置連線對戰。
//  publishable(anon)key 本就設計為可公開內嵌,資料安全由 RLS 控管;
//  對應的 siege_rooms 表已設定「anon 僅能讀寫本表」的政策,不影響其他資料。
//  要改用你自己的專案:設環境變數 SUPABASE_URL / SUPABASE_ANON_KEY 覆蓋即可。
// ============================================================

const TTL_SECONDS = 60 * 60; // 房間資料 1 小時後過期

// ---- 1. Vercel KV / Upstash(有環境變數才 opt-in)----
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

// ---- 2. Supabase(預設後端)----
const SUPA_URL   = process.env.SUPABASE_URL || 'https://vmcbmmoceplrjcdgaybx.supabase.co';
const SUPA_KEY   = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_KEY ||
                   'sb_publishable_4_UNdvAcLlMIfdGhMfl3gQ_g4MiQWf-';
const SUPA_TABLE = process.env.SUPABASE_TABLE || 'siege_rooms';
function hasSupabase() { return !!(SUPA_URL && SUPA_KEY); }
function supaHeaders(extra) {
  return { apikey: SUPA_KEY, Authorization: 'Bearer ' + SUPA_KEY,
           'Content-Type': 'application/json', ...(extra || {}) };
}
async function supaGet(key) {
  const u = `${SUPA_URL}/rest/v1/${SUPA_TABLE}?key=eq.${encodeURIComponent(key)}` +
            `&select=payload,expires_at&limit=1`;
  const r = await fetch(u, { headers: supaHeaders() });
  if (!r.ok) throw new Error('supabase get ' + r.status);
  const rows = await r.json();
  if (!Array.isArray(rows) || !rows.length) return null;
  const row = rows[0];
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) return null;
  return row.payload ?? null;
}
async function supaSet(key, value) {
  const expires_at = new Date(Date.now() + TTL_SECONDS * 1000).toISOString();
  const r = await fetch(`${SUPA_URL}/rest/v1/${SUPA_TABLE}`, {
    method: 'POST',
    headers: supaHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify({ key, payload: value, expires_at }),
  });
  if (!r.ok) throw new Error('supabase set ' + r.status);
  // 順手清掉過期房間(fire-and-forget,不阻塞回應)
  if (Math.random() < 0.1) {
    fetch(`${SUPA_URL}/rest/v1/${SUPA_TABLE}?expires_at=lt.${new Date().toISOString()}`, {
      method: 'DELETE', headers: supaHeaders({ Prefer: 'return=minimal' }),
    }).catch(() => {});
  }
}

// ---- 3. 本地 fallback(僅單 instance 有效)----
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

// ---- 後端選擇 ----
// store === 'kv' / 'supabase' → 跨 instance 持久共享,連線對戰可正常運作
// store === 'memory'          → 單 instance 記憶體,serverless 多 instance 下房間不互通
function backend() {
  if (hasKV())       return 'kv';
  if (hasSupabase()) return 'supabase';
  return 'memory';
}

async function storeGet(store, key) {
  if (store === 'kv') {
    const kv = await getKV();
    const o = await kv.get(key);            // 我們存的是 { payload: <string> }
    return o && typeof o === 'object' ? o.payload ?? null : null;
  }
  if (store === 'supabase') return await supaGet(key);
  return memGet(key);
}
async function storeSet(store, key, value) {
  if (store === 'kv') {
    const kv = await getKV();
    // 包一層 wrapper,避免 KV 對「看起來像 JSON 的字串」自動反序列化
    await kv.set(key, { payload: value }, { ex: TTL_SECONDS });
    return;
  }
  if (store === 'supabase') { await supaSet(key, value); return; }
  memSet(key, value);
}

export default async function handler(req, res) {
  // CORS(方便日後前後端分離部署;同源部署可忽略)
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const store = backend();

  try {
    if (req.method === 'GET') {
      const key = req.query.key;
      if (!key) return res.status(400).json({ error: 'missing key' });
      // 健康檢查:前端用來判斷後端是否為跨裝置可用的共享儲存
      if (key === '__health__') {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(200).json({ ok: true, store });
      }
      const value = await storeGet(store, key);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ value, store });
    }

    if (req.method === 'POST') {
      const { key, value } = req.body || {};
      if (!key || typeof value !== 'string') {
        return res.status(400).json({ error: 'need { key, value:string }' });
      }
      await storeSet(store, key, value);
      return res.status(200).json({ ok: true, store });
    }

    return res.status(405).json({ error: 'method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: String(err && err.message || err) });
  }
}
