/* データ蔵 by Urushihara
 * バージョンを上げる時は、ここ・sw.js の VERSION・version.json の3か所を同じ値にする */
'use strict';
const APP_VERSION = '1.0.0';
const STORE_KEY = 'datagura.v1';
const FORMAT_NAME = 'datagura';
const FORMAT_VERSION = 1;
const RAKUTEN_DEFAULT_ENDPOINT = 'https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260701';
const MUSE_URL = 'https://muse.ai';

const BUY_FROM = ['メルカリ', 'ヤフーフリマ', '店頭', 'その他'];
const SELL_TO = ['メルカリ', 'ヤフーフリマ', 'eBay', 'その他'];
const SOURCES = ['メルカリ売れた', 'メルカリ出品中', 'ヤフーフリマ', '自分の実績', '仮想の実績', 'AI回答', '楽天'];
// 実際に売れた記録として集計に使う出所（仮想・AI・楽天は参考扱い）
const REAL_SOLD_SOURCES = ['メルカリ売れた', 'メルカリ出品中', 'ヤフーフリマ', '自分の実績'];
// 「現在出品中」「回転」の対象になる出所（フリマに実際に出ている物）
const LISTING_SOURCES = ['メルカリ売れた', 'メルカリ出品中', 'ヤフーフリマ'];
const TRUST_ORDER = { '自分の実績': 3, '仮想の実績': 2, 'AI回答': 1 };

/* ---------- エラー表示（全文） ---------- */
const errorLog = [];
function errToText(err) {
  if (err == null) return String(err);
  if (typeof err === 'string') return err;
  let t = '';
  if (err.name || err.message) t += (err.name || 'Error') + ': ' + (err.message || '') + '\n';
  if (err.detail) t += '\n--- 詳細 ---\n' + err.detail + '\n';
  if (err.stack) t += '\n--- スタック ---\n' + err.stack + '\n';
  if (!t) { try { t = JSON.stringify(err, null, 2); } catch (_) { t = String(err); } }
  return t;
}
function showError(err, context) {
  const stamp = new Date().toLocaleString('ja-JP');
  const text = '[' + stamp + '] データ蔵 v' + APP_VERSION + (context ? '\n場所: ' + context : '') + '\n' + errToText(err);
  errorLog.push(text);
  const p = document.getElementById('errorPanel');
  document.getElementById('errorText').textContent = errorLog.join('\n\n==========\n\n');
  p.classList.remove('hidden');
  try { console.error(text); } catch (_) {}
}
window.addEventListener('error', (e) => showError(e.error || (e.message + ' (' + e.filename + ':' + e.lineno + ':' + e.colno + ')'), '画面の処理'));
window.addEventListener('unhandledrejection', (e) => showError(e.reason, '非同期処理'));
function makeError(message, detail) { const e = new Error(message); if (detail) e.detail = detail; return e; }

/* ---------- 小道具 ---------- */
const $ = (s, el = document) => el.querySelector(s);
function h(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function pad(n) { return String(n).padStart(2, '0'); }
function fmtDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function today() { return fmtDate(new Date()); }
function toNum(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = String(v).normalize('NFKC').replace(/[¥￥円,，\s]/g, '');
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}
function yen(n) { return n == null || isNaN(n) ? '—' : '¥' + Math.round(n).toLocaleString('ja-JP'); }
function median(arr) {
  const a = arr.filter((x) => x != null && !isNaN(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function avg(arr) { const a = arr.filter((x) => x != null && !isNaN(x)); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; }
function normDate(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number') { const d = new Date(v < 1e12 ? v * 1000 : v); return isNaN(d) ? '' : fmtDate(d); }
  const s = String(v).normalize('NFKC').trim();
  let m = s.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (m && !/T\d|\d:\d/.test(s)) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
  const d = new Date(s);
  if (!isNaN(d)) return fmtDate(d);
  if (m) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3]);
  return '';
}
function daysBetween(a, b) { const d1 = new Date(a + 'T00:00:00'), d2 = new Date(b + 'T00:00:00'); if (isNaN(d1) || isNaN(d2)) return null; return Math.round((d2 - d1) / 86400000); }
function normModel(s) { return String(s || '').normalize('NFKC').toUpperCase().replace(/[\s\-‐_／/]/g, ''); }
function normName(s) { return String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim(); }
function groupKeyOf(model, name) { const m = normModel(model); return m ? 'M:' + m : (normName(name) ? 'N:' + normName(name) : ''); }
function recKey(r) { return groupKeyOf(r.model, r.name); }

/* ---------- データ ---------- */
function defaultSettings() {
  return {
    feeRates: { 'メルカリ': 10, 'ヤフーフリマ': 5, 'eBay': 0, 'その他': 0 },
    shippingEstimate: 750,
    minSold: 3,
    syncSalesToMarket: true,
    rakuten: { appId: '', accessKey: '', endpoint: RAKUTEN_DEFAULT_ENDPOINT, autoFetch: true, refreshDays: 7, ngKeyword: '中古 ジャンク' }
  };
}
function emptyState() { return { formatName: FORMAT_NAME, formatVersion: FORMAT_VERSION, settings: defaultSettings(), sales: [], market: [], aiNotes: [], rakutenChecks: {} }; }
function mergeSettings(s) {
  const d = defaultSettings();
  s = s || {};
  return Object.assign({}, d, s, {
    feeRates: Object.assign({}, d.feeRates, s.feeRates || {}),
    rakuten: Object.assign({}, d.rakuten, s.rakuten || {})
  });
}
function normalizeState(o) {
  const st = emptyState();
  if (!o || typeof o !== 'object') return st;
  st.settings = mergeSettings(o.settings);
  const salesArr = Array.isArray(o.records) ? o.records : Array.isArray(o.sales) ? o.sales : [];
  st.sales = salesArr.map(normalizeSale);
  st.market = Array.isArray(o.market) ? o.market.map(normalizeMarket) : [];
  st.aiNotes = Array.isArray(o.aiNotes) ? o.aiNotes.filter(Boolean) : [];
  st.rakutenChecks = o.rakutenChecks && typeof o.rakutenChecks === 'object' ? o.rakutenChecks : {};
  return st;
}
const SALE_ALIASES = { buyPrice: 'cost', buyFrom: 'costFrom', sellPrice: 'soldPrice', sellTo: 'venue', packing: 'pack', otherCost: 'other' };
function normalizeSale(s) {
  s = Object.assign({}, s);
  for (const [a, b] of Object.entries(SALE_ALIASES)) if (s[b] == null && s[a] != null) { s[b] = s[a]; delete s[a]; }
  s.id = s.id || uid();
  ['cost', 'soldPrice', 'fee', 'shipping', 'pack', 'other'].forEach((k) => { s[k] = toNum(s[k]); });
  s.feeManual = !!s.feeManual;
  s.date = normDate(s.date) || '';
  s.listDate = normDate(s.listDate) || '';
  return s;
}
function normalizeMarket(r) {
  r = Object.assign({}, r);
  r.id = r.id || uid();
  r.price = toNum(r.price);
  r.sold = !!r.sold;
  if (!SOURCES.includes(r.source)) r.source = 'メルカリ出品中';
  if (r.source === 'メルカリ出品中' && r.sold) r.source = 'メルカリ売れた';
  r.firstSeen = normDate(r.firstSeen);
  r.soldDate = normDate(r.soldDate);
  r.sameGroup = r.sameGroup || '';
  return r;
}

let state = load();
let rev = 0;
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return emptyState();
    return normalizeState(JSON.parse(raw));
  } catch (e) {
    setTimeout(() => showError(e, '端末内データの読み込み（localStorage）'), 0);
    return emptyState();
  }
}
function save() {
  rev++;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (e) {
    showError(e, '端末内への保存（localStorage）。容量オーバーの可能性があります。「書き出し」でバックアップを取ってください。');
  }
}
window.addEventListener('storage', (e) => { if (e.key === STORE_KEY) { state = load(); rev++; render(); } });

/* ---------- 手数料・利益 ---------- */
function autoFee(venue, soldPrice) {
  const rate = toNum(state.settings.feeRates[venue]) || 0;
  return soldPrice == null ? 0 : Math.floor(soldPrice * rate / 100);
}
function saleFee(s) { return s.feeManual ? (s.fee || 0) : autoFee(s.venue, s.soldPrice); }
function saleProfit(s) {
  if (s.soldPrice == null) return null;
  return s.soldPrice - (s.cost || 0) - saleFee(s) - (s.shipping || 0) - (s.pack || 0) - (s.other || 0);
}

/* ---------- 同じ品リンク ---------- */
function groupSoldMap() {
  const m = {};
  for (const r of state.market) if (r.sameGroup && r.sold) m[r.sameGroup] = true;
  return m;
}
function recStatus(r, gsm) {
  if (r.sold) return 'sold';
  if (r.sameGroup && (gsm || groupSoldMap())[r.sameGroup]) return 'withdrawn';
  return 'listed';
}
function statusTag(st) {
  if (st === 'sold') return '<span class="tag sold">SOLD</span>';
  if (st === 'withdrawn') return '<span class="tag wd">取り下げ</span> <span class="small muted">（同一品が売れたため）</span>';
  return '<span class="tag">出品中/参照</span>';
}
function linkRecords(aId, bId) {
  const a = state.market.find((r) => r.id === aId), b = state.market.find((r) => r.id === bId);
  if (!a || !b || a === b) return;
  const g = a.sameGroup || b.sameGroup || 'G:' + uid();
  const old = [a.sameGroup, b.sameGroup].filter((x) => x && x !== g);
  for (const r of state.market) if (old.includes(r.sameGroup)) r.sameGroup = g;
  a.sameGroup = g; b.sameGroup = g;
}
function unlinkRecord(id) {
  const r = state.market.find((x) => x.id === id);
  if (!r || !r.sameGroup) return;
  const g = r.sameGroup; r.sameGroup = '';
  const rest = state.market.filter((x) => x.sameGroup === g);
  if (rest.length === 1) rest[0].sameGroup = '';
}

