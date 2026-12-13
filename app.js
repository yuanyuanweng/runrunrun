import { FIREBASE, AI_URL } from './config.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COL = ['#FFB5C1', '#A9D3FF', '#B7E1D1', '#FFE59A', '#FFD3A8', '#D9C8FF'];
const SPEED = 10;               // 試跑模式的時間倍速
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
};
const hav = (a, b) => { const R = 6371, t = x => x * Math.PI / 180, dl = t(b[0] - a[0]), dn = t(b[1] - a[1]); const h = Math.sin(dl / 2) ** 2 + Math.cos(t(a[0])) * Math.cos(t(b[0])) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const fmtT = m => { m = Math.max(0, m); let mm = Math.floor(m), ss = Math.round((m - mm) * 60); if (ss === 60) { mm++; ss = 0; } return mm + ':' + String(ss).padStart(2, '0'); };
const fmtP = p => isFinite(p) && p > 0 && p < 30 ? Math.floor(p) + "'" + String(Math.round((p % 1) * 60)).padStart(2, '0') + '"' : '--';
const say = t => { if (!$('#voice').checked || !('speechSynthesis' in window)) return; try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t); u.lang = 'zh-TW'; u.rate = 1.05; speechSynthesis.speak(u); } catch (e) { } };
const buzz = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) { } };

/* ---------- 共享狀態 ---------- */
const DEF = { mem: [{ n: '小快', p: 5.5, k: 5 }, { n: '小聊', p: 7, k: 4 }, { n: '小慢', p: 8, k: 3 }], start: null, meet: null, meetName: '', startName: '', extra: [], ai: null, pick: 0, route: null, want: [], startAt: 0 };
let S = { ...DEF, ...store.get('rr-plan', {}) };
let fb = null, room = null, offset = 0, joinTs = Date.now();
let runners = {};                 // 其他人的即時狀態
const now = () => Date.now() + offset;
let whoKey = 'rr-who';
let who = 0;

/* ---------- Firebase ---------- */
async function initFirebase() {
  if (!FIREBASE) return null;
  const base = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const [app, dbm, authm] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-database.js'), import(base + 'firebase-auth.js')]);
  const a = app.initializeApp(FIREBASE);
  await authm.signInAnonymously(authm.getAuth(a));
  return { db: dbm.getDatabase(a), ...dbm };
}
const R_ = p => fb.ref(fb.db, `rooms/${room}/${p}`);
let pushTimer = null;
function savePlan() {
  store.set('rr-plan', S);
  if (!fb) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { const { startAt, ...rest } = S; fb.update(R_('plan'), rest).catch(() => { }); }, 350);
}
function sendEvent(e) { if (fb) fb.push(R_('events'), { ...e, ts: now() }).catch(() => { }); }

