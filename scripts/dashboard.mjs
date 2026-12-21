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

  // ── 1. 各版本累計 R ──────────────────────────────────────────────
  (() => {
    const box = document.getElementById('viz-cum'); if (!box) return;
    const series = V.versions.map((v, i) => {
      const closed = v.trades.filter((t) => t.st === '已出場' && t.r != null).sort((a, b) => a.x - b.x);
      let y = 0; const pts = [{ t: V.start, y: 0 }];
      for (const t of closed) { y += t.r; const q = pts[pts.length - 1]; if (q.t === t.x) q.y = +y.toFixed(2); else pts.push({ t: t.x, y: +y.toFixed(2) }); }
      return { key: v.key, desc: v.desc, color: `var(--s${i + 1})`, pts, last: y, n: closed.length, on: true };
    });
    const legend = document.createElement('div'); legend.className = 'viz-legend'; box.appendChild(legend);
    const svg = el('svg', { role: 'img', 'aria-label': '各版本累計 R 曲線' }, box);
    const tp = tip(box);
    let W = 760, H = 400; const L = 40, R = 92, T = 14, B = 28;
    const draw = () => {
      W = Math.max(320, Math.round(box.clientWidth)); H = W < 560 ? 300 : 400; svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      svg.replaceChildren();
      // 2026-12-22 改版：沒有交易的版本不畫（另外註明）、完全相同的線合併、階梯線（R 在出場那刻才實現）＋出場點
      const on = series.filter((s) => s.on && s.n > 0), empty = series.filter((s) => s.n === 0).map((s) => s.key);
      const groups = []; for (const s of on) { const k = JSON.stringify(s.pts); let g = groups.find((x) => x.k === k); if (!g) groups.push((g = { k, ss: [], pts: s.pts, last: s.last })); g.ss.push(s); }
      const ys = [0, ...on.flatMap((s) => s.pts.map((p) => p.y))]; let lo = Math.min(...ys), hi = Math.max(...ys); const pad = Math.max(0.5, (hi - lo) * 0.12); hi += pad; lo -= pad;
      const RR = W < 560 ? 116 : 124;
      const t0 = V.start, t1 = V.now, X = (t) => L + (t - t0) / (t1 - t0) * (W - L - RR), Y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
      for (const v of nice(lo, hi, W < 560 ? 4 : 6)) { el('line', { x1: L, x2: W - RR, y1: Y(v), y2: Y(v), class: v === 0 ? 'viz-zero' : 'viz-grid' }, svg); el('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'viz-ax' }, svg).textContent = (v > 0 ? '+' : '') + v + 'R'; }
      const days = Math.max(1, Math.round((t1 - t0) / 86400 / (W < 560 ? 4 : 7)));
      for (let t = t0; t <= t1; t += days * 86400) el('text', { x: X(t), y: H - 8, 'text-anchor': 'middle', class: 'viz-ax' }, svg).textContent = tw(t);
      const path = (g) => { let d = ''; g.pts.forEach((p, i) => { d += i ? `H${X(p.t).toFixed(1)}V${Y(p.y).toFixed(1)}` : `M${X(p.t).toFixed(1)},${Y(p.y).toFixed(1)}`; }); return d + `H${X(t1).toFixed(1)}`; };
      for (const g of groups) g.ss.forEach((s, j) => el('path', { d: path(g), class: 'viz-line', stroke: s.color, ...(j ? { 'stroke-dasharray': `8 ${8 * g.ss.length - 8}`, 'stroke-dashoffset': -8 * j } : {}) }, svg));
      for (const g of groups) for (const p of g.pts.slice(1)) el('circle', { cx: X(p.t), cy: Y(p.y), r: 3.2, fill: g.ss[0].color, stroke: 'var(--card)', 'stroke-width': 1.5 }, svg);
      if (empty.length) el('text', { x: L + 6, y: T + 12, class: 'viz-ax' }, svg).textContent = `${empty.join('、')}：還沒有已結束的交易（未畫線）`;
      // 右端標籤（相同的線合併成一個，避免重疊）
      const labs = groups.map((g) => ({ g, y: Y(g.last) })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 18) labs[i].y = labs[i - 1].y + 18;
      const over = labs.length ? labs[labs.length - 1].y - (H - B) : 0; if (over > 0) labs.forEach((l) => (l.y -= over));
      for (const l of labs) { const x0 = W - RR + 8; l.g.ss.forEach((s, j) => el('circle', { cx: x0 + j * 7, cy: l.y, r: 3.5, fill: s.color }, svg)); el('text', { x: x0 + l.g.ss.length * 7 + 4, y: l.y + 4, class: 'viz-end' }, svg).textContent = `${l.g.ss.map((s) => s.key).join('・')} ${fR(l.g.last)}`; }
      const cross = el('line', { y1: T, y2: H - B, class: 'viz-cross', visibility: 'hidden' }, svg);
      const hit = el('rect', { x: L, y: 0, width: W - L - RR, height: H, fill: 'transparent' }, svg);
      const move = (ev) => {
        const p = svgPt(svg, ev); const t = t0 + (p.x - L) / (W - L - RR) * (t1 - t0); if (t < t0 || t > t1) return leave();
        cross.setAttribute('x1', p.x); cross.setAttribute('x2', p.x); cross.setAttribute('visibility', 'visible');
        const rows = groups.map((g) => { let y = 0; for (const q of g.pts) if (q.t <= t) y = q.y; return { g, y }; }).sort((a, b) => b.y - a.y);
        tp.innerHTML = `<b>${twFull(t)}</b>` + rows.map((r) => `<div>${r.g.ss.map((s) => `<i style="background:${s.color}"></i>`).join('')}${r.g.ss.map((s) => s.key).join('・')}<span>${fR(r.y)}</span></div>`).join('');
        place(tp, box, p.px, p.py + legend.offsetHeight);
      };
      const leave = () => { tp.hidden = true; cross.setAttribute('visibility', 'hidden'); };
      hit.addEventListener('pointermove', move); hit.addEventListener('pointerleave', leave);
    };
    for (const s of series) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'viz-key'; b.setAttribute('aria-pressed', 'true'); b.title = s.desc;
      b.innerHTML = `<i style="background:${s.color}"></i>${s.key}<small>${s.n} 筆</small>`; if (!s.n) { b.disabled = true; b.classList.add('none'); }
      b.onclick = () => { if (series.filter((x) => x.on).length === 1 && s.on) return; s.on = !s.on; b.setAttribute('aria-pressed', String(s.on)); draw(); };
      legend.appendChild(b);
    }
    draw(); let rz; let lastW = box.clientWidth; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (box.clientWidth !== lastW) { lastW = box.clientWidth; draw(); } }, 150); });
  })();

  // ── 2. 價格圖 + 進出場 ───────────────────────────────────────────
  (() => {
    const box = document.getElementById('viz-px'); if (!box) return;
    const coins = Object.keys(V.prices); if (!coins.length) { box.textContent = '還沒有價格資料（下次自動更新後出現）。'; return; }
    const state = { coin: coins[0], ver: V.defaultVer };
    const bar = document.createElement('div'); bar.className = 'viz-controls'; box.appendChild(bar);
    const coinGrp = document.createElement('div'); coinGrp.className = 'viz-seg'; coinGrp.setAttribute('role', 'group'); coinGrp.setAttribute('aria-label', '幣種'); bar.appendChild(coinGrp);
    for (const c of coins) { const b = document.createElement('button'); b.type = 'button'; b.textContent = c; b.onclick = () => { state.coin = c; draw(); }; coinGrp.appendChild(b); }
    const sel = document.createElement('select'); sel.setAttribute('aria-label', '版本'); for (const v of V.versions) { const o = document.createElement('option'); o.value = v.key; o.textContent = `${v.key}・${v.desc}`; sel.appendChild(o); } sel.value = state.ver; sel.onchange = () => { state.ver = sel.value; draw(); }; bar.appendChild(sel);
    const svg = el('svg', { role: 'img' }, box);
    const note = document.createElement('p'); note.className = 'note'; box.appendChild(note);
    const tp = tip(box);
    let W = 760, H = 340; const L = 8, R = 64, T = 14, B = 28;
    const draw = () => {
      W = Math.max(320, Math.round(box.clientWidth)); H = W < 560 ? 300 : 340; svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
      [...coinGrp.children].forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === state.coin)));
      svg.replaceChildren(); tp.hidden = true;
      const K = V.prices[state.coin]; const ver = V.versions.find((v) => v.key === state.ver);
      const trades = ver.trades.filter((t) => t.c === state.coin);
      svg.setAttribute('aria-label', `${state.coin} 4H 價格與 ${state.ver} 進出場`);
      const step = 4 * 3600, t0 = K[0][0], t1 = K[K.length - 1][0] + step;
      let lo = Math.min(...K.map((k) => k[3])), hi = Math.max(...K.map((k) => k[2]));
      for (const t of trades) if (t.st !== '跳過' && t.e >= t0) { lo = Math.min(lo, t.is, t.cs ?? t.is); hi = Math.max(hi, t.is, t.cs ?? t.is); }
      const pad = (hi - lo) * 0.05; lo -= pad; hi += pad;
      const X = (t) => L + (t - t0) / (t1 - t0) * (W - L - R), Y = (v) => T + (hi - v) / (hi - lo) * (H - T - B), cw = Math.max(1.5, (W - L - R) / K.length * 0.62);
      for (const v of nice(lo, hi, 6)) { el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'viz-grid' }, svg); el('text', { x: W - R + 6, y: Y(v) + 4, class: 'viz-ax' }, svg).textContent = fP(v); }
      const days = Math.max(1, Math.round((t1 - t0) / 86400 / (W < 560 ? 4 : 6)));
      for (let t = Math.ceil((t0 + 8 * 3600) / 86400) * 86400 - 8 * 3600; t <= t1; t += days * 86400) el('text', { x: X(t), y: H - 8, 'text-anchor': 'middle', class: 'viz-ax' }, svg).textContent = tw(t);
      el('line', { x1: X(V.start), x2: X(V.start), y1: T, y2: H - B, class: 'viz-start' }, svg);
      const cg = el('g', {}, svg);
      for (const k of K) { const x = X(k[0] + step / 2), up = k[4] >= k[1]; el('line', { x1: x, x2: x, y1: Y(k[2]), y2: Y(k[3]), class: 'viz-wick' }, cg); el('rect', { x: x - cw / 2, y: Y(Math.max(k[1], k[4])), width: cw, height: Math.max(1, Math.abs(Y(k[1]) - Y(k[4]))), class: up ? 'viz-up' : 'viz-dn' }, cg); }
      const last = K[K.length - 1];
      const cross = el('line', { y1: T, y2: H - B, class: 'viz-cross', visibility: 'hidden' }, svg);
      const hit = el('rect', { x: L, y: 0, width: W - L - R, height: H, fill: 'transparent' }, svg);
      hit.addEventListener('pointermove', (ev) => { const p = svgPt(svg, ev); const i = Math.max(0, Math.min(K.length - 1, Math.floor((p.x - L) / (W - L - R) * K.length))); const k = K[i]; const x = X(k[0] + step / 2); cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible'); tp.innerHTML = `<b>${twFull(k[0])}（4H 開盤）</b><div>開 <span>${fP(k[1])}</span></div><div>高 <span>${fP(k[2])}</span></div><div>低 <span>${fP(k[3])}</span></div><div>收 <span>${fP(k[4])}</span></div>`; place(tp, box, p.px, p.py + bar.offsetHeight); });
      hit.addEventListener('pointerleave', () => { tp.hidden = true; cross.setAttribute('visibility', 'hidden'); });
      const tg = el('g', {}, svg); let shown = 0;
      for (const t of trades) {
        if (t.e < t0) continue; shown++;
        const xe = X(t.e), ye = Y(t.ep), long = t.d > 0;
        const tri = (cls) => el('path', { d: long ? `M${xe},${ye + 3}l-6,11h12z` : `M${xe},${ye - 3}l-6,-11h12z`, class: cls }, tg);
        let text = `<b>${state.ver} ${state.coin} ${long ? '做多' : '做空'}</b><div>進場 ${twFull(t.e)} <span>${fP(t.ep)}</span></div><div>初始停損 <span>${fP(t.is)}</span></div>`;
        if (t.st === '跳過') { tri('viz-skip'); text += `<div>${t.why || '被過濾，不做'}</div>`; }
        else {
          const xx = t.x ? X(t.x) : X(t1), yx = t.x ? Y(t.xp) : Y(last[4]);
          el('line', { x1: xe, x2: xx, y1: Y(t.is), y2: Y(t.is), class: 'viz-istop' }, tg);
          el('line', { x1: xe, x2: xx, y1: ye, y2: yx, class: t.x ? (t.r >= 0 ? 'viz-win' : 'viz-loss') : 'viz-open' }, tg);
          tri(long ? 'viz-long' : 'viz-short');
          if (t.x) { el('circle', { cx: xx, cy: yx, r: 4.5, class: t.r >= 0 ? 'viz-xwin' : 'viz-xloss' }, tg); el('text', { x: xx, y: long === (t.r >= 0) ? yx - 9 : yx + 17, 'text-anchor': 'middle', class: 'viz-rl' }, tg).textContent = fR(t.r); text += `<div>出場 ${twFull(t.x)} <span>${fP(t.xp)}</span></div><div>結果 <span>${fR(t.r)}</span></div>`; }
          else { el('line', { x1: xx - 30, x2: xx, y1: Y(t.cs), y2: Y(t.cs), class: 'viz-cstop' }, tg); el('text', { x: xx - 32, y: Y(t.cs) + 4, 'text-anchor': 'end', class: 'viz-rl' }, tg).textContent = '停損 ' + fP(t.cs); text += `<div>持倉中，目前停損 <span>${fP(t.cs)}</span></div>`; }
        }
        const h = el('circle', { cx: xe, cy: long ? ye + 8 : ye - 8, r: 14, fill: 'transparent', class: 'viz-hit' }, tg);
        h.addEventListener('pointerenter', (ev) => { const p = svgPt(svg, ev); tp.innerHTML = text; place(tp, box, p.px, p.py + bar.offsetHeight); });
        h.addEventListener('pointerleave', () => (tp.hidden = true));
      }
      const closed = trades.filter((t) => t.st === '已出場'), sum = closed.reduce((a, t) => a + t.r, 0);
      note.textContent = shown ? `${state.coin}・${state.ver}：${trades.filter((t) => t.st !== '跳過').length} 筆（已結束 ${closed.length} 筆，合計 ${fR(sum)}）${trades.some((t) => t.st === '跳過') ? `，另有 ${trades.filter((t) => t.st === '跳過').length} 筆被過濾（空心灰三角）` : ''}。▲做多 ▼做空、虛線＝初始停損、圓點＝出場；點或滑過三角形看細節。灰色直虛線是追蹤起點 12/08。` : `${state.coin} 在 ${state.ver} 還沒有交易。`;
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
const VCARDS = [[...VERSIONS[0].slice(0, 2), S1], [...VERSIONS[1].slice(0, 2), S2], [...VERSIONS[2].slice(0, 2), S3], [...VERSIONS[3].slice(0, 2), S3b], [...VERSIONS[4].slice(0, 2), S3c], [...VERSIONS[5].slice(0, 2), S4], [...VERSIONS[6].slice(0, 2), S5]];
const openMap = new Map();
for (const [k, , T] of VERSIONS) for (const t of T) { if (t['狀態'] !== '持倉中') continue;
  const id = [t['幣種'], t['方向'], t['進場時間'], t['進場價'], t['初始停損'], t['目前停損']].join('|');
  if (!openMap.has(id)) openMap.set(id, { c: t['幣種'], d: t['方向'], e: t['進場時間'], ep: t['進場價'], is: t['初始停損'], cs: t['目前停損'], vers: [] });
  openMap.get(id).vers.push(k); }
const openCards = [...openMap.values()].sort((a, b) => b.e.localeCompare(a.e) || a.c.localeCompare(b.c));

const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>趨勢領航儀表板</title>
<style>
:root{color-scheme:dark;--bg:#0d1117;--bg2:#111823;--card:#161d29;--card2:#1b2433;--ink:#e8edf4;--mute:#8b97a8;--line:#263142;--long:#34d399;--short:#f87171;--flat:#7c8796;--accent:#60a5fa;--warn:#fbbf24;
--s1:#60a5fa;--s2:#fb923c;--s3:#2dd4bf;--s4:#facc15;--s5:#f472b6;--s6:#4ade80;--s7:#a78bfa}
*{box-sizing:border-box}html{background:var(--bg)}body{margin:0;background:radial-gradient(1200px 500px at 10% -10%,#1a2a44 0%,transparent 60%),var(--bg);color:var(--ink);font:15px/1.6 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:1120px;margin:0 auto;padding:28px 18px 56px}
.top{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:8px 16px;margin-bottom:20px}
h1{font-size:24px;margin:0;letter-spacing:.02em}h1 small{font-size:13px;color:var(--mute);font-weight:500;margin-left:8px}
.sub{color:var(--mute);font-size:12.5px;margin:0}.upd{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--mute);background:var(--card);border:1px solid var(--line);border-radius:999px;padding:4px 12px}.upd::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--long);box-shadow:0 0 8px var(--long)}
h2{font-size:14px;margin:0 0 14px;color:var(--ink);font-weight:600;letter-spacing:.03em;display:flex;align-items:center;gap:8px}h2::before{content:"";width:3px;height:14px;border-radius:2px;background:var(--accent)}
h2 small{color:var(--mute);font-weight:400;font-size:12px}
.card{background:linear-gradient(180deg,var(--card2),var(--card));border:1px solid var(--line);border-radius:16px;padding:18px;margin-bottom:18px;box-shadow:0 8px 24px rgba(0,0,0,.25)}
.vers{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));margin-bottom:18px}
.ver{position:relative;background:linear-gradient(180deg,var(--card2),var(--card));border:1px solid var(--line);border-radius:14px;padding:14px 14px 12px;overflow:hidden}
.ver::before{content:"";position:absolute;left:0;top:0;right:0;height:3px;background:var(--c)}
.ver .k{display:flex;justify-content:space-between;align-items:baseline;font-size:13px;color:var(--mute)}.ver .k b{color:var(--ink);font-size:15px}
.ver .v{font-size:28px;font-weight:700;line-height:1.25;margin:6px 0 2px;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
.ver .m{display:flex;gap:10px;font-size:12px;color:var(--mute);font-variant-numeric:tabular-nums}.ver .m span b{color:var(--ink);font-weight:600}
.ver .d{font-size:11.5px;color:var(--mute);margin-top:6px;line-height:1.4}
.pos{color:var(--long)}.neg{color:var(--short)}
.dirs{display:grid;grid-template-columns:repeat(5,1fr);gap:10px}.coin{display:flex;flex-direction:column;align-items:center;gap:6px;background:var(--bg2);border:1px solid var(--line);border-radius:12px;padding:10px 4px}.coin b{font-size:13px;letter-spacing:.04em}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{display:inline-block;padding:2px 10px;border-radius:999px;font-size:12.5px;font-weight:600;white-space:nowrap}.chip.long{color:var(--long);background:color-mix(in srgb,var(--long) 15%,transparent)}.chip.short{color:var(--short);background:color-mix(in srgb,var(--short) 15%,transparent)}.chip.flat{color:var(--flat);background:color-mix(in srgb,var(--flat) 15%,transparent)}.chip.miss{color:var(--warn);border:1px dashed var(--warn)}
.hero{padding:20px 20px 14px}.hero .viz{min-height:300px}
.pos-grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(240px,1fr))}
.pcard{background:var(--bg2);border:1px solid var(--line);border-left:3px solid var(--c);border-radius:12px;padding:12px 14px}
.pcard .h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}.pcard .h b{font-size:17px;letter-spacing:.03em}
.side{font-size:12px;font-weight:700;padding:2px 9px;border-radius:999px}.side.long{color:var(--long);background:color-mix(in srgb,var(--long) 15%,transparent)}.side.short{color:var(--short);background:color-mix(in srgb,var(--short) 15%,transparent)}
.pcard dl{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;margin:0;font-size:13px;font-variant-numeric:tabular-nums}.pcard dt{color:var(--mute)}.pcard dd{margin:0;text-align:right}
.tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:9px}.tag{font-size:11px;padding:1px 7px;border-radius:6px;background:color-mix(in srgb,var(--t) 18%,transparent);color:var(--t);font-weight:600}
table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--mute);font-weight:500;font-size:12px;background:var(--bg2);position:sticky;top:0}tr:hover td{background:color-mix(in srgb,var(--accent) 5%,transparent)}
.scroll{overflow-x:auto;border-radius:10px;border:1px solid var(--line);margin:4px 0 8px}.scroll table tr:last-child td{border-bottom:0}
svg{width:100%;height:auto}
.bar{height:8px;background:var(--bg2);border:1px solid var(--line);border-radius:6px;overflow:hidden}.bar i{display:block;height:100%;background:linear-gradient(90deg,var(--accent),var(--s7))}.empty{color:var(--mute);font-size:14px;padding:6px 0}
.alarm{border-color:var(--short);background:color-mix(in srgb,var(--short) 14%,var(--card))}.note{color:var(--mute);font-size:12.5px;line-height:1.7}
.two{display:grid;gap:18px;grid-template-columns:1fr 1fr}.two>.card{margin-bottom:0}.row{margin-bottom:18px}
details.card>summary{cursor:pointer;list-style:none;font-size:14px;font-weight:600;display:flex;align-items:center;gap:8px}details.card>summary::before{content:"▸";color:var(--accent);transition:transform .15s}details.card[open]>summary::before{transform:rotate(90deg)}details.card[open]>summary{margin-bottom:14px}
.viz{position:relative}.viz-grid{stroke:var(--line);stroke-width:1;stroke-dasharray:2 4}.viz-zero{stroke:#3d4b60;stroke-width:1.2}.viz-ax{fill:var(--mute);font-size:11px}
.viz-line{fill:none;stroke-width:2.4;stroke-linejoin:round;stroke-linecap:round}.viz-end{fill:var(--ink);font-size:12px;font-weight:600}.viz-cross{stroke:var(--mute);stroke-width:1}
.viz-legend,.viz-controls{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;align-items:center}
.viz-key,.viz-seg button,.viz-controls select{font:inherit;font-size:12.5px;color:var(--ink);background:var(--bg2);border:1px solid var(--line);border-radius:999px;padding:3px 11px;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.viz-key i,.viz-tip i{display:inline-block;width:12px;height:4px;border-radius:2px}.viz-tip i+i{margin-left:-2px}.viz-key small{color:var(--mute)}.viz-key.none{opacity:.35;cursor:default}.viz-key[aria-pressed=false]{opacity:.4}.viz-key[aria-pressed=false] i{background:var(--line)!important}
.viz-seg{display:inline-flex;gap:4px;flex-wrap:wrap}.viz-seg button[aria-pressed=true]{background:var(--accent);color:#0b1220;border-color:var(--accent);font-weight:600}.viz-controls select{border-radius:8px;padding:4px 8px;max-width:100%}
.viz-tip{position:absolute;pointer-events:none;background:#0b111b;border:1px solid var(--line);border-radius:10px;padding:7px 11px;font-size:12.5px;box-shadow:0 8px 24px rgba(0,0,0,.45);min-width:150px;z-index:2}
.viz-tip div{display:flex;align-items:center;gap:6px}.viz-tip span{margin-left:auto;padding-left:12px;font-variant-numeric:tabular-nums;font-weight:600}
.viz-wick{stroke:var(--flat);stroke-width:1}.viz-up{fill:var(--card);stroke:var(--flat);stroke-width:1}.viz-dn{fill:var(--flat)}
.viz-start{stroke:var(--mute);stroke-dasharray:2 4}.viz-istop{stroke:var(--mute);stroke-width:1.2;stroke-dasharray:5 4}.viz-cstop{stroke:var(--warn);stroke-width:2;stroke-dasharray:4 3}
.viz-win{stroke:var(--long);stroke-width:2}.viz-loss{stroke:var(--short);stroke-width:2}.viz-open{stroke:var(--accent);stroke-width:2;stroke-dasharray:6 4}
.viz-long{fill:var(--long);stroke:var(--card);stroke-width:2}.viz-short{fill:var(--short);stroke:var(--card);stroke-width:2}.viz-skip{fill:var(--card);stroke:var(--flat);stroke-width:1.5}
.viz-xwin{fill:var(--long);stroke:var(--card);stroke-width:2}.viz-xloss{fill:var(--short);stroke:var(--card);stroke-width:2}.viz-rl{fill:var(--ink);font-size:11px;font-weight:600;paint-order:stroke;stroke:var(--card);stroke-width:3px}.viz-hit{cursor:pointer}
@media (max-width:720px){main{padding:18px 12px 40px}.two{grid-template-columns:1fr}.vers{grid-template-columns:repeat(2,1fr);gap:10px}.ver .v{font-size:24px}.dirs{gap:6px}.coin{padding:8px 2px}.chip{padding:2px 7px;font-size:11.5px}.card{padding:14px;border-radius:14px}.hero{padding:14px 12px 10px}.hero .viz{min-height:240px}h1{font-size:20px}h1 small{display:block;margin:2px 0 0}.pos-grid{grid-template-columns:repeat(2,1fr);gap:8px}.pcard{padding:10px}.pcard .h b{font-size:15px}.pcard dl{font-size:12px;gap:2px 6px}.pcard dt{font-size:11px}.ver .d{display:none}}
details.sub-t>summary{cursor:pointer;color:var(--accent);font-size:13px;margin:8px 0}
</style></head><body><main>
<header class="top"><div><h1>趨勢領航<small>實盤追蹤・BingX 永續 4H・2026-12-08 起</small></h1></div><div class="upd">更新 ${esc(latest?.runAt || '—')}</div></header>
${alarm ? `<div class="card alarm"><b>累計已虧到 ${total.toFixed(1)}R，達到 −15R 停下檢查門檻：先暫停照策略下單，等月度檢討。</b></div>` : ''}
${latest?.errors?.length ? `<div class="card alarm">上次執行有錯誤：${esc(latest.errors.join('；'))}</div>` : ''}
<div class="vers">${VCARDS.map(([k, desc, S], i) => `<div class="ver" style="--c:var(--s${i + 1})"><div class="k"><b>${k}</b><span>${S.n} 筆已結束</span></div><div class="v ${S.n ? (S.total >= 0 ? 'pos' : 'neg') : ''}">${fmtR(S.total)}</div><div class="m"><span>勝率 <b>${S.win == null ? '—' : Math.round(S.win * 100) + '%'}</b></span><span>平均 <b>${fmtR(S.avg)}</b></span><span>持倉 <b>${S.open}</b></span></div><div class="d">${esc(desc)}</div></div>`).join('')}</div>
<section class="card hero"><h2>各版本累計 R <small>已結束交易・依出場時間・點圖例可隱藏</small></h2><div class="viz" id="viz-cum"></div><p class="note">每一版都從 2026-12-08 起算，R 已扣手續費、資金費、滑價；被過濾掉的訊號不算。樣本還很少，線的高低現在主要反映運氣。</p></section>
<section class="card"><h2>持倉中 <small>${openCards.length} 張單・標籤是持有這張單的版本</small></h2>${openCards.length ? `<div class="pos-grid">${openCards.map((o) => `<div class="pcard" style="--c:${o.d === '多' ? 'var(--long)' : 'var(--short)'}"><div class="h"><b>${esc(o.c)}</b><span class="side ${o.d === '多' ? 'long' : 'short'}">${o.d === '多' ? '做多' : '做空'}</span></div><dl><dt>進場</dt><dd>${esc(o.ep)}</dd><dt>初始停損</dt><dd>${esc(o.is)}</dd><dt>目前停損</dt><dd>${esc(o.cs || '—')}</dd><dt>進場時間</dt><dd>${esc(o.e)}</dd></dl><div class="tags">${o.vers.map((v) => `<span class="tag" style="--t:var(--s${VKEYS.indexOf(v) + 1})">${v}</span>`).join('')}</div></div>`).join('')}</div>` : '<div class="empty">目前沒有持倉。</div>'}</section>
<div class="two row">
<section class="card"><h2>今日方向 <small>v1 台灣 20:00 檢查進場</small></h2><div class="dirs">${COINS.map((c) => `<div class="coin"><b>${c}</b>${chip(today[c])}</div>`).join('')}</div></section>
<section class="card"><h2>v1 樣本進度 <small>${closed.length} / 50 筆</small></h2><div class="bar"><i style="width:${(progress * 100).toFixed(0)}%"></i></div><p class="note">平均每筆 ${fmtR(avg)}（回測 +${BACKTEST.avg}R）・勝率 ${win == null ? '—' : Math.round(win * 100) + '%'}（回測約 ${Math.round(BACKTEST.win * 100)}%）・每筆風險 0.5% 時 ≈ 帳戶 ${total >= 0 ? '+' : ''}${(total * 0.5).toFixed(1)}%。勝率約 38% 的策略，連虧 5～6 筆很正常；50 筆前不要因為短期表現改規則。</p></section>
</div>
<section class="card"><h2>價格圖與進出場 <small>4H</small></h2><div class="viz" id="viz-px"></div></section>
<section class="card"><h2>v1 交易紀錄</h2>${trades.length ? `<div class="scroll"><table><tr><th>進場時間</th><th>幣種</th><th>方向</th><th>進場價</th><th>初始停損</th><th>狀態</th><th>出場時間</th><th>出場價</th><th>R</th><th>備註</th></tr>${[...trades].reverse().map((t) => { const r = t['R(扣全部成本)']; return `<tr><td>${esc(t['進場時間'])}</td><td>${esc(t['幣種'])}</td><td class="${t['方向'] === '多' ? 'pos' : 'neg'}">${esc(t['方向'])}</td><td>${esc(t['進場價'])}</td><td>${esc(t['初始停損'])}</td><td>${esc(t['狀態'])}</td><td>${esc(t['出場時間'])}</td><td>${esc(t['出場價'])}</td><td class="${r === '' ? '' : +r >= 0 ? 'pos' : 'neg'}">${r === '' ? '' : fmtR(+r)}</td><td>${esc(t['備註'])}</td></tr>`; }).join('')}</table></div>` : '<div class="empty">還沒有交易。第一筆會在方向符合的那天 20:00 出現。</div>'}</section>
<section class="card"><h2>最近 14 天方向</h2><div class="scroll"><table><tr><th>日期</th>${COINS.map((c) => `<th>${c}</th>`).join('')}</tr>${[...days].reverse().map((d) => { const r = dmap.get(d); return `<tr><td>${d}</td>${COINS.map((c) => `<td>${chip(r?.[c])}</td>`).join('')}</tr>`; }).join('')}</table></div><p class="note">「沒記到」代表那天自動更新沒有跑到；交易會在下次執行時自動補上，只有方向會缺。</p></section>
<section class="card"><h2>各版本比較表 <small>並行觀察，都從 2026-12-08 起算</small></h2>
<div class="scroll"><table><tr><th></th><th>進場</th><th>初始停損</th><th>已結束</th><th>累計 R</th><th>平均每筆</th><th>勝率</th><th>持倉中</th><th>回測平均</th></tr>
<tr><td><b>v1</b></td><td>台灣 20:00</td><td>3×ATR</td><td>${S1.n}</td><td class="${S1.total >= 0 ? 'pos' : 'neg'}">${fmtR(S1.total)}</td><td>${fmtR(S1.avg)}</td><td>${S1.win == null ? '—' : Math.round(S1.win * 100) + '%'}</td><td>${S1.open}</td><td>+0.09R</td></tr>
<tr><td><b>v2</b></td><td>台灣 08:00</td><td>1.5×ATR</td><td>${S2.n}</td><td class="${S2.total >= 0 ? 'pos' : 'neg'}">${fmtR(S2.total)}</td><td>${fmtR(S2.avg)}</td><td>${S2.win == null ? '—' : Math.round(S2.win * 100) + '%'}</td><td>${S2.open}</td><td>+0.16R</td></tr>
<tr><td><b>v3</b></td><td>同 v2，紅綠燈同向少於 3 燈不做</td><td>1.5×ATR</td><td>${S3.n}</td><td class="${S3.total >= 0 ? 'pos' : 'neg'}">${fmtR(S3.total)}</td><td>${fmtR(S3.avg)}</td><td>${S3.win == null ? '—' : Math.round(S3.win * 100) + '%'}</td><td>${S3.open}</td><td>+0.22R</td></tr>
<tr><td><b>v3b</b></td><td>同 v3，移動停損 4×ATR</td><td>1.5×ATR</td><td>${S3b.n}</td><td class="${S3b.total >= 0 ? 'pos' : 'neg'}">${fmtR(S3b.total)}</td><td>${fmtR(S3b.avg)}</td><td>${S3b.win == null ? '—' : Math.round(S3b.win * 100) + '%'}</td><td>${S3b.open}</td><td>+0.35R</td></tr>
<tr><td><b>v3c</b></td><td>同 v3b，波動太大不做</td><td>1.5×ATR</td><td>${S3c.n}</td><td class="${S3c.total >= 0 ? 'pos' : 'neg'}">${fmtR(S3c.total)}</td><td>${fmtR(S3c.avg)}</td><td>${S3c.win == null ? '—' : Math.round(S3c.win * 100) + '%'}</td><td>${S3c.open}</td><td>+0.55R</td></tr>
<tr><td><b>v4</b></td><td>同 v2（不看燈），移動 4×ATR，波動太大不做</td><td>1.5×ATR</td><td>${S4.n}</td><td class="${S4.total >= 0 ? 'pos' : 'neg'}">${fmtR(S4.total)}</td><td>${fmtR(S4.avg)}</td><td>${S4.win == null ? '—' : Math.round(S4.win * 100) + '%'}</td><td>${S4.open}</td><td>+0.45R</td></tr>
<tr><td><b>v5</b></td><td>同 v4，只做跟上週 K 棒顏色相反的方向</td><td>1.5×ATR</td><td>${S5.n}</td><td class="${S5.total >= 0 ? 'pos' : 'neg'}">${fmtR(S5.total)}</td><td>${fmtR(S5.avg)}</td><td>${S5.win == null ? '—' : Math.round(S5.win * 100) + '%'}</td><td>${S5.open}</td><td>+0.76R</td></tr></table></div>
<p class="note">回測平均是 Binance 2023～2026 原 5 幣、已扣手續費＋資金費＋滑價。v3b（2026-12-19 加入）＝ v3 但移動停損放寬到 4×ATR：沒參與設計的 8 個幣也從 +0.09R 改善到 +0.18R；但改善集中在 2024 年、回撤略大，所以只並行觀察。v3c（同日加入）＝ v3b 再加波動過濾：進場前 4H 的 ATR%（ATR÷價格）高於該幣過去 360 天的前三分之一就不做；回測原 5 幣 +0.55R、回撤 30R，沒參與設計的 8 個幣 +0.29R、回撤 59R（v3b 106R）。v4（同日加入）＝ v2 不看紅綠燈、移動 4×ATR、波動百分位高於 60% 不做；回測原 5 幣 +0.45R、沒參與設計的 8 個幣 +0.30R，各年度最平均，各年度最平均。v5（2026-12-20 加入）＝ v4 再加一條：上一根週 K（週一 08:00 台灣時間換週）是紅 K 才做多、綠 K 才做空，也就是「日線剛轉向、上週還在回檔」才進場；回測原 5 幣 +0.76R、沒參與設計的 8 個幣 +0.49R、另 12 個幣 +0.45R，每年都為正，回撤約減半，目前最接近「非常可以」標準，等實盤 20 筆確認。</p>
<p class="note">v3（2026-12-19 加入）＝ v2 的每一筆，進場當下自有紅綠燈（D/4h/1h/30m/15m，跟付費紅綠燈逐根 100% 吻合）跟方向同色的少於 3 個就整筆不做。回測 2023～2026 Binance：原 5 幣平均 +0.26R、回撤 33R（v2 +0.20R、48R）；沒參與設計的 8 個幣 +0.13R、回撤 80R（v2 +0.10R、114R）。代價是交易變少、每年總 R 略降。目前已跳過 ${skipped3.length} 筆${skipped3.length ? '：' + skipped3.map((t) => esc(t['進場時間'].slice(5) + ' ' + t['幣種'] + ' ' + t['v3'])).join('；') : ''}。</p>
<p class="note">v2 停損只有 v1 的一半寬，所以同樣 1R 的部位是 v1 的兩倍大。比較時看累計 R 和回撤，不要只看勝率；v2 勝率約 31%，回測裡出現過連虧 20 筆以上。</p>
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
<p class="note">研究與紀錄用途，不是投資建議。資料夾：D:\\Projects\\趨勢指標</p>
</main>
<script type="application/json" id="viz-data">${vizJson}</script>
<script>(${vizClient.toString()})();</script>
</body></html>`;
writeFileSync(join(ROOT, '儀表板.html'), html, 'utf8');
console.log('儀表板已更新：儀表板.html');