/* ---------- 自動集計 ---------- */
let summaryCache = { rev: -1, data: null };
function computeSummary() {
  if (summaryCache.rev === rev && summaryCache.data) return summaryCache.data;
  const S = state.settings;
  const gsm = groupSoldMap();
  const groups = new Map();
  const get = (key, model, name) => {
    if (!groups.has(key)) groups.set(key, { key, model: '', name: '', recs: [], buys: [] });
    const g = groups.get(key);
    if (!g.model && model) g.model = String(model).trim();
    if (!g.name && name) g.name = String(name).trim();
    return g;
  };
  for (const r of state.market) { const k = recKey(r); if (k) get(k, r.model, r.name).recs.push(r); }
  for (const s of state.sales) {
    const k = groupKeyOf(s.model, s.name);
    if (k && s.cost != null && (s.costFrom === 'メルカリ' || s.costFrom === 'ヤフーフリマ')) get(k, s.model, s.name).buys.push(s.cost);
  }
  const mercariRate = toNum(S.feeRates['メルカリ']) || 0;
  const ship = toNum(S.shippingEstimate) || 0;
  const minSold = toNum(S.minSold) || 3;
  const rows = [];
  for (const g of groups.values()) {
    const sold = g.recs.filter((r) => r.sold && REAL_SOLD_SOURCES.includes(r.source) && r.price != null);
    const soldPrices = sold.map((r) => r.price);
    const rot = sold.filter((r) => LISTING_SOURCES.includes(r.source) || r.source === '自分の実績')
      .filter((r) => !r.soldOnFirstSight).map((r) => (r.firstSeen && r.soldDate ? daysBetween(r.firstSeen, r.soldDate) : null)).filter((d) => d != null && d >= 0);
    const listing = g.recs.filter((r) => LISTING_SOURCES.includes(r.source) && !r.gone && recStatus(r, gsm) === 'listed');
    const withdrawn = g.recs.filter((r) => recStatus(r, gsm) === 'withdrawn');
    const buyPrices = g.recs.filter((r) => r.source === 'ヤフーフリマ' && r.price != null).map((r) => r.price).concat(g.buys);
    const sellPrices = g.recs.filter((r) => r.price != null && ((r.sold && (r.source === 'メルカリ売れた' || r.source === 'メルカリ出品中')) || (r.source === '自分の実績' && r.sold && r.channel === 'メルカリ'))).map((r) => r.price);
    const buyMed = median(buyPrices), sellMed = median(sellPrices);
    const diff = buyMed != null && sellMed != null ? sellMed - buyMed - Math.floor(sellMed * mercariRate / 100) - ship : null;
    const virt = g.recs.filter((r) => r.source === '仮想の実績' && r.sold && r.price != null);
    const rakuten = g.recs.filter((r) => r.source === '楽天' && r.price != null).sort((a, b) => (b.firstSeen || '').localeCompare(a.firstSeen || ''));
    const notes = state.aiNotes.filter((n) => n.key === g.key).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.savedAt || 0) - (a.savedAt || 0));
    let trust = '';
    if (sold.some((r) => r.source === '自分の実績')) trust = '自分の実績';
    else if (sold.length) trust = 'フリマ相場';
    else if (virt.length) trust = '仮想の実績';
    else if (notes.length) trust = 'AI回答';
    rows.push({
      key: g.key, model: g.model, name: g.name, label: g.model || g.name,
      soldCount: sold.length, soldAvg: avg(soldPrices), soldMedian: median(soldPrices),
      rotationDays: avg(rot), rotationN: rot.length,
      listingCount: listing.length, withdrawnCount: withdrawn.length,
      buyMedian: buyMed, buyN: buyPrices.length, sellMedian: sellMed, sellN: sellPrices.length,
      diff, virtualMedian: median(virt.map((r) => r.price)), virtualN: virt.length,
      rakutenPrice: rakuten.length ? rakuten[0].price : null, rakutenDate: rakuten.length ? rakuten[0].firstSeen : '',
      latestNote: notes[0] || null, notesCount: notes.length,
      insufficient: sold.length < minSold, trust, recCount: g.recs.length
    });
  }
  summaryCache = { rev, data: rows };
  return rows;
}