async function joinRoom() {
  try { fb = await initFirebase(); } catch (e) { fb = null; console.warn('Firebase 失敗', e); }
  if (!fb) { fromHashPlan(); renderAll(); return; }
  const m = location.hash.match(/^#r=([A-Za-z0-9]{4,12})$/);
  room = m ? m[1] : Math.random().toString(36).slice(2, 8).toUpperCase();
  if (!m) history.replaceState(null, '', '#r=' + room);
  whoKey = 'rr-who-' + room;
  who = store.get(whoKey, 0);
  fb.onValue(fb.ref(fb.db, '.info/serverTimeOffset'), s => { offset = s.val() || 0; });
  const snap = await fb.get(R_('plan'));
  if (!snap.exists()) { const { startAt, ...rest } = S; await fb.set(R_('plan'), { ...rest, startAt: 0 }); }
  fb.onValue(R_('plan'), s => {
    const v = s.val(); if (!v) return;
    const prevStart = S.startAt, prevMeet = JSON.stringify(S.meet);
    S = { ...DEF, ...v, mem: v.mem || DEF.mem, extra: v.extra || [] };
    store.set('rr-plan', S);
    renderAll(true);
    if (S.startAt && S.startAt !== prevStart) onStartAt();
    if (R && JSON.stringify(S.meet) !== prevMeet) onMeetMoved();
  });
  fb.onValue(R_('runners'), s => { runners = s.val() || {}; renderLobby(); if (R) drawFriends(); });
  fb.onChildAdded(R_('events'), s => { const e = s.val(); if (e && e.ts >= joinTs - 2000) onEvent(e); });
  $('#roomCard').classList.remove('hide');
  $('#roomId').textContent = room;
  $('#modeTag').textContent = '多人同步';
  $('#privacy').textContent = '跑步時你的位置會同步給同一房間的朋友，結束後即停止。';
}
function fromHashPlan() {
  const h = location.hash.match(/^#p=(.+)$/); if (!h) return;
  try { const j = JSON.parse(decodeURIComponent(escape(atob(h[1])))); if (Array.isArray(j.mem) && j.mem.length >= 2) S = { ...S, ...j }; } catch (e) { }
}

/* ---------- 路線計算 ---------- */
function compute() {
  const ok = S.mem.map((m, i) => ({ ...m, i })).filter(m => m.p > 0 && m.k > 0);
  if (ok.length < 2) return null;
  const slow = ok.reduce((a, b) => b.p > a.p ? b : a);
  const straight = S.start && S.meet ? hav(S.start, S.meet) : 0;
  const base = S.route && S.route.mainKm ? S.route.mainKm : straight * 1.05;
  const D = Math.max(Math.min(...ok.map(m => m.k)), base);
  const tog = Math.min(1, D / 3), T = D * slow.p, tt = tog * slow.p;
  const rows = ok.map(m => {
    const main = D - tog;
    let own = Math.min((T - tt) / m.p, Math.max(main, m.k - tog));
    let br = Math.max(0, own - main); if (br < 0.3) br = 0;
    own = main + br;
    const arr = tt + own * m.p;
    return { ...m, tot: tog + own, br, arr, slack: Math.max(0, T - arr) };
  });
  return { D, tog, T, tt, rows, slow, straight };
}
const planned = (c, r, t) => t <= c.tt ? t / c.slow.p : Math.min(r.tot, c.tog + (t - c.tt) / r.p);

/* ---------- 設定畫面 ---------- */
function renderMem() {
  if (document.activeElement && $('#mems').contains(document.activeElement)) return;
  $('#mems').innerHTML = S.mem.map((m, i) => `<div class="mem"><span class="blob c${i}" aria-hidden="true"></span>
  <input aria-label="第 ${i + 1} 位名字" data-i="${i}" data-f="n" value="${esc(m.n)}">
  <input aria-label="${esc(m.n)} 配速（分鐘每公里）" data-i="${i}" data-f="p" type="number" inputmode="decimal" step="0.1" min="3" max="12" value="${m.p}">
  <input aria-label="${esc(m.n)} 最多公里" data-i="${i}" data-f="k" type="number" inputmode="decimal" step="0.5" min="1" max="42" value="${m.k}">
  <button class="del" type="button" data-del="${i}" aria-label="移除 ${esc(m.n)}" ${S.mem.length <= 2 ? 'disabled' : ''}>×</button></div>`).join('');
  $('#add').disabled = S.mem.length >= 6;
  if (who >= S.mem.length) who = 0;
  $('#who').innerHTML = S.mem.map((m, i) => `<option value="${i}" ${i === who ? 'selected' : ''}>${esc(m.n)}</option>`).join('');
}
function renderPlan() {
  const c = compute();
  if (!c) { $('#plan').innerHTML = '<h2>路線計算</h2><p>至少需要兩位跑友的配速和距離。</p>'; return; }
  const minK = Math.min(...S.mem.map(m => m.k));
  const warn = S.route && S.route.mainKm > minK ? `<p class="mut">這條路線主線就有 ${S.route.mainKm.toFixed(1)} km，比最短的目標長，大家都會多跑一點。</p>`
    : !S.route && c.straight && c.straight * 1.05 > minK ? `<p class="mut">會合點直線就有 ${c.straight.toFixed(1)} km，已把主線拉長到 ${c.D.toFixed(1)} km。</p>` : '';
  $('#plan').innerHTML = `<h2>第 ${Math.round(c.T)} 分鐘一起會合</h2><p class="mut">＝ 最慢的 ${esc(c.slow.n)} 跑 ${c.D.toFixed(1)} km × 每公里 ${c.slow.p} 分鐘。想改時間，就改上面「跑團成員」的配速或最多 km。</p><p class="mut">前 ${c.tog.toFixed(1)} km 大家配合 ${esc(c.slow.n)} 一起跑，之後各跑各的。</p>${warn}` +
    c.rows.map(r => { const a = c.tt / c.T * 100, b = (r.tot - c.tog) * r.p / c.T * 100; return `<div class="row"><span>${esc(r.n)}</span><div class="bar"><span style="width:${a}%;background:var(--y)"></span><span style="width:${Math.min(100 - a, b)}%;background:${COL[r.i]}"></span>${r.slack > 0.3 ? `<span style="width:${r.slack / c.T * 100}%;background:repeating-linear-gradient(90deg,${COL[r.i]} 0 4px,transparent 4px 8px)"></span>` : ''}</div><span>${r.tot.toFixed(1)} km</span></div>`; }).join('') +
    `<p class="mut">${c.rows.filter(r => r.br > 0).map(r => `${esc(r.n)} 多繞 ${r.br.toFixed(1)} km`).concat(c.rows.filter(r => r.slack > 0.3).map(r => `${esc(r.n)} 會早 ${Math.round(r.slack)} 分到，可以放慢`)).join('；') || '大家配速接近，全程一起跑。'}</p>`;
}
function renderOpts() {
  const o = S.ai && Array.isArray(S.ai.opts) ? S.ai.opts : [];
  const c = compute();
  const names = S.mem.map(m => m.n);
  const fastFor = km => { const keep = S.route; S.route = { mainKm: km }; const cc = compute(); S.route = keep; return cc ? cc.rows.filter(r => r.br > 0).map(r => r.n) : []; };
  const cleanTips = t => Object.entries(t && typeof t === 'object' ? t : {}).map(([n, v]) => [String(n).trim(), String(v || '').trim()]).filter(([n, v]) => names.includes(n) && v && v !== n);
  $('#opts').innerHTML = o.map((p, k) => {
    const fastNames = p.mainKm ? fastFor(p.mainKm) : [];
    const tips = cleanTips(p.tips);
    const route = p.mainKm ? `<span class="mut">大家：${(p.via && p.via.length ? '經 ' + p.via.map(esc).join('→') + '，' : '')}步行路線 ${Number(p.mainKm).toFixed(1)} km${p.real === false ? '（約略）' : ''}</span>` : '';
    const loop = p.fastKm && p.loop && p.loop.length ? `<span class="mut">${fastNames.length ? esc(fastNames.join('、')) : '快的人'}：加繞 ${p.loop.map(esc).join('→')}，多 ${(p.fastKm - p.mainKm).toFixed(1)} km</span>` : p.mainKm ? `<span class="mut">這條主線夠長，大家全程一起跑，不用支線</span>` : '';
    return `<button class="opt" type="button" data-k="${k}" aria-pressed="${k === (S.pick || 0)}"><b style="font-weight:400;font-size:19px">${esc(p.name)}</b><span>${esc(p.story)}</span>${route}${loop}${tips.length ? `<span class="mut">${tips.map(([n, t]) => esc(n) + '：' + esc(t)).join('　')}</span>` : ''}</button>`;
  }).join('');
}
function applyPick() {
  const o = S.ai && S.ai.opts ? S.ai.opts[S.pick || 0] : null;
  S.route = o && o.main && o.main.length > 1 ? { main: o.main, fast: o.fast || null, mainKm: o.mainKm, fastKm: o.fastKm || 0, via: o.via || [], loop: o.loop || [] } : null;
}
function resetRoute() { S.route = null; S.ai = null; S.pick = 0; }
function renderWishes() {
  const w = [...(S.extra || []).map((t, i) => ({ t, k: 'e' + i })), ...(S.want || []).map((x, i) => ({ t: '經過 ' + x.name, k: 'w' + i }))];
  $('#wishes').innerHTML = w.length ? '<span class="mut">AI 記住的需求：</span>' + w.map(x => `<span class="wish">${esc(x.t)}<button type="button" data-wish="${x.k}" aria-label="刪除需求：${esc(x.t)}">×</button></span>`).join('') + '<button type="button" class="clear" data-wish="all">全部清空</button>' : '';
}
$('#wishes').addEventListener('click', e => {
  const k = e.target.dataset.wish; if (!k) return;
  if (k === 'all') { S.extra = []; S.want = []; }
  else if (k[0] === 'e') S.extra = (S.extra || []).filter((_, i) => i !== +k.slice(1));
  else S.want = (S.want || []).filter((_, i) => i !== +k.slice(1));
  savePlan(); renderWishes(); chat('好，已經把需求更新了。再按一次「請 AI 建議路線」就會照新的需求排。');
});
function renderAll(remote) {
  renderMem(); renderPlan(); renderOpts(); renderWishes(); drawMarkers();
  if (document.activeElement !== $('#meetName')) $('#meetName').value = S.meetName || '';
}

$('#mems').addEventListener('input', e => { const t = e.target, i = +t.dataset.i, f = t.dataset.f; if (!f) return; S.mem[i][f] = f === 'n' ? t.value : (parseFloat(t.value) || 0); savePlan(); renderPlan(); if (f === 'n') $('#who').options[i].textContent = t.value; });
$('#mems').addEventListener('focusout', () => setTimeout(renderMem, 0));
$('#mems').addEventListener('click', e => { const d = e.target.dataset.del; if (d === undefined || S.mem.length <= 2) return; S.mem.splice(+d, 1); savePlan(); renderMem(); renderPlan(); });
$('#add').addEventListener('click', () => { if (S.mem.length >= 6) return; S.mem.push({ n: '跑友' + (S.mem.length + 1), p: 6.5, k: 4 }); savePlan(); renderMem(); renderPlan(); });
$('#who').addEventListener('change', e => { who = +e.target.value; store.set(whoKey, who); });
$('#meetName').addEventListener('input', e => { S.meetName = e.target.value; savePlan(); });
$('#opts').addEventListener('click', e => { const b = e.target.closest('.opt'); if (!b) return; S.pick = +b.dataset.k; applyPick(); savePlan(); renderAll(); fitRoute(); });

/* ---------- 地圖 ---------- */
const L = window.L;
let map, startM, meetM, line, fastL, viaM = [];
const tiles = m => L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
const starIcon = () => L.divIcon({ className: '', html: '<span class="star">★</span>', iconSize: [30, 30], iconAnchor: [15, 18] });
const dotIcon = (c, label) => L.divIcon({ className: '', html: `<span class="blob" style="background:${c};border-radius:50%" title="${esc(label || '')}"></span>`, iconSize: [34, 32], iconAnchor: [17, 16] });
function initMap() {
  if (!L) { $('#maptip').textContent = '地圖載入失敗，請檢查網路後重新整理。'; return; }
  map = L.map('map').setView(S.start || S.meet || [22.627, 120.266], 15);
  tiles(map);
  map.on('click', async e => {
    S.meet = [e.latlng.lat, e.latlng.lng]; resetRoute(); const autoName = !S.meetName || S.meetAuto;
    savePlan(); renderAll();
    if (autoName) { const n = await placeName(S.meet); if (n) { S.meetName = n; S.meetAuto = true; savePlan(); renderAll(); } }
  });
  drawMarkers();
}
function drawMarkers() {
  const fastWho = (compute() || { rows: [] }).rows.filter(r => r.br > 0).map(r => r.n).join('、') || '快的人';
  $('#geoInfo').textContent = S.route ? `黑線：大家一起跑 ${S.route.mainKm.toFixed(1)} km` + (S.route.fast ? `；粉紅線：${fastWho}的支線，共 ${S.route.fastKm.toFixed(1)} km` : '；這條路線大家全程一起跑，沒有支線') : S.start && S.meet ? `起點到會合點直線 ${hav(S.start, S.meet).toFixed(2)} km，按「請 AI 建議路線」會照真實道路畫路線。` : S.start ? '已設定起點，點地圖選會合點。' : '';
  if (!map) return;
  [startM, meetM, line, fastL, ...viaM].forEach(x => x && map.removeLayer(x));
  startM = meetM = line = fastL = null; viaM = [];
  if (S.route && S.route.fast) fastL = L.layerGroup([L.polyline(S.route.fast, { color: '#fff', weight: 11, opacity: 0.95 }), L.polyline(S.route.fast, { color: '#FF3D7F', weight: 6 })]).addTo(map);
  if (S.route) line = L.layerGroup([L.polyline(S.route.main, { color: '#fff', weight: 10, opacity: 0.9 }), L.polyline(S.route.main, { color: '#1F1F1F', weight: 5 })]).addTo(map);
  if (S.route && S.ai && S.ai.opts) {
    const o = S.ai.opts[S.pick || 0] || {}, ps = withWants(placeCache.list || []);
    [...(o.via || []).map(n => [n, '#1F1F1F']), ...(o.loop || []).map(n => [n, '#FF3D7F'])].forEach(([n, col]) => {
      const p = ps.find(x => x.name === n); if (!p) return;
      viaM.push(L.circleMarker(p.ll, { radius: 7, color: '#fff', weight: 3, fillColor: col, fillOpacity: 1 }).addTo(map).bindTooltip(n, { permanent: true, direction: 'top', offset: [0, -6], className: 'tip' }));
    });
  }
  else if (S.start && S.meet) line = L.polyline([S.start, S.meet], { color: '#1F1F1F', dashArray: '6 8', weight: 2 }).addTo(map);
  if (S.start) startM = L.marker(S.start, { icon: dotIcon('#1F1F1F') }).addTo(map).bindTooltip('起點');
  if (S.meet) meetM = L.marker(S.meet, { icon: starIcon() }).addTo(map).bindTooltip(S.meetName || '會合點');
}
function fitRoute() {
  if (!map) return;
  const pts = S.route ? S.route.main.concat(S.route.fast || []) : [S.start, S.meet].filter(Boolean);
  if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(0.15));
}
$('#here').addEventListener('click', () => {
  if (!navigator.geolocation) { $('#geoInfo').textContent = '這個瀏覽器不支援定位。'; return; }
  $('#geoInfo').textContent = '取得位置中…';
  navigator.geolocation.getCurrentPosition(async p => {
    S.start = [p.coords.latitude, p.coords.longitude]; resetRoute(); savePlan(); if (map) map.setView(S.start, 16); renderAll();
    const n = await placeName(S.start); if (n) { S.startName = n; savePlan(); }
  }, err => { $('#geoInfo').textContent = err.code === 1 ? '沒有定位權限：請到瀏覽器設定允許此網站使用位置。' : '暫時抓不到位置，到空曠處再試一次。'; }, { enableHighAccuracy: true, timeout: 15000 });
});
$('#clearMeet').addEventListener('click', () => { S.meet = null; if (S.meetAuto) { S.meetName = ''; S.meetAuto = false; } resetRoute(); savePlan(); renderAll(); });
$('#meetName').addEventListener('input', () => { S.meetAuto = false; });

/* ---------- 真實地點與步行路線（OpenStreetMap） ---------- */
async function fetchT(u, o = {}, ms = 15000) { const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), ms); try { return await fetch(u, { ...o, signal: ctl.signal }); } finally { clearTimeout(to); } }
async function placeName(ll) {
  try {
    const r = await fetchT(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=zh-TW&lat=${ll[0].toFixed(5)}&lon=${ll[1].toFixed(5)}`, {}, 8000);
    const j = await r.json(), a = j.address || {};
    return String(j.name || a.road || a.neighbourhood || a.suburb || '').slice(0, 30);
  } catch (e) { return ''; }
}
const KINDS = [
  ['natural', 'beach', '海灘'], ['natural', 'bay', '海灣'], ['natural', 'cape', '岬角'], ['man_made', 'pier', '碼頭/堤岸'], ['man_made', 'breakwater', '防波堤'], ['man_made', 'lighthouse', '燈塔'],
  ['leisure', 'marina', '港口'], ['tourism', 'viewpoint', '觀景點'], ['tourism', 'attraction', '景點'], ['leisure', 'park', '公園'], ['leisure', 'garden', '花園'],
  ['leisure', 'nature_reserve', '自然保留區'], ['leisure', 'track', '跑道'], ['leisure', 'stadium', '運動場'], ['natural', 'peak', '山'], ['natural', 'water', '湖/水域'],
  ['waterway', 'river', '河'], ['waterway', 'canal', '運河'], ['amenity', 'university', '大學'], ['railway', 'station', '車站'], ['shop', 'convenience', '便利商店']
];
const OVERPASS = ['https://overpass-api.de/api/interpreter'];
let placeCache = { key: '', list: [] };
function addPlace(seen, from, name, typeName, lat, lon) {
  if (!name || lat == null || lon == null) return;
  const km = hav(from, [+lat, +lon]);
  if (seen[name] && seen[name].km <= km) return;
  seen[name] = { name: String(name).slice(0, 30), type: typeName, ll: [+(+lat).toFixed(5), +(+lon).toFixed(5)], km };
}
async function fromOverpass(c, rad, seen, from) {
  const by = {}; KINDS.forEach(([k, v]) => (by[k] = by[k] || []).push(v));
  const at = `(around:${rad},${c[0].toFixed(5)},${c[1].toFixed(5)})`;
  const q = `[out:json][timeout:12];(${Object.entries(by).map(([k, vs]) => `nw${at}["${k}"~"^(${vs.join('|')})$"]["name"];`).join('')}rel${at}["leisure"~"^(park|nature_reserve)$"]["name"];rel${at}["natural"~"^(beach|bay)$"]["name"];);out center tags 300;`;
  for (const u of OVERPASS.slice(0, 1)) {
    try {
      const r = await fetchT(u, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, 8000);
      if (!r.ok) { console.warn('地點服務', u, r.status); continue; }
      const raw = await r.text(); let j;
      try { j = JSON.parse(raw); } catch (e) { console.warn('地點服務回傳不是資料', u, raw.slice(0, 160)); continue; }
      if (!j.elements || (!j.elements.length && j.remark)) { console.warn('地點服務', u, j.remark); continue; }
      for (const e of j.elements) {
        const t = e.tags || {}, kind = KINDS.find(([k, v]) => t[k] === v); if (!kind) continue;
        addPlace(seen, from, t['name:zh-Hant'] || t['name:zh-TW'] || t.name, kind[2], e.lat ?? (e.center && e.center.lat), e.lon ?? (e.center && e.center.lon));
      }
      return true;
    } catch (e) { console.warn('地點服務', u, e.name || e); }
  }
  return false;
}
/* 備援：Overpass 全部忙線時，改用 Nominatim 搜尋幾種常用地點 */
async function fromNominatim(c, rad, seen, from) {
  const dLat = rad / 111320, dLon = rad / (111320 * Math.cos(c[0] * Math.PI / 180));
  const vb = [c[1] - dLon, c[0] + dLat, c[1] + dLon, c[0] - dLat].map(x => x.toFixed(5)).join(',');
  const asks = [['convenience store', '便利商店'], ['beach', '海灘'], ['pier', '碼頭/堤岸'], ['公園', '公園'], ['viewpoint', '觀景點'], ['河濱', '河'], ['attraction', '景點'], ['port', '港口']];
  let ok = false;
  for (const [q, ty] of asks) {
    try {
      const r = await fetchT(`https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=zh-TW&countrycodes=tw&bounded=1&limit=8&viewbox=${vb}&q=${encodeURIComponent(q)}`, {}, 8000);
      if (r.ok) { ok = true; (await r.json()).forEach(x => addPlace(seen, from, x.name || (x.display_name || '').split(',')[0], ty, x.lat, x.lon)); }
      else console.warn('Nominatim', q, r.status);
    } catch (e) { console.warn('Nominatim', q, e.name || e); }
    await new Promise(res => setTimeout(res, 1100));   // Nominatim 規定每秒最多一次
  }
  return ok;
}
async function nearby() {
  const c = S.start && S.meet ? [(S.start[0] + S.meet[0]) / 2, (S.start[1] + S.meet[1]) / 2] : (S.start || S.meet);
  if (!c) return [];
  const maxK = Math.max(3, ...S.mem.map(m => m.k || 0));
  const rad = Math.round(Math.min(3000, Math.max(1200, maxK * 400 + (S.start && S.meet ? hav(S.start, S.meet) * 500 : 0))));
  const key = c.map(x => x.toFixed(3)).join(',') + '/' + rad;
  if (placeCache.key === key && placeCache.list.length) return withWants(placeCache.list);
  const saved = store.get('rr-places', null);
  if (saved && saved.key === key && Date.now() - saved.at < 864e5 && saved.list.length) { placeCache = saved; return withWants(saved.list); }
  const from = S.start || c, seen = {};
  await fromNominatim(c, rad, seen, from);                       // 主要來源：Nominatim（比較穩）
  if (Object.keys(seen).length < 4) await fromOverpass(c, rad, seen, from);   // 找到太少才試 Overpass
  const all = Object.values(seen);
  const shops = all.filter(p => p.type === '便利商店').sort((a, b) => a.km - b.km).slice(0, 5);
  const list = all.filter(p => p.type !== '便利商店').sort((a, b) => a.km - b.km).slice(0, 28).concat(shops);
  list.forEach((p, i) => { p.id = 'p' + (i + 1); });
  placeCache = { key, list, at: Date.now() };
  if (list.length) store.set('rr-places', placeCache);
  return withWants(list);
}
const reachKm = () => Math.max(1.5, ...S.mem.map(m => m.k || 0)) * 0.6;   // 指名地點離起點最多多遠才排得進來
const CHAIN = /7-?eleven|7-11|小七|全家|familymart|萊爾富|hi-?life|ok ?mart|便利商店|超商/i;
/* 使用者指名的地點（例如「想經過駁二」）一定放進清單最前面 */
function withWants(list) {
  const from = S.start || S.meet, w = (S.want || []).filter(x => x && x.ll && (!from || hav(from, x.ll) <= reachKm()));
  return w.map((x, i) => ({ id: 'w' + (i + 1), name: x.name, type: '指定地點', ll: x.ll, km: from ? hav(from, x.ll) : 0 }))
    .concat(list.filter(p => !w.some(x => x.name === p.name)));
}
async function findPlace(name) {
  const c = S.start || S.meet; if (!c || !name) return null;
  const dLat = Math.max(0.02, reachKm() / 111), dLon = dLat / Math.cos(c[0] * Math.PI / 180);
  const vb = [c[1] - dLon, c[0] + dLat, c[1] + dLon, c[0] - dLat].map(x => x.toFixed(4)).join(',');
  for (const bounded of [1, 0]) {
    try {
      const r = await fetchT(`https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=zh-TW&countrycodes=tw&limit=10&bounded=${bounded}&viewbox=${vb}&q=${encodeURIComponent(name)}`, {}, 9000);
      const j = r.ok ? await r.json() : [];
      const best = j.map(x => ({ name: String(x.name || name).slice(0, 30), ll: [+(+x.lat).toFixed(5), +(+x.lon).toFixed(5)] })).sort((a, b) => hav(c, a.ll) - hav(c, b.ll))[0];
      if (best) return best;
    } catch (e) { console.warn('找地點', name, e); }
  }
  return null;
}
/* 沒有地點可用時，自己算一個「往外繞」的轉折點，讓快的人的支線有真的形狀 */
function detourPoint(extraKm, side) {
  const s = S.start, m = S.meet, k = 111.32, kx = 111.32 * Math.cos(s[0] * Math.PI / 180);
  const dx = (m[1] - s[1]) * kx, dy = (m[0] - s[0]) * k, d = Math.hypot(dx, dy) || 0.001;
  const half = Math.max(d / 2 + 0.05, (d + Math.max(0.4, extraKm)) / 2 / 1.25), h = Math.sqrt(Math.max(0.01, half * half - (d / 2) ** 2)) * side;
  return [s[0] + (dy / 2 + dx / d * h) / k, s[1] + (dx / 2 - dy / d * h) / kx];
}
const thin = (a, n) => a.length <= n ? a : a.filter((_, i) => i % Math.ceil(a.length / n) === 0 || i === a.length - 1);
async function walkRoute(pts) {
  const s = pts.map(p => p[1].toFixed(5) + ',' + p[0].toFixed(5)).join(';');
  try {
    const r = await fetchT(`https://routing.openstreetmap.de/routed-foot/route/v1/driving/${s}?overview=full&geometries=geojson`, {}, 15000);
    const j = await r.json();
    if (j.code === 'Ok' && j.routes && j.routes[0]) {
      const g = j.routes[0].geometry.coordinates.map(([x, y]) => [+y.toFixed(5), +x.toFixed(5)]);
      return { line: thin(g, 220), km: j.routes[0].distance / 1000, real: true };
    }
  } catch (e) { }
  let km = 0; for (let i = 1; i < pts.length; i++) km += hav(pts[i - 1], pts[i]) * 1.25;
  return { line: pts.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]), km, real: false };
}

