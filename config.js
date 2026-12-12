// ===== 我們跑跑去：設定檔 =====
// 照 README.md 的步驟取得下面兩個值，貼上後存檔即可。
// 兩個都留空也能用：會變成「單人模式＋內建規則提醒」。

// 1) Firebase 專案設定（多人即時同步用）
//    Firebase 主控台 → 專案設定 → 一般 → 你的應用程式 → SDK 設定和配置 → 「設定」
//    把整個物件貼進來，例如：
//    export const FIREBASE = {
//      apiKey: "AIza...",
//      authDomain: "runrun-xxxx.firebaseapp.com",
//      databaseURL: "https://runrun-xxxx-default-rtdb.asia-southeast1.firebasedatabase.app",
//      projectId: "runrun-xxxx",
//      appId: "1:123:web:abc"
//    };
export const FIREBASE = {
  apiKey: "AIzaSyDlKr4MQy_wnqP5fxfjq9JNQUqXxXcsR6Y",
  authDomain: "runrun-65b16.firebaseapp.com",
  databaseURL: "https://runrun-65b16-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "runrun-65b16",
  storageBucket: "runrun-65b16.firebasestorage.app",
  messagingSenderId: "442766622552",
  appId: "1:442766622552:web:b3b044b6e5ac957d692f2d"
};

// 2) AI 調度員的 Cloudflare Worker 網址（AI 用）
//    例如：export const AI_URL = "https://runrun-ai.你的帳號.workers.dev";
export const AI_URL = "https://morning-cell-1347.wn01sophie.workers.dev/";