/* ---------- 画面 ---------- */
let currentTab = 'summary';
const ui = { sumSort: 'soldCount', sumQuery: '', mkQuery: '', mkSource: '', mkStatus: '', mkLimit: 100, salesQuery: '' };
function render() {
  try {
    document.querySelectorAll('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === currentTab));
    const v = $('#view');
    if (currentTab === 'summary') v.innerHTML = viewSummary();
    else if (currentTab === 'market') v.innerHTML = viewMarket();
    else if (currentTab === 'sales') v.innerHTML = viewSales();
    else v.innerHTML = viewSettings();
    if (currentTab === 'summary') maybeAutoRakuten();
  } catch (e) { showError(e, '画面の表示（' + currentTab + '）'); }
}
function setTab(t) { currentTab = t; render(); window.scrollTo(0, 0); }

function viewSummary() {
  const S = state.settings;
  let rows = computeSummary();
  const q = normName(ui.sumQuery);
  if (q) rows = rows.filter((r) => normName(r.label + ' ' + r.name).includes(q));
  const sorters = {
    soldCount: (a, b) => b.soldCount - a.soldCount || b.recCount - a.recCount,
    diff: (a, b) => (b.diff ?? -1e15) - (a.diff ?? -1e15),
    median: (a, b) => (b.soldMedian ?? -1) - (a.soldMedian ?? -1),
    rotation: (a, b) => (a.rotationDays ?? 1e9) - (b.rotationDays ?? 1e9),
    label: (a, b) => a.label.localeCompare(b.label, 'ja')
  };
  rows = rows.slice().sort(sorters[ui.sumSort] || sorters.soldCount);
  const enough = rows.filter((r) => !r.insufficient).concat(rows.filter((r) => r.insufficient));
  const hasRakuten = !!(S.rakuten.appId && S.rakuten.accessKey);
  let html = '<h2>自動集計</h2>';
  html += '<div class="card small muted">相場レコード ' + state.market.length + '件・実績 ' + state.sales.length + '件から、型番（無い物は商品名）ごとに集計しています。データが変わると自動で集計し直します。'
    + '<br>差額の目安 ＝ 売り側中央値 − 買い側中央値 − メルカリ手数料' + h(S.feeRates['メルカリ']) + '% − 送料の目安' + yen(S.shippingEstimate)
    + '<br>売れた件数が' + h(S.minSold) + '件未満の型番は<span class="tag warn">データ不足</span>として薄く表示し、下にまとめています。</div>';
  html += '<input class="search" type="search" placeholder="型番・商品名で絞り込み" value="' + h(ui.sumQuery) + '" data-input="sumQuery">';
  html += '<div class="row" style="margin-bottom:8px"><label class="small muted">並び順 <select data-change="sumSort">'
    + [['soldCount', '売れた件数'], ['diff', '差額の目安'], ['median', '中央値'], ['rotation', '回転が速い順'], ['label', '名前']].map(([v, t]) => '<option value="' + v + '"' + (ui.sumSort === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>'
    + '<span class="spacer"></span>' + (hasRakuten ? '<button class="btn small ghost" data-act="rakutenAll">楽天最安値を取得</button>' : '') + '</div>';
  if (!rows.length) return html + '<div class="card">まだ集計できるデータがありません。「相場」タブの「読み込み」か「＋手入力」、または「実績」タブから登録してください。</div>';
  html += '<div class="tablewrap"><table><thead><tr>'
    + '<th>型番／商品名</th><th class="num">売れた件数</th><th class="num">平均</th><th class="num">中央値</th><th class="num">回転(日)</th><th class="num">出品中</th>'
    + '<th class="num">買い側相場</th><th class="num">売り側相場</th><th class="num">差額の目安</th><th class="num">楽天新品</th><th></th><th>AI判断</th>'
    + '</tr></thead><tbody>';
  for (const r of enough) {
    const n = r.latestNote;
    html += '<tr class="' + (r.insufficient ? 'insufficient' : '') + '">'
      + '<td class="key"><a href="#" data-act="detail" data-key="' + h(r.key) + '">' + h(r.label) + '</a>'
      + (r.model && r.name ? '<div class="small muted">' + h(r.name) + '</div>' : '')
      + (r.insufficient ? '<div><span class="tag warn">データ不足</span></div>' : '')
      + (r.trust === '自分の実績' ? '<div><span class="tag sold">自分の実績あり</span></div>' : '') + '</td>'
      + '<td class="num">' + r.soldCount + '</td>'
      + '<td class="num">' + yen(r.soldAvg) + '</td>'
      + '<td class="num">' + yen(r.soldMedian) + '</td>'
      + '<td class="num">' + (r.rotationDays == null ? '—' : r.rotationDays.toFixed(1)) + '</td>'
      + '<td class="num">' + r.listingCount + '</td>'
      + '<td class="num">' + yen(r.buyMedian) + '<div class="small muted">' + r.buyN + '件</div></td>'
      + '<td class="num">' + yen(r.sellMedian) + '<div class="small muted">' + r.sellN + '件</div></td>'
      + '<td class="num ' + (r.diff == null ? '' : r.diff >= 0 ? 'pos' : 'neg') + '">' + yen(r.diff) + '</td>'
      + '<td class="num">' + yen(r.rakutenPrice) + (r.rakutenDate ? '<div class="small muted">' + h(r.rakutenDate.slice(5)) + '</div>' : '') + '</td>'
      + '<td><button class="btn small" data-act="ai" data-key="' + h(r.key) + '">AI</button></td>'
      + '<td class="ai-note">' + (n ? '<div>上限 <b>' + yen(n.maxBuy) + '</b> / 売値 <b>' + yen(n.sellPrice) + '</b></div><div class="muted">' + h(n.date) + ' ' + h((n.reason || '').slice(0, 40)) + ((n.reason || '').length > 40 ? '…' : '') + '</div>' : '<span class="muted">—</span>') + '</td>'
      + '</tr>';
  }
  html += '</tbody></table></div>';
  return html;
}

function viewMarket() {
  const gsm = groupSoldMap();
  let list = state.market.slice();
  const q = normName(ui.mkQuery);
  if (q) list = list.filter((r) => normName((r.name || '') + ' ' + (r.model || '') + ' ' + (r.seller || '')).includes(q));
  if (ui.mkSource) list = list.filter((r) => r.source === ui.mkSource);
  if (ui.mkStatus) list = list.filter((r) => recStatus(r, gsm) === ui.mkStatus);
  list.sort((a, b) => ((b.soldDate || b.firstSeen || '').localeCompare(a.soldDate || a.firstSeen || '')));
  let html = '<h2>相場レコード</h2><div class="row" style="margin-bottom:10px">'
    + '<button class="btn" data-act="import">読み込み</button><button class="btn ghost" data-act="newMarket">＋手入力</button></div>';
  html += '<input class="search" type="search" placeholder="商品名・型番・出品者で検索" value="' + h(ui.mkQuery) + '" data-input="mkQuery">';
  html += '<div class="row" style="margin-bottom:8px"><select data-change="mkSource"><option value="">出所：すべて</option>'
    + SOURCES.map((s) => '<option' + (ui.mkSource === s ? ' selected' : '') + '>' + s + '</option>').join('') + '</select>'
    + '<select data-change="mkStatus"><option value="">状態：すべて</option>'
    + [['sold', 'SOLD'], ['listed', '出品中/参照'], ['withdrawn', '取り下げ']].map(([v, t]) => '<option value="' + v + '"' + (ui.mkStatus === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>'
    + '<span class="small muted">' + list.length + '件</span></div>';
  if (!list.length) return html + '<div class="card">レコードがありません。</div>';
  html += '<div class="card list">';
  for (const r of list.slice(0, ui.mkLimit)) {
    const st = recStatus(r, gsm);
    const links = r.sameGroup ? state.market.filter((x) => x.sameGroup === r.sameGroup && x.id !== r.id).length : 0;
    html += '<div class="item" data-act="editMarket" data-id="' + h(r.id) + '">'
      + '<div class="row"><span class="title">' + h(r.name || '(商品名なし)') + '</span><span class="spacer"></span><b class="num">' + yen(r.price) + '</b></div>'
      + '<div class="meta">' + (r.model ? '型番 ' + h(r.model) + '　' : '') + '<span class="tag">' + h(r.source) + '</span> ' + statusTag(st)
      + (links ? ' <span class="tag">同じ品 ' + links + '件</span>' : '') + '</div>'
      + '<div class="meta">確認 ' + h(r.firstSeen || '—') + (r.soldDate ? '　SOLD確認 ' + h(r.soldDate) : '') + (r.seller ? '　出品者 ' + h(r.seller) : '') + '</div></div>';
  }
  html += '</div>';
  if (list.length > ui.mkLimit) html += '<button class="btn ghost" data-act="more">さらに表示（残り' + (list.length - ui.mkLimit) + '件）</button>';
  return html;
}

function viewSales() {
  let list = state.sales.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const q = normName(ui.salesQuery);
  if (q) list = list.filter((s) => normName((s.name || '') + ' ' + (s.model || '') + ' ' + (s.jan || '')).includes(q));
  const done = list.filter((s) => s.soldPrice != null);
  const total = done.reduce((t, s) => t + saleProfit(s), 0);
  let html = '<h2>売買実績</h2><div class="card stat">'
    + '<div><span class="small muted">件数</span><b>' + list.length + '</b></div>'
    + '<div><span class="small muted">売却済み</span><b>' + done.length + '</b></div>'
    + '<div><span class="small muted">利益合計</span><b class="' + (total >= 0 ? 'pos' : 'neg') + '">' + yen(total) + '</b></div>'
    + '<div><span class="small muted">平均利益</span><b>' + yen(done.length ? total / done.length : null) + '</b></div></div>';
  html += '<div class="row" style="margin-bottom:10px"><button class="btn" data-act="newSale">＋ 実績を追加</button></div>';
  html += '<input class="search" type="search" placeholder="商品名・型番・JANで検索" value="' + h(ui.salesQuery) + '" data-input="salesQuery">';
  if (!list.length) return html + '<div class="card">まだ実績がありません。</div>';
  html += '<div class="tablewrap"><table><thead><tr><th>日付</th><th>商品名／型番</th><th class="num">仕入</th><th class="num">売値</th><th class="num">手数料</th><th class="num">送料</th><th class="num">梱包</th><th class="num">他経費</th><th class="num">利益</th></tr></thead><tbody>';
  for (const s of list) {
    const p = saleProfit(s);
    html += '<tr class="clickable" data-act="editSale" data-id="' + h(s.id) + '"><td>' + h((s.date || '').slice(5) || '—') + '</td>'
      + '<td class="key">' + h(s.name || '') + '<div class="small muted">' + h(s.model || '') + ' ' + h(s.costFrom || '') + '→' + h(s.venue || '') + '</div></td>'
      + '<td class="num">' + yen(s.cost) + '</td><td class="num">' + yen(s.soldPrice) + '</td>'
      + '<td class="num">' + yen(saleFee(s)) + (s.feeManual ? '<div class="small muted">手入力</div>' : '') + '</td>'
      + '<td class="num">' + yen(s.shipping) + '</td><td class="num">' + yen(s.pack) + '</td><td class="num">' + yen(s.other) + '</td>'
      + '<td class="num ' + (p == null ? '' : p >= 0 ? 'pos' : 'neg') + '">' + (p == null ? '<span class="muted">未売却</span>' : yen(p)) + '</td></tr>';
  }
  return html + '</tbody></table></div>';
}

function viewSettings() {
  const S = state.settings, R = S.rakuten;
  let bytes = 0; try { bytes = (localStorage.getItem(STORE_KEY) || '').length * 2; } catch (_) {}
  let html = '<h2>設定</h2>';
  html += '<div class="card"><h3 style="margin-top:0">データの保存と引っ越し</h3>'
    + '<p class="small muted">データはこの端末内に保存されています（約' + (bytes / 1024 / 1024).toFixed(2) + 'MB）。機種変更や将来のZimaBoard本店への移行は「書き出し」したJSONを使います。</p>'
    + '<div class="row"><button class="btn" data-act="export">書き出し</button><button class="btn ghost" data-act="import">読み込み</button></div></div>';
  html += '<div class="card"><h3 style="margin-top:0">手数料率（売り先ごと）</h3><div class="grid2">'
    + SELL_TO.map((k) => '<label class="f">' + k + '（%）<input type="number" inputmode="decimal" step="0.1" data-setting="fee:' + k + '" value="' + h(S.feeRates[k]) + '"></label>').join('')
    + '</div><h3>集計</h3><div class="grid2">'
    + '<label class="f">送料の目安（円）<input type="number" inputmode="numeric" data-setting="shippingEstimate" value="' + h(S.shippingEstimate) + '"></label>'
    + '<label class="f">データ不足とする売れた件数（未満）<input type="number" inputmode="numeric" data-setting="minSold" value="' + h(S.minSold) + '"></label></div>'
    + '<label class="chk"><input type="checkbox" data-setting="syncSalesToMarket"' + (S.syncSalesToMarket ? ' checked' : '') + '>売れた実績を相場レコード（出所「自分の実績」）にも自動で反映する</label></div>';
  html += '<div class="card"><h3 style="margin-top:0">楽天市場API（任意・無料）</h3>'
    + '<p class="small muted">入力すると、集計画面を開いた時に型番（無ければ商品名）で楽天市場の新品最安値を取得し、出所「楽天」の参照値として保存します。未入力でも他の機能はすべて使えます。楽天ウェブサービスのアプリ登録で、このアプリを開いているURLを許可サイトに登録してください。</p>'
    + '<label class="f">アプリID（applicationId）<input type="text" autocomplete="off" autocapitalize="off" data-setting="rk:appId" value="' + h(R.appId) + '"></label>'
    + '<label class="f">アクセスキー（accessKey・2026年からの新方式で必須）<input type="text" autocomplete="off" autocapitalize="off" data-setting="rk:accessKey" value="' + h(R.accessKey) + '"></label>'
    + '<label class="f">エンドポイント<input type="url" data-setting="rk:endpoint" value="' + h(R.endpoint) + '"></label>'
    + '<div class="grid2"><label class="f">再取得までの日数<input type="number" inputmode="numeric" data-setting="rk:refreshDays" value="' + h(R.refreshDays) + '"></label>'
    + '<label class="f">除外キーワード<input type="text" data-setting="rk:ngKeyword" value="' + h(R.ngKeyword) + '"></label></div>'
    + '<label class="chk"><input type="checkbox" data-setting="rk:autoFetch"' + (R.autoFetch ? ' checked' : '') + '>集計画面を開いた時に自動で取得する</label>'
    + '<button class="btn small ghost" data-act="rakutenTest">接続テスト</button></div>';
  html += '<div class="card"><h3 style="margin-top:0">読み込めるJSONの形</h3><div class="small muted">'
    + '・データ蔵の「書き出し」ファイル（formatName: "datagura"）… 復元または追加<br>'
    + '・メルコレ／フリマコレ／お試し蔵のJSON … 配列、または records / items / results などの配列を持つオブジェクト。各項目で次の名前を読み取ります：<br>'
    + '商品名 name/title/商品名、型番 model/型番、価格 price/価格、SOLD sold/isSold/status、最初に確認した日 firstSeen、SOLDを確認した日 soldDate、出品者名 seller、出所 source、同じ品リンク sameLink（相手のidか共通の記号）、id<br>'
    + '・取り込み時は商品名＋価格＋日付が完全一致する物を重複として数え、件数を必ず表示します（消しません）。</div></div>';
  html += '<div class="card"><h3 style="margin-top:0">アプリ</h3><p>データ蔵 by Urushihara v' + h(APP_VERSION) + '</p>'
    + '<p class="small muted">外部への課金は一切ありません（有料API・ポイント制なし）。</p>'
    + '<div class="row"><button class="btn small ghost" data-act="showErrors">エラー履歴を表示</button><button class="btn small danger" data-act="wipe">全データ削除</button></div></div>';
  return html;
}

/* ---------- モーダル ---------- */
function openModal(title, body) { $('#modalTitle').textContent = title; $('#modalBody').innerHTML = body; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; pending = null; }
let pending = null; // モーダル内で使う一時データ

/* ---------- 実績フォーム ---------- */
function saleForm(s) {
  s = s || { id: '', date: today(), costFrom: 'メルカリ', venue: 'メルカリ' };
  const opt = (arr, v) => arr.map((x) => '<option' + (x === v ? ' selected' : '') + '>' + x + '</option>').join('');
  const v = (x) => (x == null ? '' : h(x));
  return '<form id="saleForm" data-id="' + h(s.id || '') + '">'
    + '<label class="f">商品名<input name="name" value="' + v(s.name) + '" required></label>'
    + '<div class="grid2"><label class="f">型番<input name="model" value="' + v(s.model) + '" autocapitalize="characters"></label>'
    + '<label class="f">JAN<input name="jan" inputmode="numeric" value="' + v(s.jan) + '"></label></div>'
    + '<div class="grid2"><label class="f">仕入価格<input name="cost" type="number" inputmode="numeric" value="' + v(s.cost) + '"></label>'
    + '<label class="f">仕入先<select name="costFrom">' + opt(BUY_FROM, s.costFrom) + '</select></label>'
    + '<label class="f">売れた価格<input name="soldPrice" type="number" inputmode="numeric" value="' + v(s.soldPrice) + '"></label>'
    + '<label class="f">売り先<select name="venue">' + opt(SELL_TO, s.venue) + '</select></label></div>'
    + '<label class="f">手数料 <span id="feeHint"></span><input name="fee" type="number" inputmode="numeric" value="' + v(s.feeManual ? s.fee : '') + '" placeholder="空欄なら売り先の率で自動計算"></label>'
    + '<div class="grid3"><label class="f">送料<input name="shipping" type="number" inputmode="numeric" value="' + v(s.shipping) + '"></label>'
    + '<label class="f">梱包材料費<input name="pack" type="number" inputmode="numeric" value="' + v(s.pack) + '"></label>'
    + '<label class="f">その他経費<input name="other" type="number" inputmode="numeric" value="' + v(s.other) + '"></label></div>'
    + '<div class="grid2"><label class="f">売れた日<input name="date" type="date" value="' + v(s.date) + '"></label>'
    + '<label class="f">出品日（任意・回転の計算用）<input name="listDate" type="date" value="' + v(s.listDate) + '"></label></div>'
    + '<label class="f">メモ<input name="memo" value="' + v(s.memo) + '"></label>'
    + '<div class="card result-box" id="profitBox"></div>'
    + '<div class="row"><button class="btn" type="submit">保存</button>' + (s.id ? '<button class="btn danger" type="button" data-act="deleteSale" data-id="' + h(s.id) + '">削除</button>' : '') + '</div></form>';
}
function readSaleForm(f) {
  const d = Object.fromEntries(new FormData(f).entries());
  const s = { name: d.name.trim(), model: d.model.trim(), jan: d.jan.trim(), cost: toNum(d.cost), costFrom: d.costFrom, soldPrice: toNum(d.soldPrice), venue: d.venue,
    shipping: toNum(d.shipping), pack: toNum(d.pack), other: toNum(d.other), date: d.date, listDate: d.listDate, memo: d.memo.trim() };
  const fee = toNum(d.fee);
  s.feeManual = fee != null; s.fee = fee;
  return s;
}
function updateProfitBox() {
  const f = $('#saleForm'); if (!f) return;
  const s = readSaleForm(f);
  const rate = state.settings.feeRates[s.venue];
  $('#feeHint').textContent = s.feeManual ? '（手入力で上書き中。空欄にすると自動に戻ります）' : '（自動：' + s.venue + ' ' + rate + '% ＝ ' + yen(autoFee(s.venue, s.soldPrice)) + '）';
  const p = saleProfit(s);
  $('#profitBox').innerHTML = p == null ? '売れた価格を入れると利益を計算します' :
    '利益 <span class="big ' + (p >= 0 ? 'pos' : 'neg') + '">' + yen(p) + '</span><div class="small muted">売値' + yen(s.soldPrice) + ' − 仕入' + yen(s.cost || 0) + ' − 手数料' + yen(saleFee(s)) + ' − 送料' + yen(s.shipping || 0) + ' − 梱包' + yen(s.pack || 0) + ' − 他' + yen(s.other || 0) + '（人件費は含めません）</div>';
}
function syncSaleToMarket(s) {
  const idx = state.market.findIndex((r) => r.linkedSaleId === s.id);
  if (!state.settings.syncSalesToMarket || s.soldPrice == null) { return; }
  const rec = normalizeMarket(Object.assign(idx >= 0 ? state.market[idx] : { id: uid() }, {
    source: '自分の実績', name: s.name, model: s.model, price: s.soldPrice, sold: true,
    firstSeen: s.listDate || '', soldDate: s.date || today(), seller: '自分', channel: s.venue, linkedSaleId: s.id
  }));
  if (idx >= 0) state.market[idx] = rec; else state.market.push(rec);
}

/* ---------- 相場フォーム ---------- */
function marketForm(r) {
  r = r || { id: '', source: 'メルカリ出品中', firstSeen: today() };
  const v = (x) => (x == null ? '' : h(x));
  const linked = r.sameGroup ? state.market.filter((x) => x.sameGroup === r.sameGroup && x.id !== r.id) : [];
  const st = r.id ? recStatus(r) : 'listed';
  return '<form id="marketForm" data-id="' + h(r.id || '') + '">'
    + (r.id ? '<div style="margin-bottom:8px">' + statusTag(st) + '</div>' : '')
    + '<label class="f">出所<select name="source">' + SOURCES.map((x) => '<option' + (x === r.source ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></label>'
    + '<label class="f">商品名<input name="name" value="' + v(r.name) + '"></label>'
    + '<div class="grid2"><label class="f">型番<input name="model" value="' + v(r.model) + '" autocapitalize="characters"></label>'
    + '<label class="f">価格<input name="price" type="number" inputmode="numeric" value="' + v(r.price) + '"></label>'
    + '<label class="f">最初に確認した日<input name="firstSeen" type="date" value="' + v(r.firstSeen) + '"></label>'
    + '<label class="f">SOLDを確認した日<input name="soldDate" type="date" value="' + v(r.soldDate) + '"></label></div>'
    + '<label class="chk"><input type="checkbox" name="sold"' + (r.sold ? ' checked' : '') + '>SOLD（売れた）</label>'
    + '<label class="f">出品者名<input name="seller" value="' + v(r.seller) + '"></label>'
    + '<label class="f">URL（任意）<input name="url" type="url" value="' + v(r.url) + '"></label>'
    + (r.id ? '<h3>同じ品リンク</h3>' + (linked.length ? '<div class="list">' + linked.map((x) => '<div class="item"><div class="row"><span>' + h(x.source) + '　' + h(x.name) + '　' + yen(x.price) + ' ' + statusTag(recStatus(x)) + '</span><span class="spacer"></span><button type="button" class="btn small ghost" data-act="unlink" data-id="' + h(x.id) + '" data-back="' + h(r.id) + '">解除</button></div></div>').join('') + '</div>' : '<p class="small muted">紐付けはありません。</p>')
      + '<button type="button" class="btn small ghost" data-act="pickLink" data-id="' + h(r.id) + '">他のレコードと紐付ける</button>' : '<p class="small muted">同じ品リンクは保存後に設定できます。</p>')
    + '<div class="row" style="margin-top:12px"><button class="btn" type="submit">保存</button>' + (r.id ? '<button class="btn danger" type="button" data-act="deleteMarket" data-id="' + h(r.id) + '">削除</button>' : '') + '</div></form>';
}
function pickLinkView(id, q) {
  const me = state.market.find((r) => r.id === id);
  const key = recKey(me);
  q = normName(q || '');
  let cands = state.market.filter((r) => r.id !== id && (!me.sameGroup || r.sameGroup !== me.sameGroup));
  if (q) cands = cands.filter((r) => normName((r.name || '') + ' ' + (r.model || '') + ' ' + (r.seller || '')).includes(q));
  cands.sort((a, b) => (recKey(b) === key) - (recKey(a) === key));
  return '<p class="small">「' + h(me.name) + '」と同じ品のレコードを選んでください（同じ型番を先に表示）。</p>'
    + '<input class="search" type="search" id="pickQuery" data-id="' + h(id) + '" placeholder="検索" value="' + h(q) + '">'
    + '<div class="list">' + cands.slice(0, 60).map((r) => '<div class="item"><div class="row"><span><span class="tag">' + h(r.source) + '</span> ' + h(r.name) + '　' + yen(r.price) + '<div class="meta">' + h(r.model || '') + ' ' + h(r.seller || '') + ' ' + h(r.firstSeen || '') + '</div></span><span class="spacer"></span><button class="btn small" data-act="doLink" data-a="' + h(id) + '" data-b="' + h(r.id) + '">紐付け</button></div></div>').join('') + '</div>';
}

/* ---------- 詳細 ---------- */
function detailView(key) {
  const row = computeSummary().find((r) => r.key === key);
  if (!row) return '<p>データがありません。</p>';
  const gsm = groupSoldMap();
  const recs = state.market.filter((r) => recKey(r) === key).sort((a, b) => (TRUST_ORDER[b.source] || 0) - (TRUST_ORDER[a.source] || 0) || (b.soldDate || b.firstSeen || '').localeCompare(a.soldDate || a.firstSeen || ''));
  const notes = state.aiNotes.filter((n) => n.key === key).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const S = state.settings;
  let html = (row.insufficient ? '<p><span class="tag warn">データ不足</span> 売れた件数が' + h(S.minSold) + '件未満です。数字は参考程度に見てください。</p>' : '')
    + '<div class="stat">'
    + '<div><span class="small muted">売れた件数</span><b>' + row.soldCount + '</b></div>'
    + '<div><span class="small muted">売れた平均</span><b>' + yen(row.soldAvg) + '</b></div>'
    + '<div><span class="small muted">売れた中央値</span><b>' + yen(row.soldMedian) + '</b></div>'
    + '<div><span class="small muted">回転（' + row.rotationN + '件）</span><b>' + (row.rotationDays == null ? '—' : row.rotationDays.toFixed(1) + '日') + '</b></div>'
    + '<div><span class="small muted">現在出品中</span><b>' + row.listingCount + '</b></div>'
    + '<div><span class="small muted">取り下げ</span><b>' + row.withdrawnCount + '</b></div>'
    + '<div><span class="small muted">買い側相場（' + row.buyN + '件）</span><b>' + yen(row.buyMedian) + '</b></div>'
    + '<div><span class="small muted">売り側相場（' + row.sellN + '件）</span><b>' + yen(row.sellMedian) + '</b></div>'
    + '<div><span class="small muted">差額の目安</span><b class="' + (row.diff == null ? '' : row.diff >= 0 ? 'pos' : 'neg') + '">' + yen(row.diff) + '</b></div>'
    + '<div><span class="small muted">仮想の実績 中央値（' + row.virtualN + '件）</span><b>' + yen(row.virtualMedian) + '</b></div>'
    + '<div><span class="small muted">楽天 新品最安</span><b>' + yen(row.rakutenPrice) + '</b></div>'
    + '</div>'
    + '<p class="small muted">信頼の優先順位：自分の実績 ＞ 仮想の実績 ＞ AI回答。売れた件数・平均・中央値は実際に売れた記録（メルカリ・ヤフーフリマ・自分の実績）だけで計算し、仮想の実績・AI回答・楽天は参考として別に表示しています。</p>'
    + '<div class="row"><button class="btn" data-act="ai" data-key="' + h(key) + '">AI</button>'
    + (S.rakuten.appId && S.rakuten.accessKey ? '<button class="btn ghost" data-act="rakutenOne" data-key="' + h(key) + '">楽天最安値を取得</button>' : '') + '</div>';
  html += '<h3>AI判断の記録</h3>' + (notes.length ? '<div class="list">' + notes.map((n) => '<div class="item"><div class="row"><b>' + h(n.date) + '</b>　上限 ' + yen(n.maxBuy) + '　売値 ' + yen(n.sellPrice) + '<span class="spacer"></span><button class="btn small ghost" data-act="delNote" data-id="' + h(n.id) + '" data-key="' + h(key) + '">削除</button></div><div class="meta" style="white-space:pre-wrap">' + h(n.reason || '') + '</div></div>').join('') + '</div>' : '<p class="small muted">まだありません。</p>');
  html += '<h3>レコード（' + recs.length + '件）</h3><div class="list">' + recs.map((r) => '<div class="item" data-act="editMarket" data-id="' + h(r.id) + '"><div class="row"><span><span class="tag">' + h(r.source) + '</span> ' + statusTag(recStatus(r, gsm)) + '</span><span class="spacer"></span><b>' + yen(r.price) + '</b></div><div class="meta">' + h(r.name) + '　' + h(r.firstSeen || '—') + (r.soldDate ? ' → ' + h(r.soldDate) : '') + '</div></div>').join('') + '</div>';
  return html;
}

/* ---------- AI ---------- */
function buildPrompt(row) {
  const S = state.settings;
  const L = [];
  L.push('あなたはせどり（中古品の仕入れと転売）の判断アドバイザーです。次の相場データをもとに、この商品の「仕入れ金額の上限」と「販売金額」を判断してください。');
  L.push('');
  L.push('【商品】' + (row.model ? '型番: ' + row.model + ' ／ ' : '') + '商品名: ' + (row.name || row.label));
  L.push('【集計データ（データ蔵 ' + today() + ' 時点）】');
  L.push('・売れた価格の平均: ' + yen(row.soldAvg));
  L.push('・売れた価格の中央値: ' + yen(row.soldMedian));
  L.push('・売れた件数: ' + row.soldCount + '件' + (row.insufficient ? '（' + S.minSold + '件未満のためデータ不足）' : ''));
  L.push('・回転（出品中として確認されてからSOLDまでの平均日数）: ' + (row.rotationDays == null ? '不明' : row.rotationDays.toFixed(1) + '日（' + row.rotationN + '件で計算）'));
  L.push('・現在も出品中の件数: ' + row.listingCount + '件');
  L.push('・買い側の相場（ヤフーフリマとメルカリ仕入れの中央値）: ' + yen(row.buyMedian) + '（' + row.buyN + '件）');
  L.push('・売り側の相場（メルカリで売れた価格の中央値）: ' + yen(row.sellMedian) + '（' + row.sellN + '件）');
  L.push('・差額の目安（売り側中央値 − 買い側中央値 − メルカリ手数料' + S.feeRates['メルカリ'] + '% − 送料の目安' + yen(S.shippingEstimate) + '）: ' + yen(row.diff));
  if (row.virtualN) L.push('・参考: 仮想販売（お試し）の売れた価格の中央値: ' + yen(row.virtualMedian) + '（' + row.virtualN + '件）');
  if (row.rakutenPrice != null) L.push('・参考: 楽天市場の新品最安値: ' + yen(row.rakutenPrice));
  if (row.latestNote) L.push('・前回のAI判断（' + row.latestNote.date + '）: 仕入れ上限' + yen(row.latestNote.maxBuy) + ' ／ 売値' + yen(row.latestNote.sellPrice));
  L.push('');
  L.push('【前提】売り先はメルカリ（販売手数料' + S.feeRates['メルカリ'] + '%）、送料の目安は' + yen(S.shippingEstimate) + '。人件費は含めません。データの信頼度は「自分の実績 ＞ 仮想の実績 ＞ AI回答」の順です。');
  L.push('');
  L.push('次の形式だけで、簡潔に答えてください。');
  L.push('仕入れ上限: ○○円');
  L.push('売値: ○○円');
  L.push('理由: （1〜3行）');
  return L.join('\n');
}
function copyText(text) {
  // ユーザー操作の中で同期的にコピーを試み、だめなら Clipboard API
  let ok = false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.top = '-1000px'; ta.style.fontSize = '16px';
    document.body.appendChild(ta);
    ta.select(); ta.setSelectionRange(0, text.length);
    ok = document.execCommand('copy');
    document.body.removeChild(ta);
  } catch (_) { ok = false; }
  if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => true);
  }
  return Promise.resolve(ok);
}
function parseAiAnswer(t) {
  const s = String(t || '').normalize('NFKC');
  const num = (re) => { const m = s.match(re); return m ? toNum(m[1]) : null; };
  const maxBuy = num(/仕入れ?(?:金額)?(?:の)?上限\s*[:：は]?\s*[¥￥]?\s*([\d,，]+)/);
  const sellPrice = num(/(?:売値|販売(?:金額|価格))\s*[:：は]?\s*[¥￥]?\s*([\d,，]+)/);
  const m = s.match(/理由\s*[:：]?\s*([\s\S]*)$/);
  return { maxBuy, sellPrice, reason: m ? m[1].trim() : '' };
}
function openAi(key, fromClick) {
  const row = computeSummary().find((r) => r.key === key);
  if (!row) return;
  const prompt = buildPrompt(row);
  pending = { key, label: row.label, model: row.model, name: row.name };
  let copied = null;
  if (fromClick) {
    copied = copyText(prompt);
    try { window.open(MUSE_URL, '_blank', 'noopener'); } catch (e) { showError(e, 'Museを開く'); }
  }
  openModal('AI：' + row.label,
    '<p class="small" id="copyState">質問文をクリップボードにコピーしました。Museに貼り付けて質問し、回答をこの下に貼ってください。</p>'
    + '<pre class="prompt">' + h(prompt) + '</pre>'
    + '<div class="row"><button class="btn small ghost" data-act="aiCopy" data-key="' + h(key) + '">もう一度コピー</button><a class="btn small ghost" href="' + MUSE_URL + '" target="_blank" rel="noopener">Museを開く</a></div>'
    + '<h3>回答を貼る</h3><textarea id="aiAnswer" placeholder="仕入れ上限: ○○円&#10;売値: ○○円&#10;理由: ..."></textarea>'
    + '<div class="grid2"><label class="f">仕入れ上限（円）<input id="aiMax" type="number" inputmode="numeric"></label><label class="f">売値（円）<input id="aiSell" type="number" inputmode="numeric"></label></div>'
    + '<label class="f">理由<textarea id="aiReason" style="min-height:70px"></textarea></label>'
    + '<label class="f">日付<input id="aiDate" type="date" value="' + today() + '"></label>'
    + '<label class="chk"><input type="checkbox" id="aiToMarket" checked>売値を相場レコード（出所「AI回答」）にも保存する</label>'
    + '<button class="btn" data-act="aiSave">この型番の記録として保存</button>');
  if (copied) copied.then((ok) => { if (!ok) $('#copyState') && ($('#copyState').textContent = '自動コピーできませんでした。下の質問文を長押しでコピーするか「もう一度コピー」を押してください。'); })
    .catch((e) => { showError(e, 'クリップボードへのコピー'); });
}

/* ---------- 楽天 ---------- */
function rakutenUrl(keyword, callback) {
  const R = state.settings.rakuten;
  const p = new URLSearchParams({ applicationId: R.appId.trim(), accessKey: R.accessKey.trim(), keyword, sort: '+itemPrice', hits: '10', formatVersion: '2', availability: '1' });
  if (R.ngKeyword && R.ngKeyword.trim()) p.set('NGKeyword', R.ngKeyword.trim());
  if (callback) { p.set('format', 'json'); p.set('callback', callback); }
  return (R.endpoint || RAKUTEN_DEFAULT_ENDPOINT).trim() + '?' + p.toString();
}
function jsonp(url, cbName) {
  return new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    const timer = setTimeout(() => { cleanup(); reject(makeError('楽天API（JSONP）が20秒以内に応答しませんでした', 'URL: ' + maskUrl(url))); }, 20000);
    function cleanup() { clearTimeout(timer); delete window[cbName]; sc.remove(); }
    window[cbName] = (data) => { cleanup(); resolve(data); };
    sc.onerror = () => { cleanup(); reject(makeError('楽天API（JSONP）の読み込みに失敗しました', 'URL: ' + maskUrl(url) + '\nアプリID・アクセスキー・許可サイト（このアプリのURL）の登録を確認してください。')); };
    sc.src = url;
    document.head.appendChild(sc);
  });
}
function maskUrl(u) { return String(u).replace(/(accessKey=)[^&]+/, '$1***'); }
async function rakutenSearch(keyword) {
  const url = rakutenUrl(keyword);
  let data;
  try {
    const res = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit' });
    const text = await res.text();
    if (!res.ok) throw makeError('楽天APIがエラーを返しました（HTTP ' + res.status + ' ' + res.statusText + '）', 'URL: ' + maskUrl(url) + '\n応答本文:\n' + text);
    try { data = JSON.parse(text); } catch (e) { throw makeError('楽天APIの応答をJSONとして読めませんでした: ' + e.message, '応答本文:\n' + text); }
  } catch (e) {
    if (e && e.detail) throw e; // HTTPエラーは全文のまま
    // CORS などで fetch 自体が失敗した場合は JSONP で再試行
    const cb = 'dgRakuten_' + Date.now().toString(36);
    try { data = await jsonp(rakutenUrl(keyword, cb), cb); }
    catch (e2) { e2.detail = (e2.detail || '') + '\n\n最初の通信（fetch）のエラー:\n' + errToText(e); throw e2; }
  }
  if (data && data.error) throw makeError('楽天APIエラー: ' + data.error, JSON.stringify(data, null, 2));
  const items = (data && (data.items || data.Items)) || [];
  const list = items.map((it) => it.item || it.Item || it).filter((it) => it && it.itemPrice != null);
  list.sort((a, b) => a.itemPrice - b.itemPrice);
  return { item: list[0] || null, raw: data };
}
async function rakutenFetchFor(row) {
  const keyword = (row.model || row.name || '').slice(0, 60);
  if (!keyword) return null;
  const { item } = await rakutenSearch(keyword);
  state.rakutenChecks[row.key] = { date: today(), found: !!item };
  if (item) {
    const d = today();
    const existing = state.market.find((r) => r.source === '楽天' && recKey(r) === row.key && r.firstSeen === d);
    const rec = normalizeMarket(Object.assign(existing || { id: uid() }, {
      source: '楽天', name: row.model ? (row.name || item.itemName) : row.name, model: row.model || '',
      price: toNum(item.itemPrice), sold: false, firstSeen: d, soldDate: '', seller: item.shopName || '', url: item.itemUrl || '', rakutenItemName: item.itemName || ''
    }));
    if (!existing) state.market.push(rec);
  }
  save();
  return item;
}
let rakutenRunning = false;
async function runRakutenQueue(rows, label) {
  if (rakutenRunning) return;
  rakutenRunning = true;
  const banner = $('#updateBanner');
  let done = 0, found = 0;
  try {
    for (const row of rows) {
      banner.textContent = (label || '楽天最安値を取得中') + '… ' + (done + 1) + '/' + rows.length + '　' + row.label;
      banner.classList.remove('hidden');
      const it = await rakutenFetchFor(row);
      done++; if (it) found++;
      await new Promise((r) => setTimeout(r, 1200));
    }
    banner.textContent = '楽天の取得が終わりました：' + done + '件中 ' + found + '件で新品価格が見つかりました';
    setTimeout(() => banner.classList.add('hidden'), 5000);
  } catch (e) {
    banner.classList.add('hidden');
    showError(e, '楽天市場APIの取得（' + done + '件目まで成功）');
  } finally {
    rakutenRunning = false;
    if (currentTab === 'summary') render();
  }
}
let autoRakutenDone = false;
function maybeAutoRakuten() {
  const R = state.settings.rakuten;
  if (autoRakutenDone || rakutenRunning || !R.autoFetch || !R.appId || !R.accessKey || !navigator.onLine) return;
  autoRakutenDone = true; // 画面を開くたびに何度も走らないよう、起動1回につき1回
  const days = toNum(R.refreshDays) || 7;
  const rows = computeSummary().filter((r) => {
    const c = state.rakutenChecks[r.key];
    return !c || (daysBetween(c.date, today()) ?? 999) >= days;
  }).slice(0, 15);
  if (rows.length) setTimeout(() => runRakutenQueue(rows, '楽天最安値を自動取得中'), 800);
}

/* ---------- 取り込み ---------- */
const FIELD = {
  name: ['name', 'title', 'itemname', 'productname', 'item_name', '商品名'],
  model: ['model', 'modelnumber', 'model_no', 'modelno', 'partnumber', '型番'],
  price: ['price', 'soldprice', 'expectedprice', 'sold_price', 'itemprice', 'saleprice', 'amount', '価格', '売れた価格', '販売価格'],
  sold: ['sold', 'outcome', 'issold', 'is_sold', 'soldout', 'sold_out', 'status', 'state', 'soldかどうか', '状態'],
  firstSeen: ['firstseen', 'first_seen', 'firstseenat', 'firstcheckedat', 'first_checked', '最初に確認した日', 'purchasedat', 'listedat', 'listed_at', 'createdat', 'created_at', 'date', '日付'],
  soldDate: ['solddate', 'sold_date', 'soldat', 'sold_at', 'soldconfirmedat', 'soldcheckedat', 'soldを確認した日', 'sold確認日'],
  seller: ['seller', 'sellername', 'seller_name', '出品者名', '出品者'],
  url: ['url', 'link', 'itemurl', 'item_url'],
  source: ['source', '出所', 'platform', 'site'],
  sameLink: ['samelink', 'sameitemlink', 'same_link', 'samegroup', 'linkid', 'linkedids', '同じ品リンク'],
  id: ['id', 'itemid', 'item_id', 'uid']
};
function pick(raw, names) {
  const keys = Object.keys(raw);
  for (const n of names) {
    const k = keys.find((x) => x.toLowerCase() === n);
    if (k != null && raw[k] !== '' && raw[k] != null) return raw[k];
  }
  return undefined;
}
function soldFrom(v) {
  if (v === undefined) return undefined;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = String(v).toLowerCase();
  if (/unsold|not.?sold|売れず|売れなかった/.test(s)) return false;
  if (/sold|売|済|true|^1$|yes|trading|取引/.test(s)) return true;
  if (/on_sale|onsale|selling|出品中|販売中|false|^0$|no|listed|active/.test(s)) return false;
  return undefined;
}
function sourceFrom(v, sold) {
  if (v == null) return null;
  const s = String(v).normalize('NFKC').toLowerCase();
  if (SOURCES.includes(String(v))) return String(v) === 'メルカリ出品中' && sold ? 'メルカリ売れた' : String(v);
  if (/仮想|お試し|otameshi|virtual/.test(s)) return '仮想の実績';
  if (/自分|own|self|mine/.test(s)) return '自分の実績';
  if (/^ai|ai回答|muse/.test(s)) return 'AI回答';
  if (/楽天|rakuten/.test(s)) return '楽天';
  if (/ヤフー|yahoo|paypay|フリマコレ/.test(s)) return 'ヤフーフリマ';
  if (/メルカリ|mercari|メルコレ/.test(s)) return sold ? 'メルカリ売れた' : 'メルカリ出品中';
  return null;
}
function extractArray(obj) {
  if (Array.isArray(obj)) return obj;
  if (!obj || typeof obj !== 'object') return [];
  for (const k of ['records', 'items', 'results', 'result', 'data', 'listings', 'products', 'sales', 'sold', '結果', 'レコード']) {
    if (Array.isArray(obj[k])) return obj[k];
    if (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) { const a = extractArray(obj[k]); if (a.length) return a; }
  }
  for (const k of Object.keys(obj)) if (Array.isArray(obj[k]) && obj[k].some((x) => x && typeof x === 'object')) return obj[k];
  return [];
}
function detectKind(obj, fileName) {
  const app = obj && !Array.isArray(obj) ? String(obj.app || '').toLowerCase() : '';
  if (app === 'mercolle' || app === 'メルコレ') return 'mercolle';
  if (app === 'furimacolle' || app === 'フリマコレ') return 'furimacolle';
  if (app === 'お試し蔵' || (obj && obj.virtual === true)) return 'otameshi';
  const s = (fileName + ' ' + (obj && !Array.isArray(obj) ? JSON.stringify([obj.app, obj.appName, obj.source, obj.generator, obj.tool, obj.type]) : '')).normalize('NFKC').toLowerCase();
  if (/お試し|otameshi|仮想/.test(s)) return 'otameshi';
  if (/フリマコレ|furimacolle|furimakore|yahoo|paypay/.test(s)) return 'furimacolle';
  if (/メルコレ|mercolle|merukore|mercari/.test(s)) return 'mercolle';
  return 'auto';
}
// メルコレ形式：同じ出品（listingId）の観測が撮影ごとに並ぶので、1出品＝1レコードにまとめる
function collapseObservations(arr) {
  if (!arr.some((x) => x && x.listingId)) return arr;
  const groups = new Map();
  for (const it of arr) {
    if (!it || typeof it !== 'object') continue;
    const k = it.listingId || it.id;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(it);
  }
  const out = [];
  for (const [k, obs] of groups) {
    obs.sort((a, b) => String(a.capturedAt || '').localeCompare(String(b.capturedAt || '')));
    const first = obs[0], last = obs[obs.length - 1];
    const firstSold = obs.find((o) => o.sold);
    const win = obs.map((o) => o.soldWindow).filter((w) => w && w.to).pop();
    const fs = obs.map((o) => o.firstSeen || o.capturedAt).filter(Boolean).sort()[0] || '';
    out.push({
      id: k, name: last.name, price: last.price, sold: !!last.sold || !!firstSold,
      firstSeen: fs, soldDate: win ? win.to : (firstSold ? firstSold.capturedAt : ''),
      soldOnFirstSight: !!(firstSold && first.sold && !win), gone: !!(last.gone && !last.sold),
      searchWord: last.label || '', observations: obs.length
    });
  }
  return out;
}
function dupKey(r) { return normName(r.name) + '|' + (r.price == null ? '' : Number(r.price)) + '|' + (r.soldDate || r.firstSeen || ''); }
function mapImport(arr, kind, fallbackSource, labelAsModel) {
  const out = [], skipped = [];
  arr = collapseObservations(arr);
  arr.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') { skipped.push({ i, reason: 'データの形が違います', raw }); return; }
    const sold0 = soldFrom(pick(raw, FIELD.sold));
    let soldDate = normDate(pick(raw, FIELD.soldDate));
    let sold = sold0 !== undefined ? sold0 : (soldDate ? true : (kind === 'otameshi'));
    let source;
    if (kind === 'otameshi') source = '仮想の実績';
    else source = sourceFrom(pick(raw, FIELD.source), sold) || (kind === 'mercolle' ? (sold ? 'メルカリ売れた' : 'メルカリ出品中') : kind === 'furimacolle' ? 'ヤフーフリマ' : fallbackSource);
    if (source === 'メルカリ出品中' && sold) source = 'メルカリ売れた';
    const rec = {
      id: uid(), source, name: String(pick(raw, FIELD.name) ?? '').trim(), model: String(pick(raw, FIELD.model) ?? '').trim(),
      price: toNum(pick(raw, FIELD.price)), sold, firstSeen: normDate(pick(raw, FIELD.firstSeen)), soldDate,
      seller: String(pick(raw, FIELD.seller) ?? '').trim(), url: String(pick(raw, FIELD.url) ?? '').trim(), sameGroup: '',
      extId: pick(raw, FIELD.id) != null ? String(pick(raw, FIELD.id)) : '', importedAt: today()
    };
    if (kind === 'otameshi' && !sold && !rec.price) rec.price = toNum(raw.expectedPrice);
    if (raw.soldOnFirstSight) rec.soldOnFirstSight = true;
    if (raw.gone) rec.gone = true;
    if (raw.searchWord) { rec.searchWord = String(raw.searchWord); if (labelAsModel && !rec.model) rec.model = rec.searchWord; }
    if (raw.daysToSell != null) rec.daysToSell = toNum(raw.daysToSell);
    rec.extApp = kind;
    const sl = pick(raw, FIELD.sameLink);
    rec._links = sl == null ? [] : (Array.isArray(sl) ? sl : [sl]).map(String).filter(Boolean);
    if (!rec.name && !rec.model) { skipped.push({ i, reason: '商品名も型番もありません', raw }); return; }
    if (rec.price == null || rec.price <= 0) { skipped.push({ i, reason: '価格が読み取れません（または0円）', raw }); return; }
    out.push(normalizeMarket(rec));
  });
  return { recs: out, skipped };
}
function planImport(recs) {
  const seen = new Set(state.market.map(dupKey));
  const byExt = new Map();
  for (const r of state.market) if (r.extId) byExt.set((r.extApp || '') + '|' + r.extId, r);
  const fresh = [], dups = [], updates = [];
  for (const r of recs) {
    const ex = r.extId ? byExt.get(r.extApp + '|' + r.extId) : null;
    if (ex) {
      // 同じ出品の続報（前回は出品中→今回SOLD など）は「更新」として数える
      const changed = ex.sold !== r.sold || ex.soldDate !== r.soldDate || ex.price !== r.price || ex.firstSeen !== r.firstSeen || !!ex.gone !== !!r.gone;
      if (changed) updates.push({ target: ex, rec: r }); else dups.push(r);
      continue;
    }
    const k = dupKey(r);
    if (seen.has(k)) dups.push(r); else { seen.add(k); fresh.push(r); }
  }
  return { fresh, dups, updates };
}
function applyLinks(fresh) {
  const all = state.market;
  for (const r of fresh) {
    for (const t of r._links || []) {
      const target = all.find((x) => x !== r && (x.extId === t || x.id === t));
      if (target) linkRecords(r.id, target.id);
      else {
        const tok = 'L:' + t;
        const other = all.find((x) => x !== r && x.sameGroup === tok);
        if (other) linkRecords(r.id, other.id); else if (!r.sameGroup) r.sameGroup = tok;
      }
    }
    delete r._links;
  }
  // 先に取り込まれたレコードが、このレコードのidを同じ品リンクとして指していた場合
  for (const r of fresh) {
    if (!r.extId) continue;
    const other = all.find((x) => x !== r && x.sameGroup === 'L:' + r.extId);
    if (other) linkRecords(r.id, other.id);
  }
}
function importPreviewHtml(p) {
  const { fresh, dups, skipped, fileName, kindLabel } = p;
  return '<div class="result-box"><div>ファイル：' + h(fileName) + '</div><div>種類：' + h(kindLabel) + '</div>'
    + '<div class="big">新規 ' + fresh.length + '件・重複 ' + dups.length + '件</div>'
    + (p.updates.length ? '<div>更新 ' + p.updates.length + '件（取り込み済みの出品の続報：SOLDになった等）</div>' : '')
    + (skipped.length ? '<div class="neg">取り込めない ' + skipped.length + '件（下に理由）</div>' : '') + '</div>'
    + '<p class="small muted">重複（商品名＋価格＋日付が既存レコードと完全一致）は追加しません。既存のデータは消しません。</p>'
    + (fresh.length ? '<details><summary>新規の内訳</summary><div class="small">' + countBy(fresh, 'source') + '</div></details>' : '')
    + (dups.length ? '<details><summary>重複の一覧（' + dups.length + '件）</summary><div class="small">' + dups.slice(0, 200).map((r) => h(r.name) + '　' + yen(r.price) + '　' + h(r.soldDate || r.firstSeen || '日付なし')).join('<br>') + (dups.length > 200 ? '<br>…ほか' + (dups.length - 200) + '件' : '') + '</div></details>' : '')
    + (skipped.length ? '<details open><summary>取り込めない行（' + skipped.length + '件）</summary><pre class="prompt">' + h(skipped.map((s) => (s.i + 1) + '行目: ' + s.reason + '\n' + JSON.stringify(s.raw)).join('\n\n')) + '</pre></details>' : '')
    + '<div class="row" style="margin-top:12px"><button class="btn" data-act="importCommit"' + (fresh.length || p.updates.length ? '' : ' disabled') + '>取り込む</button><button class="btn ghost" data-act="closeModal">やめる</button></div>';
}
function countBy(arr, k) { const m = {}; arr.forEach((r) => { m[r[k]] = (m[r[k]] || 0) + 1; }); return Object.entries(m).map(([a, b]) => h(a) + ' ' + b + '件').join('　'); }
const KIND_LABEL = { auto: '自動判定', mercolle: 'メルコレ', furimacolle: 'フリマコレ', otameshi: 'お試し蔵（仮想の実績）', generic: '汎用' };