/* ---------- 邀請 ---------- */
$('#invite').addEventListener('click', async () => {
  const url = location.href.split('#')[0] + '#r=' + room;
  try { await navigator.clipboard.writeText('一起跑跑去！點連結進房間、選你自己：' + url); $('#inviteMsg').textContent = '已複製，貼到群組吧。'; }
  catch (e) { $('#inviteMsg').textContent = url; }
});

/* ---------- AI ---------- */
let aiErr = '';
async function ai(task, data) {
  aiErr = '';
  if (!AI_URL) return null;
  try {
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), task === 'plan' ? 45000 : task === 'chat' ? 25000 : 15000);
    const r = await fetch(AI_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task, data }), signal: ctl.signal });
    clearTimeout(to);
    if (!r.ok) {
      const body = await r.text().catch(() => ''); let st = r.status; try { st = JSON.parse(body).status || st; } catch (e) { }
      aiErr = st === 429 ? 'Gemini 免費額度暫時用完（每分鐘次數太多），等一分鐘再試' : st === 404 ? '模型名稱不對（GEMINI_MODEL）' : st === 401 || st === 403 ? 'Gemini 金鑰沒被接受' : st === 503 ? 'Gemini 現在太忙' : 'AI 服務錯誤 ' + st;
      console.warn('AI 錯誤', task, r.status, body); return null;
    }
    let j = await r.json();
    if (Array.isArray(j)) j = j.length === 1 && j[0] && typeof j[0] === 'object' && !j[0].name ? j[0] : task === 'plan' ? { options: j } : j[0] || {};   // Gemini 有時會多包一層 [ ]
    if (task === 'plan' && j && Array.isArray(j.options)) j.options.forEach(o => { if (Array.isArray(o.tips)) o.tips = Object.fromEntries(o.tips.filter(x => x && x.who).map(x => [x.who, x.tip || ''])); });
    if (task === 'plan' && !(j && Array.isArray(j.options) && j.options.length)) { aiErr = 'AI 回傳的格式不對' + (j && j.finish ? '：' + j.finish : ''); console.warn('AI 格式', j); return null; }
    return j;
  } catch (e) { aiErr = e.name === 'AbortError' ? 'AI 想太久逾時' : '連不到 AI'; console.warn('AI 沒回應', task, e.name || e); return null; }
}
const teamInfo = c => c.rows.map(r => ({ name: r.n, pace: r.p, km: +r.tot.toFixed(1), branchKm: +r.br.toFixed(1), earlyMin: Math.round(r.slack) }));
const chatLog = [];
function chat(t, me) { if (t !== '…') { chatLog.push((me ? '使用者：' : '調度員：') + t); if (chatLog.length > 10) chatLog.shift(); } const d = document.createElement('p'); d.className = 'msg' + (me ? ' me' : ''); d.textContent = t; $('#chat').append(d); $('#chat').scrollTop = 1e6; return d; }
chat(AI_URL ? '嗨！跟我說說今天想怎麼跑，我會把需求加進路線建議。' : '嗨！目前用內建規則調度。設定好 AI 網址後，我就能用 AI 回答。');
if (AI_URL) $('#aiTag').textContent = 'AI 已連線';

