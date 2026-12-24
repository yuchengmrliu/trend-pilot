// 產生本機儀表板：儀表板.html（雙擊用瀏覽器打開即可看）
// 讀 data/trades.csv、data/directions.csv、data/latest.json，以及 research/v2_summary.json（有的話）
// 每日紀錄跑完後由 run_daily.cmd 自動呼叫；也可以手動：node scripts/dashboard.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB'];
const BACKTEST = { avg: 0.15, win: 0.38 };

function readCsv(file) {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const parse = (line) => { const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) { const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; }
    out.push(cur); return out; };
  const head = parse(lines[0]);
  return lines.slice(1).map((l) => Object.fromEntries(parse(l).map((v, i) => [head[i], v])));
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const trades = readCsv(join(ROOT, 'data', 'trades.csv'));
const tradesV2 = readCsv(join(ROOT, 'data', 'trades_v2.csv'));
function summary(T) { const c = T.filter((t) => t['R(扣全部成本)'] !== '').map((t) => +t['R(扣全部成本)']); const s = c.reduce((a, b) => a + b, 0);
  return { n: c.length, total: s, avg: c.length ? s / c.length : null, win: c.length ? c.filter((x) => x > 0).length / c.length : null, open: T.filter((t) => t['狀態'] === '持倉中').length }; }