async function handleFiles(files) {
  for (const file of files) {
    let text, obj;
    try { text = await file.text(); }
    catch (e) { showError(e, 'ファイルを開く: ' + file.name); continue; }
    try { obj = JSON.parse(text.replace(/^\uFEFF/, '')); }
    catch (e) { showError(makeError('JSONとして読めませんでした: ' + e.message, 'ファイル: ' + file.name + '\n先頭500文字:\n' + text.slice(0, 500)), '読み込み'); continue; }
    if (obj && obj.formatName === FORMAT_NAME) { askRestore(obj, file.name); return; }
    askRecordImport(obj, file.name);
    return; // 1件ずつ確認する
  }
}
function askRecordImport(obj, fileName) {
  const kind = detectKind(obj, fileName);
  pending = { obj, fileName };
  openModal('相場データの読み込み',
    '<p>ファイル：' + h(fileName) + '（' + extractArray(obj).length + '行）</p>'
    + '<label class="f">取り込み元<select id="impKind">' + ['auto', 'mercolle', 'furimacolle', 'otameshi'].map((k) => '<option value="' + k + '"' + (k === kind ? ' selected' : '') + '>' + KIND_LABEL[k] + '</option>').join('') + '</select></label>'
    + '<label class="f">出所が書かれていない行の出所<select id="impSource">' + SOURCES.map((s) => '<option>' + s + '</option>').join('') + '</select></label>'
    + '<label class="chk"><input type="checkbox" id="impLabelAsModel" checked>型番が無い行は、取り込み時の検索ワードを型番として使う（メルコレ）</label>'
    + '<p class="small muted">お試し蔵を選ぶと、すべて出所「仮想の実績」として区別して保存します。</p>'
    + '<button class="btn" data-act="importPreview">件数を確認する</button>');
}
function askRestore(obj, fileName) {
  pending = { backup: obj, fileName };
  const c = (k) => (Array.isArray(obj[k]) ? obj[k].length : (k === 'sales' && Array.isArray(obj.records) ? obj.records.length : 0));
  openModal('データ蔵ファイルの読み込み',
    '<p>ファイル：' + h(fileName) + '<br>書き出し日時：' + h(obj.exportedAt || '不明') + '（v' + h(obj.appVersion || '?') + '）</p>'
    + '<p>実績 ' + c('sales') + '件・相場レコード ' + c('market') + '件・判断記録 ' + c('aiNotes') + '件・設定</p>'
    + '<div class="row"><button class="btn" data-act="restoreMerge">今のデータに追加</button><button class="btn danger" data-act="restoreReplace">今のデータと置き換え</button></div>'
    + '<p class="small muted">「追加」は重複を数えて新規だけ足します（設定は変えません）。「置き換え」は設定も含めて丸ごと復元します。</p>');
}
function restoreMerge(obj) {
  const inc = normalizeState(obj);
  const res = {};
  const ids = new Set(state.sales.map((s) => s.id));
  const sKey = (s) => normName(s.name) + '|' + s.cost + '|' + s.soldPrice + '|' + s.date;
  const sKeys = new Set(state.sales.map(sKey));
  res.sales = [0, 0];
  for (const s of inc.sales) { if (ids.has(s.id) || sKeys.has(sKey(s))) res.sales[1]++; else { state.sales.push(s); ids.add(s.id); sKeys.add(sKey(s)); res.sales[0]++; } }
  const mids = new Set(state.market.map((r) => r.id));
  const mk = new Set(state.market.map(dupKey));
  res.market = [0, 0];
  for (const r of inc.market) { if (mids.has(r.id) || mk.has(dupKey(r))) res.market[1]++; else { state.market.push(r); mids.add(r.id); mk.add(dupKey(r)); res.market[0]++; } }
  const nids = new Set(state.aiNotes.map((n) => n.id));
  res.aiNotes = [0, 0];
  for (const n of inc.aiNotes) { if (nids.has(n.id)) res.aiNotes[1]++; else { state.aiNotes.push(n); res.aiNotes[0]++; } }
  save();
  return res;
}