$('#sendf').addEventListener('submit', async e => {
  e.preventDefault(); const t = $('#say').value.trim(); if (!t) return;
  $('#say').value = ''; chat(t, true);
  if (!/^((好的?|好啊|好喔|ok|okay|可以|嗯+|對|是|請|你|幫我|開始|排路線|排|吧|謝謝|thanks?)[!！。.,，～~ 吧啊喔呀囉]*)+$/i.test(t.replace(/\s/g, ''))) {
    if (DIRECT.test(t)) { const had = (S.extra || []).length + (S.want || []).length; S.extra = [t]; S.want = []; if (had) setTimeout(() => chat('好，之前「要經過哪裡」的需求先清掉，大家直接往會合點跑。'), 0); }
    else S.extra = [...(S.extra || []), t].slice(-6);
  }
  savePlan(); renderWishes();
  const box = chat('…'); const c = compute();
  const places = S.start || S.meet ? await nearby() : [];
  const r = c ? await ai('chat', { message: t, history: chatLog.slice(0, -1).slice(-8), wishes: S.extra, start: S.startName || (S.start ? '起點' : '還沒設定'), meet: S.meetName || (S.meet ? '會合點' : '還沒設定'), team: teamInfo(c), meetMin: Math.round(c.T), places: places.map(p => ({ name: p.name, type: p.type, kmFromStart: +p.km.toFixed(2) })), placesUnavailable: !places.length }) : null;
  box.textContent = r && r.text ? r.text : AI_URL && aiErr ? `收到，已加進需求。（AI 這次沒回應：${aiErr}）` : '收到，已加進需求。';
  chatLog.push('調度員：' + box.textContent);
  const want = r && typeof r.place === 'string' ? r.place.trim().slice(0, 30) : '';
  const lc = x => x.toLowerCase().replace(/[\s-]/g, '');
  const inList = want && places.find(p => lc(p.name).includes(lc(want)) || lc(want).includes(lc(p.name)));
  if (want && CHAIN.test(want)) { /* 連鎖店或類別：附近清單裡本來就有，AI 會挑最近的那間，不另外搜尋 */ }
  else if (want && !inList && !(S.want || []).some(x => x.name.includes(want) || want.includes(x.name))) {
    const f = await findPlace(want), from = S.start || S.meet;
    const km = f && from ? hav(from, f.ll) : 0;
    if (!f) chat(`地圖上找不到「${want}」，可以換個說法（例如完整名稱）再說一次。`);
    else if (km > reachKm()) chat(`找到「${f.name}」，但離起點 ${km.toFixed(1)} km，超過今天大家能跑的距離，先不排進去。可以把起點或會合點改到它附近。`);
    else { S.want = [...(S.want || []), f].slice(-3); savePlan(); chat(`在地圖上找到「${f.name}」，離起點 ${km.toFixed(1)} km，會排進路線。`); }
  }
  if (S.start && S.meet) makePlan();
  else chat('先在地圖上設定起點和會合點，我就能照你的需求畫出真的路線。');
});
const DIRECT = /直達|直接(去|到|跑)?|不(要|用)?繞|最短|最快到|別繞/;
/* AI 失敗時的備用路線：照使用者說過的需求挑附近地點 */
const WISH = [
  [/便利|超商|7-?11|小七|全家|萊爾富|買水|買飲料|飲料/i, ['便利商店']],
  [/海|浪|沙灘|夕陽|堤|碼頭|港/, ['海灘', '海灣', '碼頭/堤岸', '防波堤', '燈塔', '港口', '岬角', '觀景點']],
  [/河|溪|水邊/, ['河', '運河', '湖/水域']],
  [/公園|樹|綠|安靜|草/, ['公園', '花園', '自然保留區']],
  [/景|拍照|風景|看/, ['觀景點', '景點']],
  [/操場|跑道/, ['跑道', '運動場']]
];
function ruleOptions(places) {
  const said = (S.extra || []).join(' '), picks = [];
  if (DIRECT.test(said)) return [
    { name: '直達・左繞', story: '大家沿最短的步行路線直接到會合點；快的人從左側多繞一段。', via: [], loop: [], side: 1 },
    { name: '直達・右繞', story: '大家沿最短的步行路線直接到會合點；快的人從右側多繞一段。', via: [], loop: [], side: -1 }];
  const detour = x => hav(S.start, x.ll) + hav(x.ll, S.meet);   // 越小代表越順路
  for (const [re, types] of WISH) if (re.test(said)) { const p = places.filter(x => types.includes(x.type) && x.km <= reachKm()).sort((a, b) => detour(a) - detour(b))[0]; if (p && !picks.includes(p)) picks.push(p); }
  places.filter(p => p.type === '指定地點').forEach(p => { if (!picks.includes(p)) picks.unshift(p); });
  if (picks.length) {
    const near = picks.filter(p => p.km <= 0.8 || p.type === '指定地點'), far = picks.filter(p => !near.includes(p));
    const names = picks.map(p => p.name).join('、');
    return [
      { name: '一起經過', story: `大家一起經過${names}，再到會合點；快的人從左側多繞一段。`, via: picks.slice(0, 3).map(p => p.id), loop: [], side: 1 },
      far.length ? { name: '快的人去繞', story: `大家${near.length ? '先經過' + near.map(p => p.name).join('、') + '，' : ''}直接到會合點；快的人加繞${(far.length ? far : picks).map(p => p.name).join('、')}。`, via: near.slice(0, 2).map(p => p.id), loop: far.slice(0, 2).map(p => p.id) }
        : { name: '經過再右繞', story: `大家一起經過${names}，再到會合點；快的人從右側多繞一段。`, via: picks.slice(0, 3).map(p => p.id), loop: [], side: -1 }
    ];
  }
  const scenic = places.find(p => p.type !== '便利商店' && p.km > 0.3 && p.km <= reachKm());
  return [{ name: '左側外繞', story: '大家沿步行道路直接到會合點，快的人從左側往外繞一圈再進來。', via: [], loop: [], side: 1 },
    scenic ? { name: '繞去' + scenic.name.slice(0, 6), story: `大家直接到會合點，快的人加繞「${scenic.name}」再回來。`, via: [], loop: [scenic.id] }
      : { name: '右側外繞', story: '大家沿步行道路直接到會合點，快的人從右側往外繞一圈再進來。', via: [], loop: [], side: -1 }];
}
let planning = false;
async function makePlan() {
  let c = compute(); if (!c || planning) return;
  if (!S.start || !S.meet) { chat('先在地圖上設定起點（用我的位置）和會合點（點地圖），我才知道附近有什麼。'); return; }
  planning = true; const btn = $('#aiPlan'); btn.disabled = true;
  S.route = null; c = compute(); const c0 = c;   // 用起點到會合點本身來估，不受上一次路線影響
  try {
    btn.textContent = '找附近地點中…';
    const places = await nearby();
    btn.textContent = '想路線中…';
    const maxBr = Math.max(0, ...c0.rows.map(r => r.br));
    const planData = {
      start: S.startName || '起點', meet: S.meetName || '會合點', meetKmFromStart: +c.straight.toFixed(2), wishes: S.extra || [],
      team: teamInfo(c), sharedKm: +c.D.toFixed(1), meetMin: Math.round(c.T),
      places: places.map(p => ({ id: p.id, name: p.name, type: p.type, kmFromStart: +p.km.toFixed(2) })),
      mustInclude: places.filter(p => p.type === '指定地點').map(p => p.id)
    };
    let r = places.length ? await ai('plan', planData) : null;
    if (!r && aiErr.startsWith('AI 回傳的格式不對')) { btn.textContent = 'AI 重想一次…'; r = await ai('plan', planData); }
    let opts = r && Array.isArray(r.options) && r.options.length ? r.options.slice(0, 2) : null;
    if (!opts) opts = ruleOptions(places);
    btn.textContent = '照真實道路畫路線…';
    const byId = Object.fromEntries(places.map(p => [p.id, p]));
    const built = [], used = new Set();
    for (let n = 0; n < opts.length; n++) {
      const o = opts[n];
      const near = p => p && p.km <= reachKm();
      const via = (Array.isArray(o.via) ? o.via : []).map(id => byId[id]).filter(near).slice(0, 3);
      const loop = (Array.isArray(o.loop) ? o.loop : []).map(id => byId[id]).filter(near).slice(0, 2);
      let side = o.side || 0, sig = via.map(p => p.id).join() + '|' + loop.map(p => p.id).join() + '|' + side;
      if (used.has(sig)) { via.length = 0; loop.length = 0; side = side || (n % 2 ? -1 : 1); o.story = '換個方向：大家沿步行道路直接到會合點，快的人往另一側外繞一圈。'; }   // 跟前一條一樣時改成外繞，確保兩條不同
      used.add(sig);
      const main = await walkRoute([S.start, ...via.map(p => p.ll), S.meet]);
      S.route = { mainKm: main.km }; const brHere = Math.max(0, ...compute().rows.map(r => r.br)); S.route = null;   // 這條路線快的人還要多跑多少
      if (brHere <= 0) { loop.length = 0; side = 0; }
      let fastPts = loop.length ? [S.start, ...via.map(p => p.ll), ...loop.map(p => p.ll), S.meet] : null;
      if (!fastPts && brHere > 0) fastPts = [S.start, ...via.map(p => p.ll), detourPoint(brHere, side || (n % 2 ? -1 : 1)), S.meet];
      let fast = fastPts ? await walkRoute(fastPts) : null;
      if (fast && fast.km - main.km < 0.2) fast = null;   // 主線已經夠長，不用支線
      const loopNames = !fast ? [] : loop.length ? loop.map(p => p.name) : fast ? [(side || (n % 2 ? -1 : 1)) > 0 ? '左側外繞一圈' : '右側外繞一圈'] : [];
      built.push({
        name: String(o.name || '路線').slice(0, 20), story: String(o.story || '').slice(0, 120), tips: o.tips && typeof o.tips === 'object' ? o.tips : {},
        via: via.map(p => p.name), loop: loopNames, main: main.line, mainKm: +main.km.toFixed(2),
        fast: fast ? fast.line : null, fastKm: fast ? +fast.km.toFixed(2) : 0, real: main.real
      });
    }
    S.ai = { opts: built, by: r ? 'ai' : 'rule' }; S.pick = 0; applyPick(); savePlan(); renderAll(); fitRoute();
    if (r && r.note) chat(String(r.note).slice(0, 160));
    if (!r && places.length) chat(AI_URL ? `AI 這次沒排成功（${aiErr || '原因不明'}），先照你的需求和附近地點排兩條。` : '目前用內建規則，先照你的需求和附近地點排兩條。');
    if (!places.length) chat('附近地點暫時抓不到，先給你兩條照真實道路往不同方向繞的路線。');
    if (built.length && built[0].real === false) chat('步行路線服務暫時連不上，路線先用直線估算。');
  } finally {
    planning = false; btn.disabled = false; btn.textContent = '請 AI 建議路線怎麼走'; renderAll();
  }
}
$('#aiPlan').addEventListener('click', makePlan);