const tradesV3 = readCsv(join(ROOT, 'data', 'trades_v3.csv'));
const tradesV3b = readCsv(join(ROOT, 'data', 'trades_v3b.csv'));
const tradesV3c = readCsv(join(ROOT, 'data', 'trades_v3c.csv'));
const tradesV4 = readCsv(join(ROOT, 'data', 'trades_v4.csv'));
const tradesV5 = readCsv(join(ROOT, 'data', 'trades_v5.csv'));
const S1 = summary(trades), S2 = summary(tradesV2), S3 = summary(tradesV3), S3b = summary(tradesV3b), S3c = summary(tradesV3c), S4 = summary(tradesV4), S5 = summary(tradesV5);
const skipped3 = tradesV3.filter((t) => t['狀態'] === '跳過');
const goldT = readCsv(join(ROOT, 'data', 'trades_gold.csv')), goldT2 = readCsv(join(ROOT, 'data', 'trades_gold_v2.csv'));
const G1 = summary(goldT), G2 = summary(goldT2);
const dirs = readCsv(join(ROOT, 'data', 'directions.csv'));
const latest = existsSync(join(ROOT, 'data', 'latest.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'latest.json'), 'utf8')) : null;
const v2 = existsSync(join(ROOT, 'research', 'v2_summary.json')) ? JSON.parse(readFileSync(join(ROOT, 'research', 'v2_summary.json'), 'utf8')) : null;

const closed = trades.filter((t) => t['R(扣全部成本)'] !== '');
const rs = closed.map((t) => +t['R(扣全部成本)']);
const total = rs.reduce((a, b) => a + b, 0);
const avg = rs.length ? total / rs.length : null;
const win = rs.length ? rs.filter((x) => x > 0).length / rs.length : null;
const open = trades.filter((t) => t['狀態'] === '持倉中');
const today = latest?.directions || (dirs.length ? Object.fromEntries(COINS.map((c) => [c, dirs[dirs.length - 1][c]])) : {});

// ── 圖表資料（2026-12-20 加入）：各版本累計 R 曲線、價格圖標進出場 ──────────────
// 價格來自 data/prices.json（daily_record.mjs 產生）；交易來自各版 CSV。圖由頁面內的 JS 畫（不需外部套件）。
const twSec = (s) => (s ? Date.parse(s.replace(' ', 'T') + ':00+08:00') / 1000 : null);
const VERSIONS = [['v1', '20:00 進場・停損 3ATR', trades], ['v2', '08:00 進場・初始 1.5ATR', tradesV2], ['v3', 'v2＋紅綠燈≥3 燈', tradesV3], ['v3b', 'v3＋移動 4ATR', tradesV3b], ['v3c', 'v3b＋波動過濾', tradesV3c], ['v4', 'v2＋移動 4ATR＋波動過濾', tradesV4], ['v5', 'v4＋上週 K 反向', tradesV5]];
const pricesJson = existsSync(join(ROOT, 'data', 'prices.json')) ? JSON.parse(readFileSync(join(ROOT, 'data', 'prices.json'), 'utf8')) : null;
const VIZ = {
  start: Date.parse('2026-12-08T00:00:00Z') / 1000, now: Math.floor(Date.now() / 1000), defaultVer: 'v1',
  prices: pricesJson?.bars || {},
  versions: VERSIONS.map(([key, desc, T]) => ({ key, desc, trades: T.map((t) => {
    const r = t['R(扣全部成本)'];
    return { c: t['幣種'], d: t['方向'] === '多' ? 1 : -1, e: twSec(t['進場時間']), ep: +t['進場價'], is: +t['初始停損'], cs: t['目前停損'] === '' || t['目前停損'] == null ? null : +t['目前停損'],
      st: t['狀態'], x: twSec(t['出場時間']), xp: t['出場價'] === '' || t['出場價'] == null ? null : +t['出場價'], r: r === '' || r == null ? null : +r, why: t['狀態'] === '跳過' ? (t['v3'] || '') : '' };
  }) })),
};
const vizJson = JSON.stringify(VIZ).replace(/</g, '\\u003c');
// 這個函式不在 Node 執行：原始碼原封不動塞進網頁的 <script>，在瀏覽器裡畫圖
function vizClient() {
  const V = JSON.parse(document.getElementById('viz-data').textContent);
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };
  const tw = (s) => { const d = new Date((s + 8 * 3600) * 1000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  const twFull = (s) => new Date((s + 8 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
  const fR = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2) + 'R';
  const fP = (x) => (x == null ? '—' : String(+(+x).toPrecision(6)));
  const nice = (lo, hi, n = 5) => { const span = hi - lo || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw); const out = []; for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) out.push(+v.toFixed(10)); return out; };
  const tip = (box) => { const t = document.createElement('div'); t.className = 'viz-tip'; t.hidden = true; box.appendChild(t); return t; };
  const place = (t, box, x, y) => { const bw = box.clientWidth; t.hidden = false; const w = t.offsetWidth; t.style.left = Math.max(4, Math.min(bw - w - 4, x + 14)) + 'px'; t.style.top = Math.max(0, y - t.offsetHeight - 10) + 'px'; };
  const svgPt = (svg, ev) => { const r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal; return { x: (ev.clientX - r.left) * vb.width / r.width, y: (ev.clientY - r.top) * vb.height / r.height, px: ev.clientX - r.left, py: ev.clientY - r.top }; };

  // ── 1. 累計 R（2026-12-22 第三版：交易日誌風格。橫軸＝第幾筆，平滑曲線＋淡漸層，下方每筆 R 長條；
  //        上方版本卡片各有小走勢圖，點卡片或按鈕切換主圖）──────────────────────────────
  (() => {
    const box = document.getElementById('viz-cum'); if (!box) return;
    const series = V.versions.map((v, i) => {
      const closed = v.trades.filter((t) => t.st === '已出場' && t.r != null).sort((a, b) => a.x - b.x);
      let y = 0; const cum = [0, ...closed.map((t) => (y += t.r))];
      return { key: v.key, desc: v.desc, color: `var(--s${i + 1})`, closed, cum, last: y, n: closed.length, wins: closed.filter((t) => t.r > 0).length };
    });
    // 單調三次曲線（不會超過資料點，曲線平滑但不亂繞）
    const smooth = (P) => {
      if (P.length < 3) return P.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
      const n = P.length, d = [], m = [];
      for (let i = 0; i < n - 1; i++) d.push((P[i + 1][1] - P[i][1]) / (P[i + 1][0] - P[i][0]));
      m[0] = d[0]; m[n - 1] = d[n - 2]; for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
      for (let i = 0; i < n - 1; i++) { if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; } const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b; if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; } }
      let s = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
      for (let i = 0; i < n - 1; i++) { const h = (P[i + 1][0] - P[i][0]) / 3; s += `C${(P[i][0] + h).toFixed(1)},${(P[i][1] + m[i] * h).toFixed(1)} ${(P[i + 1][0] - h).toFixed(1)},${(P[i + 1][1] - m[i + 1] * h).toFixed(1)} ${P[i + 1][0].toFixed(1)},${P[i + 1][1].toFixed(1)}`; }
      return s;
    };
    // 版本卡片上的小走勢圖
    for (const s of series) {
      const host = document.querySelector(`.ver[data-k="${s.key}"] .spark`); if (!host) continue;
      const w = 120, h = 34, sv = el('svg', { viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, host);
      if (s.n < 1) { el('line', { x1: 0, x2: w, y1: h / 2, y2: h / 2, class: 'sp-flat' }, sv); continue; }
      const lo = Math.min(0, ...s.cum), hi = Math.max(0, ...s.cum), sy = (v) => 3 + (hi - v) / ((hi - lo) || 1) * (h - 6);
      const P = s.cum.map((v, i) => [i / (s.cum.length - 1) * w, sy(v)]);
      el('line', { x1: 0, x2: w, y1: sy(0), y2: sy(0), class: 'sp-zero' }, sv);
      el('path', { d: smooth(P), class: 'sp-line ' + (s.last >= 0 ? 'up' : 'dn'), 'vector-effect': 'non-scaling-stroke' }, sv);
    }
    let focus = (series.find((s) => s.key === 'v1' && s.n) || series.find((s) => s.n) || series[0]).key;
    const top = document.createElement('div'); top.className = 'eq-top'; box.appendChild(top);
    const head = document.createElement('div'); head.className = 'eq-head'; top.appendChild(head);
    const seg = document.createElement('div'); seg.className = 'seg'; top.appendChild(seg);
    const svg = el('svg', { role: 'img', 'aria-label': '累計 R 曲線' }, box);
    const tp = tip(box);
    const setFocus = (k) => { focus = k; draw(); };
    for (const s of series) { const b = document.createElement('button'); b.type = 'button'; b.dataset.k = s.key; b.textContent = s.key; b.title = s.desc; b.onclick = () => setFocus(s.key); seg.appendChild(b); }
    document.querySelectorAll('.ver[data-k]').forEach((c) => { c.addEventListener('click', () => { setFocus(c.dataset.k); box.scrollIntoView({ behavior: 'smooth', block: 'center' }); }); });
    const draw = () => {
      const W = Math.max(300, Math.round(box.clientWidth)), mob = W < 560, H = mob ? 300 : 450, L = mob ? 34 : 44, R = 14, T = 18, BAR = mob ? 54 : 70, GAP = 26, B = 26;
      svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.replaceChildren(); tp.hidden = true;
      [...seg.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.k === focus)));
      document.querySelectorAll('.ver[data-k]').forEach((c) => c.classList.toggle('on', c.dataset.k === focus));
      const F = series.find((s) => s.key === focus);
      head.innerHTML = `<div class="eq-k">${F.key}<span>${F.desc}</span></div><div class="eq-v ${F.n ? (F.last >= 0 ? 'pos' : 'neg') : ''}">${F.n ? fR(F.last) : '—'}</div><div class="eq-m">${F.n} 筆已結束　勝率 ${F.n ? Math.round(F.wins / F.n * 100) + '%' : '—'}　平均 ${F.n ? fR(F.last / F.n) : '—'}</div>`;
      const yTop = T, yBot = H - B - BAR - GAP;
      if (!F.n) { el('text', { x: W / 2, y: (yTop + yBot) / 2, 'text-anchor': 'middle', class: 'eq-empty' }, svg).textContent = `${F.key} 還沒有已結束的交易`; el('text', { x: W / 2, y: (yTop + yBot) / 2 + 20, 'text-anchor': 'middle', class: 'eq-empty2' }, svg).textContent = '第一筆出場後這裡就會出現曲線'; return; }
      const N = F.cum.length - 1, X = (i) => L + i / Math.max(1, N) * (W - L - R);
      let lo = Math.min(0, ...F.cum), hi = Math.max(0, ...F.cum); const pad = Math.max(0.4, (hi - lo) * 0.12); lo -= pad; hi += pad;
      const Y = (v) => yTop + (hi - v) / (hi - lo) * (yBot - yTop);
      for (const v of nice(lo, hi, mob ? 3 : 4)) { el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: v === 0 ? 'eq-zero' : 'eq-grid' }, svg); el('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'eq-ax' }, svg).textContent = (v > 0 ? '+' : '') + v + 'R'; }
      const P = F.cum.map((v, i) => [X(i), Y(v)]), line = smooth(P), up = F.last >= 0;
      const defs = el('defs', {}, svg), g = el('linearGradient', { id: 'eqG', x1: 0, x2: 0, y1: 0, y2: 1 }, defs);
      el('stop', { offset: 0, class: up ? 'eq-g1 up' : 'eq-g1 dn' }, g); el('stop', { offset: 1, class: 'eq-g2' }, g);
      el('path', { d: line + `L${X(N).toFixed(1)},${yBot}L${X(0).toFixed(1)},${yBot}Z`, fill: 'url(#eqG)' }, svg);
      el('path', { d: line, class: 'eq-line ' + (up ? 'up' : 'dn') }, svg);
      el('circle', { cx: X(N), cy: Y(F.last), r: 5, class: 'eq-end ' + (up ? 'up' : 'dn') }, svg);
      // 每筆 R 長條
      const by0 = H - B - BAR / 2, rmax = Math.max(1, ...F.closed.map((t) => Math.abs(t.r))), bw = Math.max(3, Math.min(18, (W - L - R) / N * 0.55));
      el('line', { x1: L, x2: W - R, y1: by0, y2: by0, class: 'eq-grid' }, svg);
      el('text', { x: L - 8, y: by0 + 4, 'text-anchor': 'end', class: 'eq-ax' }, svg).textContent = '每筆';
      F.closed.forEach((t, k) => { const x = X(k + 1), hgt = Math.abs(t.r) / rmax * (BAR / 2 - 4); el('rect', { x: x - bw / 2, y: t.r >= 0 ? by0 - hgt : by0, width: bw, height: Math.max(1.5, hgt), rx: Math.min(3, bw / 3), class: 'eq-bar ' + (t.r >= 0 ? 'up' : 'dn') }, svg); });
      const step = Math.max(1, Math.ceil(N / (mob ? 5 : 10)));
      for (let i = 0; i <= N; i += step) el('text', { x: X(i), y: H - 6, 'text-anchor': 'middle', class: 'eq-ax' }, svg).textContent = i ? `#${i}` : '起點';
      const cross = el('line', { y1: yTop, y2: H - B, class: 'eq-cross', visibility: 'hidden' }, svg), dot = el('circle', { r: 4.5, class: 'eq-dot', visibility: 'hidden' }, svg);
      const hit = el('rect', { x: L - 6, y: 0, width: W - L - R + 12, height: H, fill: 'transparent' }, svg);
      const leave = () => { tp.hidden = true; cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
      hit.addEventListener('pointermove', (ev) => {
        const p = svgPt(svg, ev), i = Math.max(0, Math.min(N, Math.round((p.x - L) / ((W - L - R) / Math.max(1, N))))), x = X(i);
        cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible'); dot.setAttribute('cx', x); dot.setAttribute('cy', Y(F.cum[i])); dot.setAttribute('visibility', 'visible');
        const t = F.closed[i - 1];
        tp.innerHTML = i ? `<b>第 ${i} 筆・${twFull(t.x)} 出場</b><div>${t.c} ${t.d > 0 ? '做多' : '做空'}<span class="${t.r >= 0 ? 'pos' : 'neg'}">${fR(t.r)}</span></div><div>累計<span>${fR(F.cum[i])}</span></div>` : `<b>起點 12/08</b><div>累計<span>0R</span></div>`;
        place(tp, box, p.px, p.py + top.offsetHeight);
      });
      hit.addEventListener('pointerleave', leave);
    };
    draw(); let rz; let lastW = box.clientWidth; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (box.clientWidth !== lastW) { lastW = box.clientWidth; draw(); } }, 150); });
  })();

  // ── 2. 價格圖 + 進出場（2026-12-22 改版：紅綠 K 棒、每筆交易畫成「進場→出場」色塊、R 標籤、十字線價格）──
  (() => {
    const box = document.getElementById('viz-px'); if (!box) return;
    const coins = Object.keys(V.prices); if (!coins.length) { box.textContent = '還沒有價格資料（下次自動更新後出現）。'; return; }
    const state = { coin: coins[0], ver: V.defaultVer };
    const bar = document.createElement('div'); bar.className = 'viz-controls'; box.appendChild(bar);
    const mk = (label, items, get, set, cls) => { const g = document.createElement('div'); g.className = 'viz-seg ' + (cls || ''); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); for (const [k, txt, title] of items) { const b = document.createElement('button'); b.type = 'button'; b.dataset.k = k; b.textContent = txt; if (title) b.title = title; b.onclick = () => { set(k); draw(); }; g.appendChild(b); } bar.appendChild(g); return () => [...g.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.k === get()))); };
    const syncC = mk('幣種', coins.map((c) => [c, c]), () => state.coin, (k) => (state.coin = k));
    const syncV = mk('版本', V.versions.map((v) => [v.key, v.key, v.desc]), () => state.ver, (k) => (state.ver = k), 'vsel');
    const svg = el('svg', { role: 'img' }, box);
    const note = document.createElement('p'); note.className = 'note'; box.appendChild(note);
    const tp = tip(box);
    let W = 760, H = 420; const L = 6, T = 14, B = 30;
    const draw = () => {
      W = Math.max(320, Math.round(box.clientWidth)); H = W < 560 ? 330 : 430; const RR = W < 560 ? 62 : 74; svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      syncC(); syncV(); svg.replaceChildren(); tp.hidden = true;
      const K = V.prices[state.coin]; const ver = V.versions.find((v) => v.key === state.ver);
      const trades = ver.trades.filter((t) => t.c === state.coin);
      svg.setAttribute('aria-label', `${state.coin} 4H 價格與 ${state.ver} 進出場`);
      const step = 4 * 3600, t0 = K[0][0], t1 = K[K.length - 1][0] + step, last = K[K.length - 1];
      let lo = Math.min(...K.map((k) => k[3])), hi = Math.max(...K.map((k) => k[2]));
      for (const t of trades) if (t.st !== '跳過' && t.e >= t0) { lo = Math.min(lo, t.is, t.cs ?? t.is); hi = Math.max(hi, t.is, t.cs ?? t.is); }
      const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
      const X = (t) => L + (t - t0) / (t1 - t0) * (W - L - RR), Y = (v) => T + (hi - v) / (hi - lo) * (H - T - B), cw = Math.max(1.4, (W - L - RR) / K.length * 0.66);
      for (const v of nice(lo, hi, W < 560 ? 6 : 8)) { el('line', { x1: L, x2: W - RR, y1: Y(v), y2: Y(v), class: 'viz-grid' }, svg); el('text', { x: W - RR + 8, y: Y(v) + 4, class: 'viz-ax' }, svg).textContent = fP(v); }
      const days = Math.max(1, Math.round((t1 - t0) / 86400 / (W < 560 ? 4 : 7)));
      for (let t = Math.ceil((t0 + 8 * 3600) / 86400) * 86400 - 8 * 3600; t <= t1; t += days * 86400) el('text', { x: X(t), y: H - 9, 'text-anchor': 'middle', class: 'viz-ax' }, svg).textContent = tw(t);
      if (V.start > t0) { el('rect', { x: L, y: T, width: X(V.start) - L, height: H - T - B, class: 'viz-pre' }, svg); el('text', { x: X(V.start) + 6, y: T + 12, class: 'viz-ax' }, svg).textContent = '追蹤起點 12/08 →'; }
      // 交易色塊（在 K 棒下面）
      const zg = el('g', {}, svg), cg = el('g', {}, svg), tg = el('g', {}, svg);
      for (const k of K) { const x = X(k[0] + step / 2), up = k[4] >= k[1], c = up ? 'viz-cu' : 'viz-cd'; el('line', { x1: x, x2: x, y1: Y(k[2]), y2: Y(k[3]), class: c + ' w' }, cg); el('rect', { x: x - cw / 2, y: Y(Math.max(k[1], k[4])), width: cw, height: Math.max(1, Math.abs(Y(k[1]) - Y(k[4]))), rx: cw > 4 ? 1 : 0, class: c }, cg); }
      const cross = el('line', { y1: T, y2: H - B, class: 'viz-cross', visibility: 'hidden' }, svg), crossH = el('line', { x1: L, x2: W - RR, class: 'viz-cross', visibility: 'hidden' }, svg);
      const ptag = el('g', { visibility: 'hidden' }, svg); const ptR = el('rect', { x: W - RR + 2, width: RR - 4, height: 18, rx: 4, class: 'viz-ptag' }, ptag); const ptT = el('text', { x: W - RR + 8, class: 'viz-ptagt' }, ptag);
      const hit = el('rect', { x: L, y: 0, width: W - L - RR, height: H, fill: 'transparent' }, svg);
      svg.appendChild(tg);
      const lastTag = (v, cls, label) => { const y = Y(v); el('rect', { x: W - RR + 2, y: y - 9, width: RR - 4, height: 18, rx: 4, class: cls }, svg); el('text', { x: W - RR + 8, y: y + 4, class: 'viz-ptagt' }, svg).textContent = label || fP(v); };
      lastTag(last[4], last[4] >= last[1] ? 'viz-lastu' : 'viz-lastd');
      const showTip = (ev, html) => { const p = svgPt(svg, ev); tp.innerHTML = html; place(tp, box, p.px, p.py + bar.offsetHeight); };
      hit.addEventListener('pointermove', (ev) => { const p = svgPt(svg, ev); const i = Math.max(0, Math.min(K.length - 1, Math.floor((p.x - L) / (W - L - RR) * K.length))); const k = K[i]; const x = X(k[0] + step / 2);
        cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible'); crossH.setAttribute('y1', p.y); crossH.setAttribute('y2', p.y); crossH.setAttribute('visibility', 'visible');
        ptag.setAttribute('visibility', 'visible'); ptR.setAttribute('y', p.y - 9); ptT.setAttribute('y', p.y + 4); ptT.textContent = fP(hi - (p.y - T) / (H - T - B) * (hi - lo));
        const ch = (k[4] - k[1]) / k[1] * 100; showTip(ev, `<b>${twFull(k[0])}（4H）</b><div>開 <span>${fP(k[1])}</span></div><div>高 <span>${fP(k[2])}</span></div><div>低 <span>${fP(k[3])}</span></div><div>收 <span class="${ch >= 0 ? 'pos' : 'neg'}">${fP(k[4])}（${ch >= 0 ? '+' : ''}${ch.toFixed(2)}%）</span></div>`); });
      hit.addEventListener('pointerleave', () => { tp.hidden = true; [cross, crossH, ptag].forEach((e) => e.setAttribute('visibility', 'hidden')); });
      let shown = 0; const zones = [];
      for (const t of trades) {
        if (t.e < t0) continue; shown++;
        const xe = X(t.e), ye = Y(t.ep), long = t.d > 0;
        let text = `<b>${state.ver}・${state.coin} ${long ? '做多' : '做空'}</b><div>進場 ${twFull(t.e)} <span>${fP(t.ep)}</span></div><div>初始停損 <span>${fP(t.is)}</span></div>`;
        const arrow = (cls) => el('path', { d: long ? `M${xe},${ye + 4}l-6,10h12z` : `M${xe},${ye - 4}l-6,-10h12z`, class: cls }, tg);
        if (t.st === '跳過') { const a = arrow('viz-skip'); text += `<div>${t.why || '被過濾，不做'}</div>`; a.addEventListener('pointerenter', (ev) => showTip(ev, text)); a.addEventListener('pointerleave', () => (tp.hidden = true)); continue; }
        const open = !t.x, xx = open ? X(t1) : X(t.x), px = open ? last[4] : t.xp, res = open ? 'open' : t.r >= 0 ? 'win' : 'loss';
        const z = el('rect', { x: xe, y: Math.min(ye, Y(px)), width: Math.max(2, xx - xe), height: Math.max(2, Math.abs(Y(px) - ye)), class: 'viz-z ' + res }, zg);
        el('line', { x1: xe, x2: xx, y1: Y(t.is), y2: Y(t.is), class: 'viz-istop' }, zg);
        if (open) { el('line', { x1: xe, x2: W - RR, y1: Y(t.cs), y2: Y(t.cs), class: 'viz-cstop' }, tg); lastTag(t.cs, 'viz-stoptag', fP(t.cs)); text += `<div>持倉中，目前停損 <span>${fP(t.cs)}</span></div>`; }
        else {
          el('line', { x1: xe, x2: xx, y1: ye, y2: Y(px), class: 'viz-path ' + res }, tg);
          el('circle', { cx: xx, cy: Y(px), r: 4, class: 'viz-x ' + res }, tg);
          const lbl = fR(t.r), w = lbl.length * 6.4 + 12, ly = long === (t.r >= 0) ? Y(px) - 22 : Y(px) + 6;
          el('rect', { x: xx - w / 2, y: ly, width: w, height: 17, rx: 8.5, class: 'viz-rp ' + res }, tg); el('text', { x: xx, y: ly + 12.5, 'text-anchor': 'middle', class: 'viz-rpt' }, tg).textContent = lbl;
          text += `<div>出場 ${twFull(t.x)} <span>${fP(t.xp)}</span></div><div>結果 <span class="${t.r >= 0 ? 'pos' : 'neg'}">${fR(t.r)}</span></div>`;
        }
        arrow(long ? 'viz-long' : 'viz-short');
        zones.push([z, text]);
      }
      // 色塊在 K 棒下面好看，但滑鼠要能點到 → 在最上層放一份透明的同尺寸區塊
      for (const [z, text] of zones) { const c = z.cloneNode(); c.setAttribute('class', 'viz-zhit'); svg.appendChild(c); c.onpointerenter = c.onpointermove = (ev) => showTip(ev, text); c.onpointerleave = () => (tp.hidden = true); }
      const closed = trades.filter((t) => t.st === '已出場'), sum = closed.reduce((a, t) => a + t.r, 0), sk = trades.filter((t) => t.st === '跳過').length;
      note.textContent = shown ? `${state.coin}・${state.ver}：${trades.filter((t) => t.st !== '跳過').length} 筆，已結束 ${closed.length} 筆合計 ${fR(sum)}${sk ? `，另 ${sk} 筆被過濾（灰色空心三角）` : ''}。綠／紅色塊＝賺／賠的那筆從進場到出場，藍色＝持倉中；虛線＝初始停損，橘線＝目前停損。滑過色塊看細節。` : `${state.coin} 在 ${state.ver} 還沒有交易。`;
    };
    draw(); let rz; let lastW = box.clientWidth; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (box.clientWidth !== lastW) { lastW = box.clientWidth; draw(); } }, 150); });
  })();
}