/* ---------- 書き出し ---------- */
function exportData() {
  const now = new Date();
  const data = Object.assign({ formatName: FORMAT_NAME, formatVersion: FORMAT_VERSION, appVersion: APP_VERSION, exportedAt: now.toISOString() }, {
    note: 'records＝売買実績（cost仕入価格/costFrom仕入先/soldPrice売れた価格/venue売り先/fee手数料/shipping送料/pack梱包材料費/other他経費/profit利益, 円）。market＝相場レコード。aiNotes＝AI判断の記録。',
    settings: state.settings, records: state.sales.map((s) => Object.assign({}, s, { fee: saleFee(s), profit: saleProfit(s) })), market: state.market, aiNotes: state.aiNotes, rakutenChecks: state.rakutenChecks
  });
  const json = JSON.stringify(data, null, 2);
  const name = 'datagura-' + fmtDate(now).replace(/-/g, '') + '-' + pad(now.getHours()) + pad(now.getMinutes()) + '.json';
  const blob = new Blob([json], { type: 'application/json' });
  try {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
      navigator.share({ files: [file], title: name }).catch((e) => { if (e && e.name !== 'AbortError') { showError(e, '書き出し（共有）'); downloadBlob(blob, name); } });
      return;
    }
  } catch (e) { /* 共有できない環境はダウンロードへ */ }
  downloadBlob(blob, name);
}
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/* ---------- 更新（バージョン） ---------- */
let swReg = null;
function cmpVer(a, b) { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; }
async function fetchLatestVersion() {
  const res = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
  const text = await res.text();
  if (!res.ok) throw makeError('version.json を取得できませんでした（HTTP ' + res.status + '）', text);
  try { return JSON.parse(text); } catch (e) { throw makeError('version.json が壊れています: ' + e.message, text); }
}
function showUpdateBanner(v) {
  const b = $('#updateBanner');
  b.innerHTML = '新しいバージョン v' + h(v) + ' があります。右上の「更新」を押してください。';
  b.classList.remove('hidden');
}
async function checkForUpdateQuiet() {
  try {
    const info = await fetchLatestVersion();
    if (cmpVer(info.version, APP_VERSION) > 0) showUpdateBanner(info.version);
  } catch (_) { /* オフライン時などは黙って次回へ（手動の「更新」ではエラー全文を表示） */ }
}
function waitInstalled(worker, ms) {
  return new Promise((resolve) => {
    if (!worker) return resolve(false);
    if (worker.state === 'installed' || worker.state === 'activated') return resolve(true);
    const t = setTimeout(() => resolve(false), ms);
    worker.addEventListener('statechange', () => { if (worker.state === 'installed' || worker.state === 'activated') { clearTimeout(t); resolve(true); } if (worker.state === 'redundant') { clearTimeout(t); resolve(false); } });
  });
}
async function doUpdate() {
  const btn = $('#btnUpdate');
  btn.disabled = true; btn.textContent = '確認中…';
  try {
    const info = await fetchLatestVersion();
    const newer = cmpVer(info.version, APP_VERSION) > 0;
    if (swReg) {
      await swReg.update();
      let w = swReg.waiting || swReg.installing;
      if (!w && newer) { await new Promise((r) => setTimeout(r, 1500)); w = swReg.waiting || swReg.installing; }
      if (w) {
        btn.textContent = '更新中…';
        await waitInstalled(w, 20000);
        if (swReg.waiting) {
          let reloaded = false;
          navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
          swReg.waiting.postMessage({ type: 'SKIP_WAITING' });
          setTimeout(() => { if (!reloaded) { reloaded = true; location.reload(); } }, 4000);
          return;
        }
      }
    }
    if (newer) {
      // Service Worker が使えない／入れ替わらない場合はキャッシュを消して読み直す
      if (window.caches) { const ks = await caches.keys(); await Promise.all(ks.filter((k) => k.startsWith('datagura-')).map((k) => caches.delete(k))); }
      location.reload();
      return;
    }
    openModal('更新', '<p>最新版です（v' + h(APP_VERSION) + '）。</p>' + (info.notes ? '<p class="small muted">' + h(info.date || '') + ' ' + h(info.notes) + '</p>' : ''));
  } catch (e) {
    showError(e, '更新の確認');
  } finally {
    btn.disabled = false; btn.textContent = '更新';
  }
}