/* ---------- 準備與出發 ---------- */
let R = null, watchId = null, wake = null, runMap, runLine, runMe, runMeet, friendM = {};
async function lockScreen() { try { if ('wakeLock' in navigator) wake = await navigator.wakeLock.request('screen'); } catch (e) { } }
document.addEventListener('visibilitychange', () => { if (R && !R.done && document.visibilityState === 'visible') lockScreen(); });
function show(id) { ['setup', 'lobby', 'run', 'done'].forEach(x => $('#' + x).classList.toggle('hide', x !== id)); window.scrollTo(0, 0); }

$('#start').addEventListener('click', () => {
  const c = compute();
  if (!c) { $('#startMsg').textContent = '至少需要兩位跑友。'; return; }
  const demo = $('#demo').checked;
  if (!S.meet && !demo) { $('#maptip').textContent = '請先在地圖上點一個會合點。'; $('#map').scrollIntoView({ behavior: 'smooth' }); return; }
  if (!S.meet) { S.meet = S.start ? [S.start[0] + 0.012, S.start[1] - 0.006] : [22.6255, 120.2655]; }
  if (!S.start && demo) S.start = [S.meet[0] - 0.012, S.meet[1] + 0.006];
  if (!demo && !navigator.geolocation) { $('#startMsg').textContent = '這個瀏覽器不支援定位，無法開始。'; return; }
  const me = c.rows.find(r => r.i === who) || c.rows[0];
  R = { c, me, demo, startAt: 0, paused: 0, pauseAt: null, pts: [], dist: 0, last: null, lastMsg: '', done: false, lastAI: 0, lastUp: 0, lastRule: 0, aiMsg: null, gapNoted: false };
  lockScreen(); say('準備好了');
  if (!demo) watchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  if (fb && !demo) {
    fb.set(R_('runners/' + me.i), { n: me.n, status: 'ready', dist: 0, ts: now() }).catch(() => { });
    show('lobby'); renderLobby();
    if (S.startAt && now() < S.startAt + c.T * 60000) onStartAt();   // 晚到的人直接加入
  } else beginRun(now());
});
function renderLobby() {
  if ($('#lobby').classList.contains('hide')) return;
  $('#lob').innerHTML = S.mem.map((m, i) => { const r = runners[i]; const ok = r && (r.status === 'ready' || r.status === 'running'); return `<div><span class="blob c${i}"></span><b>${esc(m.n)}</b><span>${ok ? '準備好了 ✓' : '還沒準備'}</span></div>`; }).join('');
}
$('#go').addEventListener('click', () => { if (!fb) return; fb.update(R_('plan'), { startAt: now() + 5000 }).catch(() => { }); });
$('#leave').addEventListener('click', () => { stopWatch(); R = null; show('setup'); });
let countTimer = null;
function onStartAt() {
  if (!R || R.startAt) return;
  const at = S.startAt; if (!at || now() > at + R.c.T * 60000) return;
  clearInterval(countTimer);
  $('#count').classList.remove('hide'); $('#go').disabled = true;
  const step = () => { const s = Math.ceil((at - now()) / 1000); if (s > 0) { $('#count').textContent = s; } else { clearInterval(countTimer); $('#count').classList.add('hide'); $('#go').disabled = false; beginRun(at); } };
  step(); countTimer = setInterval(step, 250);
}