// 方向表：最近 14 天，沒記到的日子標出來
const dmap = new Map(dirs.map((r) => [r['日期'], r]));
const days = []; for (let k = 13; k >= 0; k--) { const d = new Date(Date.now() + 8 * 3600e3 - k * 86400e3).toISOString().slice(0, 10); if (d >= '2026-12-08') days.push(d); }
const chip = (v) => `<span class="chip ${v === '只做多' ? 'long' : v === '只做空' ? 'short' : v ? 'flat' : 'miss'}">${esc(v || '沒記到')}</span>`;
const fmtR = (x) => (x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(2) + 'R');
const progress = Math.min(1, closed.length / 50);
const alarm = total <= -15;

// 版面用（2026-12-21 改版）：上方各版本卡片、持倉中卡片（同一張單被多個版本持有時合併，標上版本）
const VKEYS = VERSIONS.map((v) => v[0]);
// 回測平均每筆 [舊行情 2020～2023-02（研究時沒用過）, 近年 2023-03～2026-12]：Binance 原 5 幣、已扣全部成本，算法見 research/自有系統/r21_bt.mjs
const BT = { v1: [0.17, 0.09], v2: [0.11, 0.16], v3: [0, 0.22], v3b: [0.27, 0.35], v3c: [0.14, 0.62], v4: [0.28, 0.47], v5: [0.12, 0.85] };
const btR = (x) => (x > 0 ? '+' : '') + x.toFixed(2);
const VCARDS = [[...VERSIONS[0].slice(0, 2), S1], [...VERSIONS[1].slice(0, 2), S2], [...VERSIONS[2].slice(0, 2), S3], [...VERSIONS[3].slice(0, 2), S3b], [...VERSIONS[4].slice(0, 2), S3c], [...VERSIONS[5].slice(0, 2), S4], [...VERSIONS[6].slice(0, 2), S5]];
const openMap = new Map();
for (const [k, , T] of VERSIONS) for (const t of T) { if (t['狀態'] !== '持倉中') continue;
  const id = [t['幣種'], t['方向'], t['進場時間'], t['進場價'], t['初始停損'], t['目前停損']].join('|');
  if (!openMap.has(id)) openMap.set(id, { c: t['幣種'], d: t['方向'], e: t['進場時間'], ep: t['進場價'], is: t['初始停損'], cs: t['目前停損'], vers: [] });
  openMap.get(id).vers.push(k); }