/* ---------- イベント ---------- */
document.addEventListener('click', (e) => {
  const tab = e.target.closest('#tabbar button');
  if (tab) { setTab(tab.dataset.tab); return; }
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
  try { onAction(act, el, e); } catch (err) { showError(err, '操作: ' + act); }
});
function onAction(act, el, ev) {
  const S = state.settings;
  switch (act) {
    case 'closeModal': closeModal(); break;
    case 'newSale': openModal('実績を追加', saleForm()); updateProfitBox(); break;
    case 'editSale': { const s = state.sales.find((x) => x.id === el.dataset.id); if (s) { openModal('実績を編集', saleForm(s)); updateProfitBox(); } break; }
    case 'deleteSale': {
      if (!confirm('この実績を削除しますか？（この実績から自動で作られた「自分の実績」相場レコードも削除されます）')) return;
      const id = el.dataset.id;
      state.sales = state.sales.filter((s) => s.id !== id);
      state.market = state.market.filter((r) => r.linkedSaleId !== id);
      save(); closeModal(); render(); break;
    }
    case 'newMarket': openModal('相場レコードを追加', marketForm()); break;
    case 'editMarket': { const r = state.market.find((x) => x.id === el.dataset.id); if (r) openModal('相場レコードを編集', marketForm(r)); break; }
    case 'deleteMarket': {
      if (!confirm('この相場レコードを削除しますか？')) return;
      const id = el.dataset.id; unlinkRecord(id);
      state.market = state.market.filter((r) => r.id !== id);
      save(); closeModal(); render(); break;
    }
    case 'pickLink': openModal('同じ品を紐付け', pickLinkView(el.dataset.id, '')); break;
    case 'doLink': linkRecords(el.dataset.a, el.dataset.b); save(); openModal('相場レコードを編集', marketForm(state.market.find((x) => x.id === el.dataset.a))); render(); break;
    case 'unlink': unlinkRecord(el.dataset.id); save(); openModal('相場レコードを編集', marketForm(state.market.find((x) => x.id === el.dataset.back))); render(); break;
    case 'more': ui.mkLimit += 200; render(); break;
    case 'detail': { const row = computeSummary().find((r) => r.key === el.dataset.key); openModal(row ? row.label : '詳細', detailView(el.dataset.key)); break; }
    case 'ai': openAi(el.dataset.key, true); break;
    case 'aiCopy': {
      const row = computeSummary().find((r) => r.key === el.dataset.key);
      copyText(buildPrompt(row)).then((ok) => { $('#copyState').textContent = ok ? 'コピーしました。' : 'コピーできませんでした。質問文を長押しでコピーしてください。'; }).catch((e) => showError(e, 'クリップボードへのコピー'));
      break;
    }
    case 'aiSave': {
      if (!pending || !pending.key) return;
      const maxBuy = toNum($('#aiMax').value), sellPrice = toNum($('#aiSell').value), reason = $('#aiReason').value.trim(), date = $('#aiDate').value || today();
      const raw = $('#aiAnswer').value;
      if (maxBuy == null && sellPrice == null && !reason && !raw.trim()) { alert('回答を貼るか、仕入れ上限・売値・理由を入力してください。'); return; }
      state.aiNotes.push({ id: uid(), key: pending.key, label: pending.label, date, maxBuy, sellPrice, reason, raw, savedAt: Date.now() });
      if ($('#aiToMarket').checked && sellPrice != null) {
        state.market.push(normalizeMarket({ id: uid(), source: 'AI回答', name: pending.name || pending.label, model: pending.model || '', price: sellPrice, sold: false, firstSeen: date, soldDate: '', seller: 'AI（Muse）' }));
      }
      save(); closeModal(); render(); break;
    }
    case 'delNote': if (confirm('このAI判断の記録を削除しますか？')) { state.aiNotes = state.aiNotes.filter((n) => n.id !== el.dataset.id); save(); openModal('詳細', detailView(el.dataset.key)); render(); } break;
    case 'rakutenAll': {
      const rows = computeSummary();
      if (!rows.length) return;
      runRakutenQueue(rows.slice(0, 40), '楽天最安値を取得中'); break;
    }
    case 'rakutenOne': { const row = computeSummary().find((r) => r.key === el.dataset.key); closeModal(); runRakutenQueue([row]); break; }
    case 'rakutenTest': {
      if (!S.rakuten.appId || !S.rakuten.accessKey) { alert('アプリIDとアクセスキーを入力してください。'); return; }
      el.disabled = true; el.textContent = 'テスト中…';
      rakutenSearch('ニンテンドースイッチ').then(({ item }) => {
        openModal('接続テスト', item ? '<p class="pos">接続できました。</p><p>例：' + h(item.itemName) + '　' + yen(item.itemPrice) + '（' + h(item.shopName || '') + '）</p>' : '<p>接続はできましたが、該当商品がありませんでした。</p>');
      }).catch((e) => showError(e, '楽天API 接続テスト')).finally(() => { el.disabled = false; el.textContent = '接続テスト'; });
      break;
    }
    case 'import': { const fi = $('#fileInput'); fi.value = ''; fi.click(); break; }
    case 'importPreview': {
      const kind = $('#impKind').value, fb = $('#impSource').value;
      const arr = extractArray(pending.obj);
      if (!arr.length) throw makeError('ファイルの中にレコードの配列が見つかりませんでした', 'ファイル: ' + pending.fileName + '\n先頭:\n' + JSON.stringify(pending.obj).slice(0, 800));
      const k2 = kind === 'auto' ? 'generic' : kind;
      const { recs, skipped } = mapImport(arr, k2, fb, $('#impLabelAsModel').checked);
      const plan = planImport(recs);
      pending = Object.assign(pending, plan, { skipped, kindLabel: KIND_LABEL[kind] });
      openModal('読み込み結果の確認', importPreviewHtml(pending));
      break;
    }
    case 'importCommit': {
      const p = pending; if (!p) return;
      state.market.push(...p.fresh);
      for (const u of p.updates) { const keep = { id: u.target.id, sameGroup: u.target.sameGroup, model: u.target.model || u.rec.model }; delete u.rec._links; Object.assign(u.target, u.rec, keep); }
      applyLinks(p.fresh);
      save();
      openModal('読み込み完了', '<div class="result-box big">新規 ' + p.fresh.length + '件・重複 ' + p.dups.length + '件</div>' + (p.updates.length ? '<p>更新 ' + p.updates.length + '件</p>' : '') + '<p>新規' + p.fresh.length + '件を取り込みました。重複' + p.dups.length + '件は追加していません（既存データはそのまま）。' + (p.skipped.length ? '取り込めない行が' + p.skipped.length + '件ありました。' : '') + '</p><button class="btn" data-act="closeModal">閉じる</button>');
      render(); break;
    }
    case 'restoreMerge': {
      const r = restoreMerge(pending.backup);
      openModal('読み込み完了', '<div class="result-box"><div>実績：新規 ' + r.sales[0] + '件・重複 ' + r.sales[1] + '件</div><div>相場レコード：新規 ' + r.market[0] + '件・重複 ' + r.market[1] + '件</div><div>判断記録：新規 ' + r.aiNotes[0] + '件・重複 ' + r.aiNotes[1] + '件</div></div><p class="small muted">重複は追加していません。既存データは消していません。</p><button class="btn" data-act="closeModal">閉じる</button>');
      render(); break;
    }
    case 'restoreReplace': {
      if (!confirm('今のデータをすべて、このファイルの内容で置き換えます。よろしいですか？（念のため先に「書き出し」をおすすめします）')) return;
      const before = { s: state.sales.length, m: state.market.length, n: state.aiNotes.length };
      state = normalizeState(pending.backup); save();
      openModal('復元完了', '<p>置き換えました。</p><p>実績 ' + before.s + '→' + state.sales.length + '件、相場レコード ' + before.m + '→' + state.market.length + '件、判断記録 ' + before.n + '→' + state.aiNotes.length + '件</p><button class="btn" data-act="closeModal">閉じる</button>');
      render(); break;
    }
    case 'export': exportData(); break;
    case 'showErrors': if (errorLog.length) $('#errorPanel').classList.remove('hidden'); else alert('エラーの記録はありません。'); break;
    case 'wipe': {
      if (!confirm('全データ（実績・相場レコード・判断記録・設定）を削除します。元に戻せません。先に「書き出し」しましたか？')) return;
      if (!confirm('本当に削除しますか？')) return;
      state = emptyState(); save(); render(); break;
    }
  }
}
document.addEventListener('submit', (e) => {
  e.preventDefault();
  try {
    const f = e.target;
    if (f.id === 'saleForm') {
      const d = readSaleForm(f);
      if (!d.name) { alert('商品名を入力してください。'); return; }
      const id = f.dataset.id;
      let s;
      if (id) { s = state.sales.find((x) => x.id === id); Object.assign(s, d); }
      else { s = normalizeSale(Object.assign({ id: uid() }, d)); state.sales.push(s); }
      if (!s.feeManual) s.fee = autoFee(s.venue, s.soldPrice);
      syncSaleToMarket(s);
      save(); closeModal(); render();
    } else if (f.id === 'marketForm') {
      const d = Object.fromEntries(new FormData(f).entries());
      const data = { source: d.source, name: d.name.trim(), model: d.model.trim(), price: toNum(d.price), sold: !!d.sold, firstSeen: d.firstSeen, soldDate: d.soldDate, seller: d.seller.trim(), url: d.url.trim() };
      if (!data.name && !data.model) { alert('商品名か型番を入力してください。'); return; }
      if (data.price == null) { alert('価格を入力してください。'); return; }
      if (data.sold && !data.soldDate) data.soldDate = today();
      const id = f.dataset.id;
      if (id) { const r = state.market.find((x) => x.id === id); Object.assign(r, normalizeMarket(Object.assign({}, r, data))); }
      else state.market.push(normalizeMarket(Object.assign({ id: uid() }, data)));
      save(); closeModal(); render();
    }
  } catch (err) { showError(err, '保存'); }
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.closest('#saleForm')) updateProfitBox();
  if (t.dataset.input) {
    if (e.isComposing) return; // 日本語変換中は確定まで待つ
    ui[t.dataset.input] = t.value;
    const pos = t.selectionStart;
    render();
    const n = document.querySelector('[data-input="' + t.dataset.input + '"]');
    if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (_) {} }
  }
  if (t.id === 'pickQuery') { const id = t.dataset.id; $('#modalBody').innerHTML = pickLinkView(id, t.value); const n = $('#pickQuery'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
  if (t.id === 'aiAnswer') {
    const p = parseAiAnswer(t.value);
    if (p.maxBuy != null) $('#aiMax').value = p.maxBuy;
    if (p.sellPrice != null) $('#aiSell').value = p.sellPrice;
    if (p.reason) $('#aiReason').value = p.reason;
  }
});
document.addEventListener('compositionend', (e) => { if (e.target.dataset && e.target.dataset.input) e.target.dispatchEvent(new Event('input', { bubbles: true })); });
document.addEventListener('change', (e) => {
  const t = e.target;
  try {
    if (t.closest('#saleForm')) updateProfitBox();
    if (t.dataset.change) { ui[t.dataset.change] = t.value; render(); }
    if (t.dataset.setting) {
      const k = t.dataset.setting, S = state.settings;
      const val = t.type === 'checkbox' ? t.checked : t.value;
      if (k.startsWith('fee:')) S.feeRates[k.slice(4)] = toNum(val) ?? 0;
      else if (k.startsWith('rk:')) { const kk = k.slice(3); S.rakuten[kk] = kk === 'refreshDays' ? (toNum(val) ?? 7) : val; if (kk === 'appId' || kk === 'accessKey') autoRakutenDone = false; }
      else if (k === 'shippingEstimate' || k === 'minSold') S[k] = toNum(val) ?? 0;
      else S[k] = val;
      if (k === 'syncSalesToMarket' && val) state.sales.forEach(syncSaleToMarket);
      // 手数料率が変わったら自動計算の実績を再計算
      if (k.startsWith('fee:')) state.sales.forEach((s) => { if (!s.feeManual) s.fee = autoFee(s.venue, s.soldPrice); });
      save();
    }
  } catch (err) { showError(err, '設定の変更'); }
});
$('#fileInput').addEventListener('change', (e) => { const fs = Array.from(e.target.files || []); if (fs.length) handleFiles(fs).catch((err) => showError(err, '読み込み')); });
$('#modalClose').addEventListener('click', closeModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
$('#errClose').addEventListener('click', () => $('#errorPanel').classList.add('hidden'));
$('#errCopy').addEventListener('click', () => copyText(errorLog.join('\n\n==========\n\n')).then((ok) => { $('#errCopy').textContent = ok ? 'コピー済み' : 'コピー失敗'; }));
$('#btnUpdate').addEventListener('click', doUpdate);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (currentTab === 'summary' && $('#modal').classList.contains('hidden')) render(); checkForUpdateQuiet(); } });

/* ---------- 起動 ---------- */
$('#verLabel').textContent = 'v' + APP_VERSION;
render();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    swReg = reg;
    if (reg.waiting && navigator.serviceWorker.controller) checkForUpdateQuiet().then(() => { if ($('#updateBanner').classList.contains('hidden')) showUpdateBanner('（新）'); });
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (w) w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) checkForUpdateQuiet(); });
    });
  }).catch((e) => showError(e, 'Service Worker の登録（オフライン対応）'));
}
checkForUpdateQuiet();