/* ---------- 跑步 ---------- */
function clock() { return R.demo ? R.startAt + (Date.now() - R.realStart) * SPEED : now(); }
const elapsed = () => R && R.startAt ? Math.max(0, ((R.pauseAt || clock()) - R.startAt - R.paused) / 60000) : 0;

function beginRun(at) {
  if (!R) return;
  R.startAt = at; R.realStart = Date.now();
  const me = R.me;
  $('#meBlob').className = 'blob c' + me.i; $('#meName').textContent = me.n; $('#target').textContent = me.tot.toFixed(1);
  $('#gpsChip').textContent = R.demo ? '試跑模式' : '定位中…';
  show('run');
  if (!runMap && L) { runMap = L.map('runmap', { zoomControl: false }); tiles(runMap); }
  if (runMap) {
    runMap.eachLayer(l => { if (!(l instanceof L.TileLayer)) runMap.removeLayer(l); });
    if (S.route) {
      L.polyline(S.route.main, { color: '#1F1F1F', weight: 4, opacity: 0.45 }).addTo(runMap);
      if (S.route.fast && me.br > 0) { L.polyline(S.route.fast, { color: '#fff', weight: 10, opacity: 0.9 }).addTo(runMap); L.polyline(S.route.fast, { color: '#FF3D7F', weight: 5 }).addTo(runMap); }
    }
    runMeet = L.marker(S.meet, { icon: starIcon() }).addTo(runMap);
    runLine = L.polyline([], { color: COL[me.i], weight: 6 }).addTo(runMap); runMe = null; friendM = {};
    const rp = S.route ? S.route.main.concat(me.br > 0 && S.route.fast ? S.route.fast : []) : [S.meet];
    if (rp.length > 1) runMap.fitBounds(L.latLngBounds(rp).pad(0.15)); else runMap.setView(S.meet, 15);
    setTimeout(() => runMap.invalidateSize(), 200);
  }
  if (R.demo) buildDemoPath();
  if (fb && !R.demo) upload('running');
  drawFriends();
  R.h = setInterval(loop, 1000); loop();
  setCoach(`出發！今天你的目標是 ${me.tot.toFixed(1)} 公里，第 ${Math.round(R.c.T)} 分鐘在${S.meetName || '會合點'}見。`, '調度員', true);
}
function loop() {
  if (!R || R.done) return;
  if (R.demo && !R.pauseAt) demoStep();
  draw();
  const t = elapsed();
  if (!R.pauseAt && t - R.lastRule >= 0.25 * (R.demo ? SPEED : 1)) { R.lastRule = t; ruleCoach(); }
  if (AI_URL && !R.pauseAt && Date.now() - R.lastAI > 90000) { R.lastAI = Date.now(); aiCoach(); }
  if (fb && !R.demo && Date.now() - R.lastUp > 5000) upload('running');
  if (!R.demo && R.c.T - t < -10) finish(false);
}
function upload(status) {
  if (!fb || R.demo) return; R.lastUp = Date.now();
  const p = R.last ? R.last.pt : null;
  fb.set(R_('runners/' + R.me.i), { n: R.me.n, status, dist: +R.dist.toFixed(3), lat: p ? +p[0].toFixed(6) : null, lng: p ? +p[1].toFixed(6) : null, ts: now() }).catch(() => { });
}
function onPos(p) {
  if (!R || R.done) return;
  const { latitude: la, longitude: lo, accuracy: acc } = p.coords;
  $('#gpsChip').textContent = acc <= 25 ? 'GPS 良好' : acc <= 50 ? 'GPS 普通' : 'GPS 偏弱';
  addPoint([la, lo], acc, p.timestamp);
}
function addPoint(pt, acc, ts) {
  if (!R.startAt || R.pauseAt || acc > 50) { if (!R.startAt) R.last = { pt, ts }; return; }
  if (R.last && R.pts.length) {
    const d = hav(R.last.pt, pt), dt = (ts - R.last.ts) / 1000;
    if (d < 0.004) return;
    if (dt > 0 && d * 1000 / dt > 9) return;
    if (dt > 20 && !R.demo && !R.gapNoted) { R.gapNoted = true; setCoach(`剛剛有 ${Math.round(dt / 60) || 1} 分鐘沒收到定位（可能是螢幕鎖定），已用直線補上 ${(d).toFixed(2)} 公里。`, '調度員', false); }
    R.dist += d;
  }
  R.last = { pt, ts }; R.pts.push(pt);
  if (runLine) runLine.addLatLng(pt);
  if (runMap) { if (!runMe) runMe = L.marker(pt, { icon: dotIcon(COL[R.me.i]) }).addTo(runMap); else runMe.setLatLng(pt); if (R.pts.length % 6 === 1) runMap.fitBounds(L.latLngBounds([pt, S.meet]).pad(0.3)); }
  if (hav(pt, S.meet) < 0.05 && R.dist > R.me.tot * 0.6) finish(true);
}
function onErr(e) { $('#gpsChip').textContent = e.code === 1 ? '沒有定位權限' : '抓不到 GPS'; if (e.code === 1) setCoach('需要定位權限才能記錄跑步：請在瀏覽器設定允許此網站使用位置，再重新開始。', '系統', false); }
function stopWatch() { if (watchId !== null) navigator.geolocation.clearWatch(watchId); watchId = null; }

