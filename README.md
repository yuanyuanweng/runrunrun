# 我們跑跑去

讓配速不同的好朋友也能一起跑：填好每個人的配速、在地圖選會合點，網站算出每個人要跑多遠；跑步時用手機 GPS 記錄，朋友之間即時看見彼此、互相加油，AI 調度員會用語音提醒你該多繞、放慢還是直接去會合點。

網站分三層，**每一層都可以先不做**：

| 你完成了… | 網站會變成… |
|---|---|
| 只上傳到 GitHub Pages | 單人模式：真的 GPS 跑步＋內建規則提醒＋邀請連結分享路線 |
| ＋ 第 2 步 Firebase | 多人模式：同一房間即時同步路線、位置、加油、「我跑不動了」 |
| ＋ 第 3 步 AI | AI 調度員：AI 建議路線走法、回答需求、跑步中用語音提醒 |

---

## 第 1 步：放上 GitHub Pages

1. GitHub 建立 Public repository，例如 `runrun`。
2. 把資料夾裡的檔案拖進 repository 最外層：`index.html`、`app.js`、`config.js`、`sw.js`、`manifest.webmanifest`、`icon.svg`、`README.md`、`database.rules.json`，以及 `worker` 資料夾（可以不放，它是給 Cloudflare 用的）。
3. Settings → Pages → Deploy from a branch → `main` / `(root)` → Save。
4. 1–2 分鐘後，網址是 `https://你的帳號.github.io/runrun/`。

---

## 第 2 步：多人即時同步（Firebase，免費方案即可）

1. 到 https://console.firebase.google.com 建立專案（Google Analytics 可關閉）。
2. 左側「建構 → Authentication」→ 開始使用 →「登入方式」→ 啟用 **匿名**。
3. 左側「建構 → Realtime Database」→ 建立資料庫 → 位置選 **新加坡（asia-southeast1）** → 以**鎖定模式**啟動。
4. Realtime Database 的「規則」分頁：把 `database.rules.json` 的內容整個貼上 → 發布。
5. 專案設定（齒輪）→「一般」→ 下方「你的應用程式」→ 點 `</>` 新增網頁應用程式 → 會出現 `const firebaseConfig = {...}`。
6. 打開 `config.js`，把 `export const FIREBASE = null;` 改成：
   ```js
   export const FIREBASE = { apiKey: "…", authDomain: "…", databaseURL: "…", projectId: "…", appId: "…" };
   ```
   （直接把 firebaseConfig 大括號裡的內容貼進來。如果沒有 `databaseURL`，到 Realtime Database 頁面最上方複製那串網址補上。）
7. Authentication →「設定」→「授權網域」→ 新增 `你的帳號.github.io`。
8. 把改好的 `config.js` 重新上傳到 GitHub。

> Firebase 的這組設定本來就會公開在網頁上，安全靠的是第 4 步的規則（必須登入，且只能讀寫房間資料）。房間代碼是隨機的，只有拿到邀請連結的人進得來。

**多人怎麼用**：一個人開網站 → 自動建立房間 → 按「複製邀請連結」貼到群組 → 每個人點進來、選「我是誰」、按「我準備好了」→ 任何一個人按「全員出發」，大家的計時同時開始。

---

## 第 3 步：AI 調度員（Gemini API 免費額度＋Cloudflare Worker）

API 金鑰不能放在網頁裡（任何人都看得到），所以用 Cloudflare Worker 當中間人保管金鑰。

**3-1 取得 Gemini API 金鑰**
1. 到 https://aistudio.google.com → 左下「Get API key」→ Create API key。
2. 在 AI Studio 確認一個免費可用的 Flash 模型代號（例如 `gemini-flash-latest` 或畫面上顯示的 Flash 型號），記下來。

**3-2 建立 Cloudflare Worker**
1. 註冊 https://dash.cloudflare.com（免費）。
2. 左側「Workers 和 Pages」→ 建立 → 建立 Worker → 名稱填 `runrun-ai` → 部署。
3. 按「編輯程式碼」，把 `worker/worker.js` 的內容整個貼上取代 → 部署。
4. 回到這個 Worker →「設定」→「變數和祕密」：
   - 新增 **祕密** `GEMINI_API_KEY` = 你的 Gemini 金鑰
   - 新增 **變數** `ALLOWED_ORIGIN` = `https://你的帳號.github.io`（不要加 /runrun 和結尾斜線）
   - （可選）新增 **變數** `GEMINI_MODEL` = 3-1 記下的模型代號
5. 複製 Worker 網址，例如 `https://runrun-ai.你的帳號.workers.dev`。
6. 打開 `config.js`，填入 `export const AI_URL = "https://runrun-ai.你的帳號.workers.dev";`，重新上傳到 GitHub。

網站「AI 調度員」那一欄的標籤變成「AI 已連線」就成功了。AI 沒回應時網站會自動改用內建規則，不會壞掉。

---

## 測試方法

- **不用出門**：勾選「試跑模式」，假 GPS 會以 10 倍速沿著外繞路線跑到會合點（約 2–3 分鐘跑完），可以用來錄 Demo 影片。
- **真的試跑**：在校園空曠處繞一小圈。建議兩支手機同時進同一個房間，測試位置同步和加油震動。
- 有問題時，用電腦開網站、按 F12 看 Console 的錯誤訊息。

## 已知限制

- **iPhone 鎖定螢幕時網頁無法定位**，這是 Apple 對所有網站的限制，只有原生 App 能突破。網站會：(1) 加到主畫面後保持螢幕不關閉（iOS 18.4 以上）；(2) 解鎖後用直線補上鎖屏期間的距離。跑步時請讓畫面開著。
- iPhone 不支援震動，加油時改用語音提醒；Android 會震動。
- 不支援手錶與心率。
- 地圖使用 OpenStreetMap，僅供課堂與小規模使用。