const openCards = [...openMap.values()].sort((a, b) => b.e.localeCompare(a.e) || a.c.localeCompare(b.c));

const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>趨勢領航儀表板</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500;600;700&family=Noto+Sans+TC:wght@400;500;700&display=swap" rel="stylesheet">
<style>
/* 2026-12-22 第三版：交易日誌風格（米白紙感、深墨綠字、克制配色）。只改外觀。
   2026-12-23 第四版（參考 ChatGPT 建議）：白卡片、柔和紅綠、三個分頁、迷你曲線用版本色、空持倉縮成一行、長說明收合。 */
:root{--bg:#f3f2ec;--card:#ffffff;--card2:#f7f6f1;--ink:#252c27;--ink2:#3a433c;--mute:#85877f;--line:#e7e5dd;--line2:#d9d7cd;
--long:#438568;--short:#b86b60;--flat:#969990;--accent:#315d49;--warn:#b7801a;
--s1:#1d3a2a;--s2:#c0704f;--s3:#4b7a8f;--s4:#b8952a;--s5:#8b6fa6;--s6:#6f9a5d;--s7:#3d5c96;
--num:"Plus Jakarta Sans","Noto Sans TC",system-ui,sans-serif;--r:18px}
*{box-sizing:border-box}html{background:var(--bg)}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif;-webkit-font-smoothing:antialiased;font-feature-settings:"tnum"}
main{max-width:1180px;margin:0 auto;padding:32px 22px 64px}
.top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 16px;margin-bottom:26px}
.brand{display:flex;align-items:center;gap:14px}.logo{width:44px;height:44px;border-radius:13px;background:var(--accent);color:#e9efe3;display:grid;place-items:center;font-weight:700;font-size:20px;box-shadow:0 6px 16px -6px rgba(29,58,42,.6)}
h1{font-size:23px;margin:0;letter-spacing:.02em;font-weight:700}.sub{color:var(--mute);font-size:12.5px;margin:2px 0 0}
.upd{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink2);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:6px 14px}.upd::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--long);box-shadow:0 0 0 3px color-mix(in srgb,var(--long) 20%,transparent)}
h2{font-size:15px;margin:0 0 14px;color:var(--ink);font-weight:700;display:flex;align-items:baseline;gap:8px}h2 small{color:var(--mute);font-weight:400;font-size:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:22px;margin-bottom:20px;box-shadow:0 1px 0 rgba(20,32,26,.03),0 10px 30px -18px rgba(20,32,26,.18)}
.pos{color:var(--long)}.neg{color:var(--short)}
/* 版本卡片 */
.vers{display:grid;gap:12px;grid-template-columns:repeat(7,1fr);margin-bottom:20px}
.ver{all:unset;box-sizing:border-box;cursor:pointer;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 14px 12px;display:flex;flex-direction:column;gap:2px;transition:border-color .15s,box-shadow .15s,transform .15s}
.ver:hover{transform:translateY(-1px);border-color:var(--line2)}.ver.on{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent),0 10px 24px -14px rgba(29,58,42,.55)}
.ver .k{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--mute)}.ver .k b{color:var(--ink);font-size:14px;display:flex;align-items:center;gap:6px}.ver .k b::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--c)}
.ver .v{font-family:var(--num);font-size:24px;font-weight:700;letter-spacing:-.02em;line-height:1.3}.ver .v.none{color:var(--line2)}
.ver .spark{height:34px;margin:4px 0}.ver .spark svg{width:100%;height:100%;display:block}
.ver .m{font-size:11.5px;color:var(--mute);font-family:var(--num)}.ver .m b{color:var(--ink2);font-weight:600}
.sp-line{fill:none;stroke-width:1.8;stroke-linejoin:round;stroke-linecap:round;stroke:var(--c);stroke-opacity:.7}
.ver .bt{font-size:11px;color:var(--mute);font-family:var(--num);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ver .bt b{color:var(--ink2);font-weight:600}.vnote{margin:-10px 0 18px}.vnote b{color:var(--ink2)}
/* 分頁 */
.tabs{position:sticky;top:0;z-index:5;display:flex;gap:4px;background:color-mix(in srgb,var(--bg) 88%,transparent);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);padding:8px 0 12px;margin:-6px 0 14px}
.tabs button{font:inherit;font-size:14px;font-weight:600;color:var(--mute);background:transparent;border:1px solid transparent;border-radius:999px;padding:7px 16px;cursor:pointer}.tabs button:hover{color:var(--ink)}
.tabs button[aria-selected=true]{background:var(--card);color:var(--accent);border-color:var(--line);box-shadow:0 1px 3px rgba(37,44,39,.08)}
.pane[hidden]{display:none}
.strip{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:14px 22px}.strip h2{margin:0}.strip .empty{padding:0}
.cmp{display:grid;grid-template-columns:auto 1fr 1fr;gap:8px 12px;align-items:baseline;font-size:13px;margin:4px 0 10px}.cmp .h{color:var(--mute);font-size:11.5px;text-align:right}.cmp dt{color:var(--mute)}.cmp dd{margin:0;text-align:right;font-family:var(--num);font-weight:600}.cmp dd.bt{color:var(--mute);font-weight:500}.sp-zero{stroke:var(--line2);stroke-width:1;stroke-dasharray:2 3;vector-effect:non-scaling-stroke}.sp-flat{stroke:var(--line2);stroke-width:1.5;stroke-dasharray:2 4;vector-effect:non-scaling-stroke}
/* 主區：曲線＋側欄 */
.main{display:grid;grid-template-columns:minmax(0,2.1fr) minmax(260px,1fr);gap:20px;margin-bottom:20px}.main .card{margin-bottom:0}.side{display:flex;flex-direction:column;gap:20px}
.eq-top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:6px}
.eq-k{font-size:13px;font-weight:700;color:var(--ink);display:flex;gap:8px;align-items:baseline}.eq-k span{font-weight:400;color:var(--mute);font-size:12px}
.eq-v{font-family:var(--num);font-size:40px;font-weight:700;letter-spacing:-.03em;line-height:1.15;margin:2px 0}.eq-m{font-size:12.5px;color:var(--mute);font-family:var(--num);white-space:pre}
.seg{display:inline-flex;flex-wrap:wrap;background:var(--card2);border:1px solid var(--line);border-radius:12px;padding:3px;gap:2px}
.seg button{font:inherit;font-size:12.5px;font-weight:600;color:var(--mute);background:transparent;border:0;border-radius:9px;padding:5px 11px;cursor:pointer;font-family:var(--num)}.seg button:hover{color:var(--ink)}.seg button[aria-pressed=true]{background:var(--card);color:var(--ink);box-shadow:0 1px 3px rgba(20,32,26,.14)}
.eq-grid{stroke:var(--line);stroke-width:1}.eq-zero{stroke:var(--line2);stroke-width:1;stroke-dasharray:4 4}.eq-ax{fill:var(--mute);font-size:11px;font-family:var(--num)}
.eq-line{fill:none;stroke-width:2.6;stroke-linejoin:round;stroke-linecap:round}.eq-line.up{stroke:var(--long)}.eq-line.dn{stroke:var(--short)}
.eq-g1.up{stop-color:var(--long);stop-opacity:.22}.eq-g1.dn{stop-color:var(--short);stop-opacity:.2}.eq-g2{stop-color:var(--card);stop-opacity:0}
.eq-end{stroke:var(--card);stroke-width:3}.eq-end.up{fill:var(--long)}.eq-end.dn{fill:var(--short)}
.eq-bar.up{fill:var(--long);fill-opacity:.8}.eq-bar.dn{fill:var(--short);fill-opacity:.8}
.eq-cross{stroke:var(--ink2);stroke-opacity:.25;stroke-width:1}.eq-dot{fill:var(--card);stroke:var(--ink);stroke-width:2}
.eq-empty{fill:var(--ink2);font-size:15px;font-weight:600}.eq-empty2{fill:var(--mute);font-size:12.5px}
.dirlist{list-style:none;margin:0;padding:0}.dirlist li{display:flex;justify-content:space-between;align-items:center;padding:9px 0;border-bottom:1px solid var(--line)}.dirlist li:last-child{border-bottom:0}.dirlist b{font-family:var(--num);font-size:14px;letter-spacing:.02em}
.chip{display:inline-block;padding:2px 11px;border-radius:999px;font-size:12.5px;font-weight:600;white-space:nowrap}.chip.long{color:var(--long);background:color-mix(in srgb,var(--long) 12%,transparent)}.chip.short{color:var(--short);background:color-mix(in srgb,var(--short) 12%,transparent)}.chip.flat{color:var(--flat);background:color-mix(in srgb,var(--flat) 14%,transparent)}.chip.miss{color:var(--warn);border:1px dashed var(--warn)}
.chips{display:flex;flex-wrap:wrap;gap:8px}.coin{display:flex;flex-direction:column;align-items:center;gap:6px}
.prog{font-family:var(--num);font-size:30px;font-weight:700;letter-spacing:-.02em;line-height:1.1}.prog small{font-size:14px;color:var(--mute);font-weight:500}
.bar{height:8px;background:var(--card2);border:1px solid var(--line);border-radius:6px;overflow:hidden;margin:10px 0 12px}.bar i{display:block;height:100%;background:var(--accent);border-radius:6px}
.mini{display:grid;grid-template-columns:1fr auto;gap:6px 10px;margin:0 0 6px;font-size:13px}.mini dt{color:var(--mute)}.mini dd{margin:0;text-align:right;font-family:var(--num);font-weight:600}
/* 持倉 */
.pos-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(230px,1fr))}
.pcard{background:var(--card2);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.pcard .h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}.pcard .h b{font-family:var(--num);font-size:17px}
.side-t{font-size:12px;font-weight:700;padding:2px 10px;border-radius:999px}.side-t.long{color:var(--long);background:color-mix(in srgb,var(--long) 12%,transparent)}.side-t.short{color:var(--short);background:color-mix(in srgb,var(--short) 12%,transparent)}
.pcard dl{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:0;font-size:13px;font-family:var(--num)}.pcard dt{color:var(--mute);font-family:"Noto Sans TC",sans-serif}.pcard dd{margin:0;text-align:right}
.tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:10px}.tag{font-size:11px;padding:1px 8px;border-radius:6px;background:var(--card);border:1px solid var(--line);color:var(--ink2);font-weight:600;display:inline-flex;align-items:center;gap:5px}.tag::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--t)}
/* 表格 */
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);white-space:nowrap}td{font-family:var(--num)}td:first-child{font-family:inherit}
th{color:var(--mute);font-weight:500;font-size:12px;background:var(--card2)}tr:hover td{background:color-mix(in srgb,var(--accent) 3%,transparent)}
.scroll{overflow-x:auto;border-radius:12px;border:1px solid var(--line);margin:4px 0 10px;background:var(--card)}.scroll table tr:last-child td{border-bottom:0}
svg{width:100%;height:auto}.empty{color:var(--mute);font-size:14px;padding:6px 0}
.alarm{border-color:var(--short);background:color-mix(in srgb,var(--short) 8%,var(--card))}.note{color:var(--mute);font-size:12.5px;line-height:1.75}
details.sub-t>summary{cursor:pointer;color:var(--accent);font-size:13px;font-weight:600;margin:8px 0}
/* 價格圖（沿用第二版結構，改配色） */
.viz{position:relative}.viz-grid{stroke:var(--line);stroke-width:1}.viz-ax{fill:var(--mute);font-size:10.5px;font-family:var(--num)}
.viz-controls{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;align-items:center}
.viz-seg{display:inline-flex;flex-wrap:wrap;background:var(--card2);border:1px solid var(--line);border-radius:12px;padding:3px;gap:2px}.viz-seg.vsel{margin-left:auto}
.viz-seg button{font:inherit;font-size:12.5px;font-weight:600;color:var(--mute);background:transparent;border:0;border-radius:9px;padding:5px 11px;cursor:pointer;font-family:var(--num)}.viz-seg button[aria-pressed=true]{background:var(--card);color:var(--ink);box-shadow:0 1px 3px rgba(20,32,26,.14)}
.viz-tip{position:absolute;pointer-events:none;background:var(--ink);color:#eef2ea;border-radius:12px;padding:9px 12px;font-size:12.5px;box-shadow:0 12px 30px -10px rgba(20,32,26,.5);min-width:160px;z-index:2}
.viz-tip b{display:block;margin-bottom:4px;font-size:12px;color:#aab5a8;font-weight:500}.viz-tip div{display:flex;align-items:center;gap:6px}.viz-tip span{margin-left:auto;padding-left:14px;font-family:var(--num);font-weight:700}.viz-tip .pos{color:#7fd3a5}.viz-tip .neg{color:#f1a08a}
.viz-cross{stroke:var(--ink2);stroke-opacity:.3;stroke-width:1;stroke-dasharray:3 3}.viz-pre{fill:var(--ink);fill-opacity:.035}
.viz-cu{fill:var(--long);stroke:var(--long)}.viz-cd{fill:var(--short);stroke:var(--short)}.viz-cu.w,.viz-cd.w{stroke-width:1;fill:none;stroke-opacity:.75}.viz-cu:not(.w),.viz-cd:not(.w){stroke-width:0;fill-opacity:.85}
.viz-ptag{fill:var(--ink)}.viz-ptagt{fill:#fff;font-size:10.5px;font-weight:600;font-family:var(--num)}.viz-lastu{fill:var(--long)}.viz-lastd{fill:var(--short)}.viz-stoptag{fill:var(--warn)}
.viz-z{stroke-width:1}.viz-z.win{fill:var(--long);fill-opacity:.1;stroke:var(--long);stroke-opacity:.3}.viz-z.loss{fill:var(--short);fill-opacity:.1;stroke:var(--short);stroke-opacity:.3}.viz-z.open{fill:var(--s3);fill-opacity:.12;stroke:var(--s3);stroke-opacity:.35}
.viz-zhit{fill:transparent;stroke:none;cursor:pointer}.viz-istop{stroke:var(--short);stroke-opacity:.5;stroke-width:1.2;stroke-dasharray:4 4}.viz-cstop{stroke:var(--warn);stroke-width:1.6;stroke-dasharray:5 3}
.viz-path{stroke-width:1.4;stroke-dasharray:2 3}.viz-path.win{stroke:var(--long)}.viz-path.loss{stroke:var(--short)}
.viz-x{stroke:var(--card);stroke-width:2}.viz-x.win{fill:var(--long)}.viz-x.loss{fill:var(--short)}
.viz-rp.win{fill:var(--long)}.viz-rp.loss{fill:var(--short)}.viz-rpt{fill:#fff;font-size:10.5px;font-weight:700;font-family:var(--num)}
.viz-long{fill:var(--long);stroke:var(--card);stroke-width:1.5}.viz-short{fill:var(--short);stroke:var(--card);stroke-width:1.5}.viz-skip{fill:var(--card);stroke:var(--flat);stroke-width:1.5}
@media (max-width:1000px){.vers{grid-template-columns:repeat(4,1fr)}.main{grid-template-columns:1fr}.side{display:grid;grid-template-columns:1fr 1fr}}
@media (max-width:640px){main{padding:20px 14px 44px}.vers{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;gap:10px;margin:0 -14px 18px;padding:2px 14px 6px;scrollbar-width:none}.vers::-webkit-scrollbar{display:none}.ver{flex:0 0 46%;scroll-snap-align:start}.ver .v{font-size:21px}.side{grid-template-columns:1fr}.card{padding:16px;border-radius:16px}.eq-v{font-size:32px}.eq-m{white-space:normal}
.dirlist{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}.dirlist li{flex-direction:column;gap:6px;padding:4px 0;border:0}.dirlist .chip{padding:2px 8px;font-size:12px}.pos-grid{grid-template-columns:repeat(2,1fr);gap:8px}.pcard{padding:11px}.pcard .h b{font-size:15px}.pcard dl{font-size:12px;gap:2px 6px}.viz-seg.vsel{margin-left:0}h1{font-size:20px}}
</style></head><body><main>
<header class="top"><div class="brand"><div class="logo">趨</div><div><h1>趨勢領航</h1><p class="sub">實盤追蹤・BingX 永續 4H・2026-12-08 起・R 已扣手續費／資金費／滑價</p></div></div><div class="upd">更新 ${esc(latest?.runAt || '—')}</div></header>
${alarm ? `<div class="card alarm"><b>累計已虧到 ${total.toFixed(1)}R，達到 −15R 停下檢查門檻：先暫停照策略下單，等月度檢討。</b></div>` : ''}
${latest?.errors?.length ? `<div class="card alarm">上次執行有錯誤：${esc(latest.errors.join('；'))}</div>` : ''}
<nav class="tabs" role="tablist"><button role="tab" data-tab="ov" aria-selected="true">總覽</button><button role="tab" data-tab="tr" aria-selected="false">交易明細</button><button role="tab" data-tab="info" aria-selected="false">版本與說明</button></nav>
<div class="pane" data-pane="ov">
<div class="vers">${VCARDS.map(([k, desc, S], i) => `<div class="ver" role="button" tabindex="0" data-k="${k}" title="${esc(desc)}" style="--c:var(--s${i + 1})"><div class="k"><b>${k}</b><span>${S.n} 筆</span></div><div class="v ${S.n ? (S.total >= 0 ? 'pos' : 'neg') : 'none'}">${S.n ? fmtR(S.total) : '—'}</div><div class="spark"></div><div class="m">勝率 <b>${S.win == null ? '—' : Math.round(S.win * 100) + '%'}</b>・持倉 <b>${S.open}</b></div><div class="bt">每筆 <b>${S.n ? (S.avg >= 0 ? '+' : '') + S.avg.toFixed(2) : '—'}</b></div><div class="bt" title="回測平均每筆 R：舊行情 2020～2022／近年 2023～2026">回測 ${btR(BT[k][0])}／${btR(BT[k][1])}</div></div>`).join('')}</div>
<p class="note vnote">回測兩個數字是平均每筆 R：<b>舊行情 2020～2022</b>／近年 2023～2026。舊行情是設計策略時沒用過的資料，比較可信。</p>
<div class="main">
<section class="card"><div class="viz" id="viz-cum"></div><p class="note">橫軸是第幾筆交易（依出場順序），下方長條是每一筆的 R。點上方版本卡片也能切換。樣本還很少，現在的高低主要反映運氣。</p></section>
<aside class="side">
<section class="card"><h2>今日方向 <small>v1 台灣 20:00 檢查</small></h2><ul class="dirlist">${COINS.map((c) => `<li><b>${c}</b>${chip(today[c])}</li>`).join('')}</ul></section>
<section class="card"><h2>v1 樣本進度</h2><div class="prog">${closed.length}<small> / 50 筆</small></div><div class="bar"><i style="width:${(progress * 100).toFixed(0)}%"></i></div><dl class="cmp"><span></span><span class="h">實盤</span><span class="h">回測（含成本）</span><dt>平均每筆</dt><dd class="${avg == null ? '' : avg >= 0 ? 'pos' : 'neg'}">${fmtR(avg)}</dd><dd class="bt">${btR(Math.min(...BT.v1))}～${Math.max(...BT.v1).toFixed(2)}R</dd><dt>勝率</dt><dd>${win == null ? '—' : Math.round(win * 100) + '%'}</dd><dd class="bt">${Math.round(BACKTEST.win * 100)}%</dd><dt>帳戶（每筆 0.5%）</dt><dd class="${total >= 0 ? 'pos' : 'neg'}">${total >= 0 ? '+' : ''}${(total * 0.5).toFixed(1)}%</dd><dd class="bt"></dd></dl><p class="note">勝率約 38% 的策略連虧 5～6 筆很正常；50 筆前不要因短期表現改規則。</p></section>
</aside>
</div>
${openCards.length ? `<section class="card"><h2>持倉中 <small>${openCards.length} 張單・標籤是持有這張單的版本</small></h2><div class="pos-grid">${openCards.map((o) => `<div class="pcard"><div class="h"><b>${esc(o.c)}</b><span class="side-t ${o.d === '多' ? 'long' : 'short'}">${o.d === '多' ? '做多' : '做空'}</span></div><dl><dt>進場</dt><dd>${esc(o.ep)}</dd><dt>初始停損</dt><dd>${esc(o.is)}</dd><dt>目前停損</dt><dd>${esc(o.cs || '—')}</dd><dt>進場時間</dt><dd>${esc(o.e.slice(5))}</dd></dl><div class="tags">${o.vers.map((v) => `<span class="tag" style="--t:var(--s${VKEYS.indexOf(v) + 1})">${v}</span>`).join('')}</div></div>`).join('')}</div></section>` : '<section class="card strip"><h2>持倉中 <small>0 張單</small></h2><span class="empty">目前全部空手，等下一個符合方向的進場時間。</span></section>'}
</div>
<div class="pane" data-pane="tr" hidden>
<section class="card"><h2>價格圖與進出場 <small>4H</small></h2><div class="viz" id="viz-px"></div></section>
<section class="card"><h2>v1 交易紀錄</h2>${trades.length ? `<div class="scroll"><table><tr><th>進場時間</th><th>幣種</th><th>方向</th><th>進場價</th><th>初始停損</th><th>狀態</th><th>出場時間</th><th>出場價</th><th>R</th><th>備註</th></tr>${[...trades].reverse().map((t) => { const r = t['R(扣全部成本)']; return `<tr><td>${esc(t['進場時間'])}</td><td>${esc(t['幣種'])}</td><td class="${t['方向'] === '多' ? 'pos' : 'neg'}">${esc(t['方向'])}</td><td>${esc(t['進場價'])}</td><td>${esc(t['初始停損'])}</td><td>${esc(t['狀態'])}</td><td>${esc(t['出場時間'])}</td><td>${esc(t['出場價'])}</td><td class="${r === '' ? '' : +r >= 0 ? 'pos' : 'neg'}">${r === '' ? '' : fmtR(+r)}</td><td>${esc(t['備註'])}</td></tr>`; }).join('')}</table></div>` : '<div class="empty">還沒有交易。第一筆會在方向符合的那天 20:00 出現。</div>'}</section>
<section class="card"><h2>最近 14 天方向</h2><div class="scroll"><table><tr><th>日期</th>${COINS.map((c) => `<th>${c}</th>`).join('')}</tr>${[...days].reverse().map((d) => { const r = dmap.get(d); return `<tr><td>${d}</td>${COINS.map((c) => `<td>${chip(r?.[c])}</td>`).join('')}</tr>`; }).join('')}</table></div><p class="note">「沒記到」代表那天自動更新沒有跑到；交易會在下次執行時自動補上，只有方向會缺。</p></section>
</div>
<div class="pane" data-pane="info" hidden>
<section class="card"><h2>各版本比較表 <small>並行觀察，都從 2026-12-08 起算</small></h2>
<div class="scroll"><table><tr><th></th><th>進場</th><th>初始停損</th><th>已結束</th><th>累計 R</th><th>平均每筆</th><th>勝率</th><th>持倉中</th><th>回測・舊行情</th><th>回測・近年</th></tr>
<tr><td><b>v1</b></td><td>台灣 20:00</td><td>3×ATR</td><td>${S1.n}</td><td class="${S1.total >= 0 ? 'pos' : 'neg'}">${fmtR(S1.total)}</td><td>${fmtR(S1.avg)}</td><td>${S1.win == null ? '—' : Math.round(S1.win * 100) + '%'}</td><td>${S1.open}</td><td>${btR(BT.v1[0])}R</td><td>${btR(BT.v1[1])}R</td></tr>
<tr><td><b>v2</b></td><td>台灣 08:00</td><td>1.5×ATR</td><td>${S2.n}</td><td class="${S2.total >= 0 ? 'pos' : 'neg'}">${fmtR(S2.total)}</td><td>${fmtR(S2.avg)}</td><td>${S2.win == null ? '—' : Math.round(S2.win * 100) + '%'}</td><td>${S2.open}</td><td>${btR(BT.v2[0])}R</td><td>${btR(BT.v2[1])}R</td></tr>
<tr><td><b>v3</b></td><td>同 v2，紅綠燈同向少於 3 燈不做</td><td>1.5×ATR</td><td>${S3.n}</td><td class="${S3.total >= 0 ? 'pos' : 'neg'}">${fmtR(S3.total)}</td><td>${fmtR(S3.avg)}</td><td>${S3.win == null ? '—' : Math.round(S3.win * 100) + '%'}</td><td>${S3.open}</td><td>${btR(BT.v3[0])}R</td><td>${btR(BT.v3[1])}R</td></tr>
<tr><td><b>v3b</b></td><td>同 v3，移動停損 4×ATR</td><td>1.5×ATR</td><td>${S3b.n}</td><td class="${S3b.total >= 0 ? 'pos' : 'neg'}">${fmtR(S3b.total)}</td><td>${fmtR(S3b.avg)}</td><td>${S3b.win == null ? '—' : Math.round(S3b.win * 100) + '%'}</td><td>${S3b.open}</td><td>${btR(BT.v3b[0])}R</td><td>${btR(BT.v3b[1])}R</td></tr>
<tr><td><b>v3c</b></td><td>同 v3b，波動太大不做</td><td>1.5×ATR</td><td>${S3c.n}</td><td class="${S3c.total >= 0 ? 'pos' : 'neg'}">${fmtR(S3c.total)}</td><td>${fmtR(S3c.avg)}</td><td>${S3c.win == null ? '—' : Math.round(S3c.win * 100) + '%'}</td><td>${S3c.open}</td><td>${btR(BT.v3c[0])}R</td><td>${btR(BT.v3c[1])}R</td></tr>
<tr><td><b>v4</b></td><td>同 v2（不看燈），移動 4×ATR，波動太大不做</td><td>1.5×ATR</td><td>${S4.n}</td><td class="${S4.total >= 0 ? 'pos' : 'neg'}">${fmtR(S4.total)}</td><td>${fmtR(S4.avg)}</td><td>${S4.win == null ? '—' : Math.round(S4.win * 100) + '%'}</td><td>${S4.open}</td><td>${btR(BT.v4[0])}R</td><td>${btR(BT.v4[1])}R</td></tr>
<tr><td><b>v5</b></td><td>同 v4，只做跟上週 K 棒顏色相反的方向</td><td>1.5×ATR</td><td>${S5.n}</td><td class="${S5.total >= 0 ? 'pos' : 'neg'}">${fmtR(S5.total)}</td><td>${fmtR(S5.avg)}</td><td>${S5.win == null ? '—' : Math.round(S5.win * 100) + '%'}</td><td>${S5.open}</td><td>${btR(BT.v5[0])}R</td><td>${btR(BT.v5[1])}R</td></tr></table></div>
<p class="note">回測是 Binance 原 5 幣、已扣手續費＋資金費＋滑價。<b>舊行情（2020～2023 年 2 月）是設計策略時沒用過的資料，比較可信</b>；近年（2023 年 3 月～2026）是拿來設計策略的資料，數字容易偏漂亮，兩欄差越多越可能是剛好貼合近年。v2 停損只有 v1 的一半寬，所以同樣 1R 的部位是 v1 的兩倍大；比較時看累計 R 和回撤，不要只看勝率。</p>
<details class="sub-t"><summary>各版本規則與回測細節</summary>
<p class="note"><b>2026-12-25 用舊行情重新檢驗的結論</b>（39 個幣、規則完全不調）：只有「移動停損放寬到 4×ATR」新舊行情都有效（v3b、v3c、v4、v5 都有用到）。紅綠燈、波動過濾、上週 K 逆向這三個過濾，都只在 2023～2026 有效，舊行情沒有幫助。v5 在近年最漂亮，但在舊行情裡，被它擋掉的單反而賺更多。目前沒有任何版本達到「非常可以」的標準。</p>
<p class="note">v3b（2026-12-19 加入）＝ v3 但移動停損放寬到 4×ATR。v3c（同日加入）＝ v3b 再加波動過濾：進場前 4H 的 ATR%（ATR÷價格）高於該幣過去 360 天的前三分之一就不做。v4（同日加入）＝ v2 不看紅綠燈、移動 4×ATR、波動百分位高於 60% 不做。v5（2026-12-20 加入）＝ v4 再加一條：上一根週 K（週一 08:00 台灣時間換週）是紅 K 才做多、綠 K 才做空。</p>
<p class="note">v3（2026-12-19 加入）＝ v2 的每一筆，進場當下自有紅綠燈（D/4h/1h/30m/15m，跟付費紅綠燈逐根 100% 吻合）跟方向同色的少於 3 個就整筆不做。目前已跳過 ${skipped3.length} 筆${skipped3.length ? '：' + skipped3.map((t) => esc(t['進場時間'].slice(5) + ' ' + t['幣種'] + ' ' + t['v3'])).join('；') : ''}。</p>
<p class="note">v2 停損只有 v1 的一半寬，所以同樣 1R 的部位是 v1 的兩倍大。比較時看累計 R 和回撤，不要只看勝率；v2 勝率約 31%，回測裡出現過連虧 20 筆以上。</p></details>
${tradesV2.length ? `<details class="sub-t"><summary>展開 v2 每筆明細（${tradesV2.length} 筆）</summary><div class="scroll"><table><tr><th>v2 進場時間</th><th>幣種</th><th>方向</th><th>進場價</th><th>初始停損</th><th>目前停損</th><th>狀態</th><th>出場價</th><th>R</th></tr>${[...tradesV2].reverse().map((t) => { const r = t['R(扣全部成本)']; return `<tr><td>${esc(t['進場時間'])}</td><td>${esc(t['幣種'])}</td><td class="${t['方向'] === '多' ? 'pos' : 'neg'}">${esc(t['方向'])}</td><td>${esc(t['進場價'])}</td><td>${esc(t['初始停損'])}</td><td>${esc(t['目前停損'])}</td><td>${esc(t['狀態'])}</td><td>${esc(t['出場價'])}</td><td class="${r === '' ? '' : +r >= 0 ? 'pos' : 'neg'}">${r === '' ? '' : fmtR(+r)}</td></tr>`; }).join('')}</table></div></details>` : ''}
</section>
<section class="card"><h2>黃金（實驗觀察，2026-12-13 起；不算進上面的 v1/v2 比較）</h2>
<div class="chips"><div class="coin"><b>今日方向</b>${chip(latest?.gold?.direction)}</div></div>
<div class="scroll"><table><tr><th></th><th>已結束</th><th>累計 R</th><th>平均每筆</th><th>勝率</th><th>持倉中</th></tr>
${[['v1（20:00 進、3×ATR）', G1], ['v2（08:00 進、1.5×ATR）', G2]].map(([k, g]) => `<tr><td><b>${k}</b></td><td>${g.n}</td><td class="${g.total >= 0 ? 'pos' : 'neg'}">${fmtR(g.total)}</td><td>${fmtR(g.avg)}</td><td>${g.win == null ? '—' : Math.round(g.win * 100) + '%'}</td><td>${g.open}</td></tr>`).join('')}</table></div>
${goldT.length || goldT2.length ? `<div class="scroll"><table><tr><th>版本</th><th>進場時間</th><th>方向</th><th>進場價</th><th>初始停損</th><th>目前停損</th><th>狀態</th><th>出場價</th><th>R</th></tr>${[...goldT.map((t) => ['v1', t]), ...goldT2.map((t) => ['v2', t])].sort((a, b) => b[1]['進場時間'].localeCompare(a[1]['進場時間'])).map(([v, t]) => { const r = t['R(扣全部成本)']; return `<tr><td>${v}</td><td>${esc(t['進場時間'])}</td><td class="${t['方向'] === '多' ? 'pos' : 'neg'}">${esc(t['方向'])}</td><td>${esc(t['進場價'])}</td><td>${esc(t['初始停損'])}</td><td>${esc(t['目前停損'])}</td><td>${esc(t['狀態'])}</td><td>${esc(t['出場價'])}</td><td class="${r === '' ? '' : +r >= 0 ? 'pos' : 'neg'}">${r === '' ? '' : fmtR(+r)}</td></tr>`; }).join('')}</table></div>` : '<div class="empty">還沒有黃金交易。</div>'}
${latest?.gold?.preOpen?.length ? `<p class="note">開始觀察前就已持有、不計分的部位（照「一次一筆」規則，它出場前不會有新進場）：${latest.gold.preOpen.map((p) => `${esc(p.ver)} ${esc(p.entryTime)} ${esc(p.dir)} @${esc(p.entry)}，目前停損 ${esc(p.stop)}`).join('；')}</p>` : ''}
<p class="note">BingX 黃金永續（NCCOGOLD2USD），方向和停損規則跟幣一樣；黃金週末休市，所以日 K 和 ATR 只用週一～週五，週末不進場（但週末報價打到停損一樣算出場）。研究結果：近 2 年回測為正（v2 約 +0.23R），但拉長到 2020 年起約 0～−0.10R，多半是黃金這兩年大漲造成的；這裡只是觀察，樣本要到約 50 筆才有意義。</p></section>
${v2 ? `<section class="card"><h2>v2 研究進度</h2><p>${esc(v2.結論)}</p><p class="note">更新：${esc(v2.日期)}</p></section>` : ''}
<p class="note">R 已扣：來回手續費 0.1%、BingX 實際資金費率（持倉期間每次結算，多單付／空單收）、滑價（進場 0.02%、停損出場 0.05%）。交易表的「資金費」「滑價」欄是各自佔幾 R（正數代表收到）。</p>
</div>
<p class="note">研究與紀錄用途，不是投資建議。資料夾：D:\\Projects\\趨勢指標</p>
</main>
<script>(function(){var tabs=[].slice.call(document.querySelectorAll('.tabs button')),panes=[].slice.call(document.querySelectorAll('.pane'));
function show(k,push){if(!panes.some(function(p){return p.dataset.pane===k}))k='ov';tabs.forEach(function(b){b.setAttribute('aria-selected',b.dataset.tab===k)});panes.forEach(function(p){p.hidden=p.dataset.pane!==k});
if(push)history.replaceState(null,'',k==='ov'?location.pathname:'#'+k);window.dispatchEvent(new Event('resize'));}
tabs.forEach(function(b){b.addEventListener('click',function(){show(b.dataset.tab,true);window.scrollTo({top:0})})});show((location.hash||'#ov').slice(1),false);})();</script>
<script type="application/json" id="viz-data">${vizJson}</script>
<script>(${vizClient.toString()})();</script>
</body></html>`;
writeFileSync(join(ROOT, '儀表板.html'), html, 'utf8');
console.log('儀表板已更新：儀表板.html');