/* 試跑模式：沿「起點 → 外繞點 → 會合點」產生假 GPS */
function buildDemoPath() {
  const s = S.start, m = S.meet, tot = R.me.tot;
  const k = 111.32, kx = 111.32 * Math.cos(s[0] * Math.PI / 180);
  const dx = (m[1] - s[1]) * kx, dy = (m[0] - s[0]) * k, d = Math.hypot(dx, dy) || 0.001;
  const half = Math.max(tot / 2, d / 2 + 0.01), h = Math.sqrt(half * half - (d / 2) ** 2);
  const mx = dx / 2 - dy / d * h, my = dy / 2 + dx / d * h;
  const mid = [s[0] + my / k, s[1] + mx / kx];
  R.path = S.route ? (R.me.br > 0 && S.route.fast ? S.route.fast : S.route.main) : [s, mid, m];
  R.legs = R.path.slice(1).map((p, i) => hav(R.path[i], p)); R.pathKm = R.legs.reduce((a, b) => a + b, 0) || 0.001; R.demoDist = 0;
  addPoint(R.path[0], 5, clock());
}
function demoStep() {
  const t = elapsed(), target = Math.min(R.pathKm, planned(R.c, R.me, t) * (0.97 + Math.random() * 0.06));
  if (target <= R.demoDist) return;
  R.demoDist = target;
  let d = target, i = 0;
  while (i < R.legs.length - 1 && d > R.legs[i]) { d -= R.legs[i]; i++; }
  const a = R.path[i], b = R.path[i + 1], f = R.legs[i] ? Math.min(1, d / R.legs[i]) : 1;
  const pt = [a[0] + (b[0] - a[0]) * f + (Math.random() - .5) * 0.00004, a[1] + (b[1] - a[1]) * f + (Math.random() - .5) * 0.00004];
  $('#gpsChip').textContent = '試跑模式・' + SPEED + ' 倍速';
  addPoint(pt, 5, clock());
}

/* 每位跑者的位置：多人模式用 Firebase，否則用計畫模擬朋友 */
function friendState() {
  const t = elapsed(), out = [];
  R.c.rows.forEach(r => {
    if (r.i === R.me.i) return;
    const live = runners[r.i];
    if (fb && !R.demo && live && live.status !== 'ready') out.push({ ...r, dist: live.dist || 0, lat: live.lat, lng: live.lng, status: live.status, live: true });
    else if (!fb || R.demo) out.push({ ...r, dist: planned(R.c, r, t), status: t >= r.arr ? 'arrived' : 'running', live: false });
    else out.push({ ...r, dist: 0, status: live ? live.status : 'absent', live: true });
  });
  return out;
}
function drawFriends() {
  if (!R) return;
  const fs = friendState();
  $('#friends').innerHTML = fs.map(f => `<button class="friend" type="button" data-cheer="${f.i}" aria-label="幫 ${esc(f.n)} 加油"><span class="blob c${f.i}"></span>${esc(f.n)}・${f.status === 'arrived' ? '已到' : f.status === 'absent' ? '未加入' : (f.dist || 0).toFixed(1) + ' km'}</button>`).join('');
  if (runMap) fs.forEach(f => {
    if (!f.live || f.lat == null) return;
    const ll = [f.lat, f.lng];
    if (!friendM[f.i]) friendM[f.i] = L.marker(ll, { icon: dotIcon(COL[f.i], f.n) }).addTo(runMap).bindTooltip(f.n); else friendM[f.i].setLatLng(ll);
  });
}
$('#friends').addEventListener('click', e => {
  const b = e.target.closest('[data-cheer]'); if (!b || !R) return;
  const j = +b.dataset.cheer, n = S.mem[j] ? S.mem[j].n : '';
  sendEvent({ type: 'cheer', from: R.me.i, fromName: R.me.n, to: j });
  setCoach(fb && !R.demo ? `已幫 ${n} 加油，他的手機會震動。` : `已幫 ${n} 加油！（多人模式時他的手機會震動）`, '你', false);
  buzz(60);
});

function draw() {
  const t = elapsed(), left = R.c.T - t;
  $('#cd').textContent = left > 0 ? fmtT(left) : '0:00';
  $('#cdLabel').textContent = left > 0 ? '後會合' : '會合時間到';
  $('#dist').textContent = R.dist.toFixed(2);
  $('#pace').textContent = R.dist > 0.05 ? fmtP(t / R.dist) : '--';
  const pos = x => { const a = (180 + 180 * Math.min(1, x)) * Math.PI / 180; return [160 + 120 * Math.sin(a), 160 - 120 * Math.cos(a)]; };
  const blob = (x, y, c, big) => `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${big ? 1 : .78})"><path d="M0-20c13-1 23 9 21 21S10 22-3 21-21 10-20-2-11-19 0-20z" fill="${c}" stroke="#1F1F1F" stroke-width="2"/><circle cx="-5" cy="0" r="2.6" fill="#1F1F1F"/><circle cx="6" cy="0" r="2.6" fill="#1F1F1F"/></g>`;
  const [gx, gy] = pos(planned(R.c, R.me, t) / R.me.tot), [x, y] = pos(R.dist / R.me.tot);
  const fr = friendState().map(f => { const [fx, fy] = pos((f.dist || 0) / f.tot); return blob(fx, fy, COL[f.i], false); }).join('');
  $('#ring').innerHTML = `<circle cx="160" cy="160" r="150" fill="#fff"/><circle cx="160" cy="160" r="120" fill="none" stroke="#E6DED6" stroke-width="20"/><circle cx="160" cy="160" r="120" fill="none" stroke="#1F1F1F" stroke-width="1.5" stroke-dasharray="6 7"/><path d="M160 22l6 13.5 14.5 1.2-11 9.6 3.4 14.2-12.9-7.6-12.9 7.6 3.4-14.2-11-9.6 14.5-1.2z" fill="#FFE59A" stroke="#1F1F1F" stroke-width="2" stroke-linejoin="round"/><circle cx="160" cy="280" r="6" fill="#1F1F1F"/><circle cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="17" fill="none" stroke="#1F1F1F" stroke-width="2" stroke-dasharray="4 4"/>${fr}${blob(x, y, COL[R.me.i], true)}`;
  drawFriends();
}
function setCoach(t, src, speak) {
  $('#coach').textContent = t; $('#coachSrc').textContent = src || '調度員';
  if (speak && t !== R.lastMsg) { say(t); buzz([120, 80, 120]); }
  R.lastMsg = t;
}
function situation() {
  const t = elapsed(), c = R.c, me = R.me, here = R.last ? R.last.pt : S.start;
  const s = here && S.meet ? hav(here, S.meet) : NaN;
  return { t, left: c.T - t, rk: me.tot - R.dist, s, diff: R.dist - planned(c, me, t) };
}
function ruleCoach() {
  if (R.aiMsg && Date.now() - R.aiMsg < 40000) return;    // AI 剛說過話，先不要蓋掉
  const { t, left, rk, s, diff } = situation(), c = R.c, me = R.me;
  let m;
  if (left <= 0.5 && left > 0) m = '30 秒後見！準備會合。';
  else if (left <= 0) m = isFinite(s) ? `會合時間到，會合點還有 ${(s * 1000).toFixed(0)} 公尺，直接過去吧。` : '會合時間到，直接往會合點。';
  else if (t < c.tt && me.i !== c.slow.i) m = `前 ${c.tog.toFixed(1)} 公里大家一起跑，配合 ${c.slow.n} 的速度。`;
  else if (isFinite(s) && s > rk + 0.15) m = `會合點還有 ${s.toFixed(1)} 公里，比你剩下的目標遠，直接往會合點跑。`;
  else if (isFinite(s) && rk > s * 1.3 + 0.3) m = `還要多跑 ${(rk - s).toFixed(1)} 公里再往會合點，先往外繞一段。`;
  else if (diff > 0.15) m = '你比計畫快，放慢一點，等等大家。';
  else if (diff < -0.25) m = '比計畫慢一點，別勉強。跑不動就按「我跑不動了」。';
  else m = isFinite(s) ? `節奏剛好。會合點還有 ${(s * 1000).toFixed(0)} 公尺。` : '節奏剛好，繼續保持。';
  setCoach(m, '調度員（規則）', true);
}
async function aiCoach(event) {
  const { t, left, rk, s, diff } = situation();
  const fs = friendState().map(f => ({ name: f.n, km: +(f.dist || 0).toFixed(2), targetKm: +f.tot.toFixed(1), status: f.status }));
  const r = await ai('coach', { me: R.me.n, doneKm: +R.dist.toFixed(2), targetKm: +R.me.tot.toFixed(1), minutesLeft: +left.toFixed(1), elapsedMin: +t.toFixed(1), kmToMeetStraight: isFinite(s) ? +s.toFixed(2) : null, aheadKm: +diff.toFixed(2), meetName: S.meetName || '會合點', routeVia: S.route ? S.route.via : [], myLoop: S.route && R.me.br > 0 ? S.route.loop : [], friends: fs, event: event || null });
  if (!R || R.done || !r || !r.text) return;
  R.aiMsg = Date.now(); setCoach(String(r.text).slice(0, 120), 'AI 調度員', true);
}

