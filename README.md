# 🏰 夜襲城塞 · SIEGE NOCTURNE

非對稱雙人即時守城遊戲。一方**守城**(建塔、升級、死守到終場),一方**派怪**(召喚大軍、攻破城門)。單一 HTML 檔前端、零框架、可離線遊玩,並附一個可選的 Vercel serverless 後端做線上房間配對。

- 🎖️ **40 位指揮官**(守/攻各 20),每位有獨立被動 + 主動技
- 🗺️ **20 張戰場**,路徑走法各異,可手選或隨機
- ⏱️ **可選時長** 2 / 3 / 4 / 5 分鐘,城牆 HP 自動縮放
- ⚖️ **經過平衡測試**:四種時長攻方勝率皆落在 42–59%(見下方)
- 📱 針對手機直向優化,像素風

---

## 快速開始

```bash
git clone <your-repo-url> siege-nocturne
cd siege-nocturne
npm run dev        # → http://localhost:3000
```

`npm run dev` 會起一個本地伺服器,同時用記憶體模擬 `/api/kv`,所以你開**兩個瀏覽器分頁**就能測試連線對戰(一頁建房拿代碼,另一頁輸入代碼加入)。

> 不想裝任何東西?直接用瀏覽器打開 `index.html` 也能玩 —— 單人模式完整可用,只是連線對戰需要上面的伺服器或部署後的環境。

---

## 部署到 Vercel

這是一個「靜態 HTML + Serverless Function」專案,Vercel 零設定即可部署。

### 1. 推上 GitHub

```bash
git init
git add .
git commit -m "夜襲城塞 v2"
git branch -M main
git remote add origin <your-repo-url>
git push -u origin main
```

### 2. 匯入 Vercel

到 [vercel.com/new](https://vercel.com/new) 匯入這個 repo。Framework Preset 選 **Other**,其餘保持預設,直接 Deploy。部署後:

- `/` → 遊戲(`index.html`)
- `/api/kv` → 房間配對 serverless function(`api/kv.js`)

**部署完就能玩,連線對戰也不必額外設定** —— `/api/kv` 內建一組共享 Supabase 後端,雙方在**不同裝置**上輸入同一組 4 位代碼即可對戰。房間資料設 1 小時 TTL 自動清除。

### 3.(選填)改用你自己的後端

內建後端夠用了,但你也可以換成自己的儲存,只要在 Vercel 專案設環境變數(優先序:Vercel KV/Upstash > Supabase > 記憶體):

- **自己的 Supabase**:設 `SUPABASE_URL` + `SUPABASE_ANON_KEY`(見下方建表 SQL)
- **Vercel KV / Upstash**:到 **Storage → Create Database → KV**,綁定後 Vercel 會自動注入 `KV_REST_API_URL` / `KV_REST_API_TOKEN`,Redeploy 即生效

換自己的 Supabase 時,先在該專案跑一次建表 SQL(隔離表,anon 僅能讀寫本表):

```sql
create table if not exists public.siege_rooms (
  key text primary key, payload text not null,
  expires_at timestamptz not null default (now() + interval '1 hour')
);
alter table public.siege_rooms enable row level security;
grant select, insert, update, delete on public.siege_rooms to anon;
create policy siege_rooms_anon_rw on public.siege_rooms
  for all to anon using (true) with check (true);
```

> 完整變數清單見 `.env.example`。publishable(anon)key 本就設計為可公開內嵌,資料安全由 RLS 控管。

### 連不上?看大廳狀態列

大廳頂端會即時顯示連線後端狀態,一眼判斷「為什麼連不上」:

| 狀態列 | 意思 | 連線對戰 |
|--------|------|----------|
| 🟢 共享雲端資料庫就緒 | 內建 / 自訂 Supabase | ✅ 跨裝置可用 |
| 🟢 共享 KV 就緒 | 已接 Vercel KV / Upstash | ✅ 跨裝置可用 |
| 🟢 本地開發後端就緒 | `npm run dev` 環境 | ✅ 同機多分頁可測 |
| ⚠️ 尚未接上共享資料庫 | 共享後端全被停用 | ❌ 不同裝置看不到彼此房間 |
| 🔴 後端無回應 | `/api/kv` 連不上 | ❌ 檢查部署 |

> 內建 Supabase 後端讓「跨裝置連線對戰」開箱即用;⚠️ 只會在你把內建後端也停掉、且沒接其他儲存時出現。

---

## 連線是怎麼運作的

刻意做得很輕量,不需要 WebSocket 伺服器:

- **守城端**是權威模擬主機,以 60fps 在本地跑完整戰局
- **派怪端**送出「出怪 / 施技」指令,並接收守城端的狀態快照,在本地插值推進怪物位置,所以雙方畫面都流暢
- 兩端透過 `/api/kv` 以約 1.3 秒間隔輪詢同步

前端只依賴兩個函式 `sGet` / `sSet`(見 `index.html` 內「連線儲存層」),它會自動偵測環境:

| 環境 | 後端 |
|------|------|
| 一般網頁(Vercel / 本地 dev) | `/api/kv` REST |
| Anthropic Artifact | `window.storage` |
| 直接開檔 `file://` | 停用連線(單人 only) |

要換成別的資料庫或改成 WebSocket,只需改 `api/kv.js` 與那一小段儲存層,遊戲邏輯完全不用動。

---

## 平衡測試

改完任何數值後,跑:

```bash
npm run balance          # 預設每時長 100 局
npm run balance 200      # 加大樣本
```

它會從 `index.html` 抽出遊戲核心(剝離畫面),讓 AI 攻守雙方以實戰策略反覆對打,回報各時長攻方勝率。目標區間 **40–60%**:

```
  2 分鐘  攻方 42%  ████████░░░░░░░░░░░░  ✓
  3 分鐘  攻方 59%  ████████████░░░░░░░░  ✓
  4 分鐘  攻方 57%  ███████████░░░░░░░░░  ✓
  5 分鐘  攻方 42%  ████████░░░░░░░░░░░░  ✓
  ★ 全時長平衡達標(40–60%)
```

任一時長超出區間會以非零碼結束,方便接 CI。

---

## 專案結構

```
siege-nocturne/
├── index.html            # 遊戲本體(前端全部在這:UI + 模擬 + 繪圖)
├── api/
│   └── kv.js             # Vercel serverless:房間配對 KV 後端
├── scripts/
│   ├── dev-server.js     # 本地開發:靜態服務 + 模擬 /api/kv
│   └── balance-test.js   # 平衡測試(純 Node,無相依)
├── package.json
├── vercel.json
├── .env.example
└── README.md
```

## 玩法速查

**守城方** 金幣隨時間 + 擊殺累積 → 選塔種點地圖空格建造 → 點塔可升級(最高 Lv3)或拆除。塔種:箭塔(對空快射)、炮塔(範圍轟炸、僅地面)、冰霜塔(減速)、奧術塔(高傷狙擊)。城牆低於 25% 觸發「背水一戰」減傷。

**派怪方** 魔力自動回復 → 點卡片即刻出怪。單位:哥布林(人海)、狼騎兵(高速)、獸人(肉盾)、夜梟蝠(飛行、炮塔打不到)、石魔像(攻城)、古龍(飛行毀滅者)。另有進軍號角(全軍加速)與魔力強化。

雙方各選 1 位指揮官,被動全程生效,主動技有冷卻。

---

## License

MIT