/* 事件：加油、跑不動、到了 */
function onEvent(e) {
  if (!R || R.done) return;
  const myI = R.me.i;
  if (e.type === 'cheer' && e.to === myI && e.from !== myI) { buzz([80, 60, 80, 60, 200]); setCoach(`${e.fromName} 幫你加油！`, '朋友', true); }
  if (e.type === 'tired' && e.from !== myI) { setCoach(`${e.fromName} 跑不動了，會合點改到他那裡，直接過去找他。`, '調度員', true); if (AI_URL) aiCoach(`${e.fromName} 跑不動了，會合點改到他的位置`); }
  if (e.type === 'arrived' && e.from !== myI) setCoach(`${e.fromName} 已經到會合點了！`, '朋友', true);
}
function onMeetMoved() { if (runMeet && S.meet) runMeet.setLatLng(S.meet); }

$('#pause').addEventListener('click', () => {
  if (!R || !R.startAt) return;
  if (R.pauseAt) { R.paused += clock() - R.pauseAt; R.pauseAt = null; R.last = null; $('#pause').textContent = '暫停'; setCoach('繼續跑！', '調度員', true); }
  else { R.pauseAt = clock(); $('#pause').textContent = '繼續'; setCoach('已暫停，計時與距離先停下來。', '調度員', false); }
});
$('#tired').addEventListener('click', () => {
  if (!R || !R.startAt) return;
  const here = R.last ? R.last.pt : S.start;
  const link = here ? `https://www.openstreetmap.org/?mlat=${here[0].toFixed(5)}&mlon=${here[1].toFixed(5)}#map=17/${here[0].toFixed(5)}/${here[1].toFixed(5)}` : '';
  $('#tiredText').textContent = `我跑不動了，會合點改到我這裡好嗎？我在：${link || '（還沒抓到位置）'}`;
  $('#tiredInfo').textContent = fb && !R.demo ? '會合點已改成你現在的位置，朋友的手機已同步收到。也可以把下面的訊息傳到群組。' : '會合點已改成你現在的位置。單人模式不會同步，請把下面的訊息傳到群組。';
  $('#tiredBox').classList.remove('hide'); $('#tiredBox').scrollIntoView({ behavior: 'smooth' });
  if (here) { S.meet = here; savePlan(); onMeetMoved(); }
  sendEvent({ type: 'tired', from: R.me.i, fromName: R.me.n });
  R.me = { ...R.me, tot: Math.max(R.dist, 0.1) }; $('#target').textContent = R.me.tot.toFixed(1);
  if (fb && !R.demo) upload('tired');
  setCoach('辛苦了！會合點改成你現在的位置，原地慢走伸展，等朋友過來。', '調度員', true);
  if (AI_URL) aiCoach('我跑不動了，會合點已改到我身邊');
});
$('#copyTired').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#tiredText').textContent); $('#copyTired').firstChild.textContent = '已複製 '; } catch (e) { } });
$('#arrived').addEventListener('click', () => finish(true));
$('#stop').addEventListener('click', () => finish(false));

function finish(met) {
  if (!R || R.done) return; R.done = true; clearInterval(R.h); stopWatch();
  try { wake && wake.release(); } catch (e) { }
  const t = elapsed(); buzz([200, 100, 200, 100, 400]); say(met ? '會合成功！一起到了！' : '跑步結束，辛苦了。');
  if (fb && !R.demo) { upload(met ? 'arrived' : 'stopped'); if (met) sendEvent({ type: 'arrived', from: R.me.i, fromName: R.me.n }); }
  const rec = { d: new Date().toLocaleString('zh-TW', { hour12: false }), who: R.me.n, km: +R.dist.toFixed(2), min: +t.toFixed(1), met, demo: R.demo };
  const h = store.get('rr-hist', []); h.unshift(rec); store.set('rr-hist', h.slice(0, 30));
  $('#doneTitle').textContent = met ? '一起到了！' : '今天先到這裡';
  $('#doneSub').textContent = `${rec.who}・${rec.d}${R.demo ? '・試跑' : ''}`;
  $('#doneBig').innerHTML = `<div><b>${rec.km.toFixed(2)}</b><span>km</span></div><div><b>${fmtT(t)}</b><span>時間</span></div><div><b>${R.dist > 0.05 ? fmtP(t / R.dist) : '--'}</b><span>平均配速</span></div>`;
  $('#doneAll').innerHTML = friendState().map(f => `<div class="row" style="grid-template-columns:34px minmax(0,1fr) auto"><span class="blob c${f.i}"></span><span>${esc(f.n)}</span><span>${(f.dist || 0).toFixed(2)} km${f.status === 'arrived' ? '・已到' : ''}</span></div>`).join('');
  show('done');
  window._rec = rec;
  setTimeout(() => {
    if (!L) return;
    const dm = L.map('doneMap', { zoomControl: false }); tiles(dm);
    const pts = R.pts.length ? R.pts : [S.meet];
    L.polyline(pts, { color: COL[R.me.i], weight: 6 }).addTo(dm); L.marker(S.meet, { icon: starIcon() }).addTo(dm);
    dm.fitBounds(L.latLngBounds(pts.concat([S.meet])).pad(0.2));
  }, 150);
}
$('#share').addEventListener('click', async () => { const r = window._rec; if (!r) return; const t = `我們跑跑去｜${r.who} 跑了 ${r.km} km，${r.met ? '和大家準時會合！' : '辛苦了！'}（${r.d}）`; try { await navigator.clipboard.writeText(t); $('#shareMsg').textContent = '已複製，貼到限動或群組吧。'; } catch (e) { $('#shareMsg').textContent = t; } });
$('#back').addEventListener('click', () => location.reload());

function drawHist() { const h = store.get('rr-hist', []); $('#histCard').classList.toggle('hide', !h.length); $('#hist').innerHTML = h.slice(0, 8).map(r => `<div class="row" style="grid-template-columns:minmax(0,1fr) auto"><span>${esc(r.d)}・${esc(r.who)}${r.demo ? '・試跑' : ''}</span><span>${Number(r.km).toFixed(2)} km ${r.met ? '★' : ''}</span></div>`).join(''); }

/* ---------- 啟動 ---------- */
if (/iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone) $('#iosTip').classList.remove('hide');
if (new URLSearchParams(location.search).has('demo')) $('#demo').checked = true;
renderAll(); initMap(); drawHist();
joinRoom().then(() => { renderAll(true); $('#privacy').textContent += '（版本 v15）'; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
