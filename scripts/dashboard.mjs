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

// 累計 R 曲線（依出場時間）
const curve = [...closed].sort((a, b) => a['出場時間'].localeCompare(b['出場時間'])).reduce((acc, t) => { const last = acc.length ? acc[acc.length - 1].y : 0; acc.push({ x: t['出場時間'], y: +(last + +t['R(扣全部成本)']).toFixed(2) }); return acc; }, []);
function curveSvg(pts) {
  if (pts.length < 2) return `<div class="empty">累積到 2 筆已結束的交易後，這裡會畫出累計 R 曲線。</div>`;
  const W = 640, H = 180, P = 28; const ys = [0, ...pts.map((p) => p.y)]; const lo = Math.min(...ys), hi = Math.max(...ys); const span = hi - lo || 1;
  const X = (i) => P + (i / (pts.length - 1)) * (W - 2 * P); const Y = (v) => H - P - ((v - lo) / span) * (H - 2 * P);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="累計 R 曲線"><line x1="${P}" x2="${W - P}" y1="${Y(0)}" y2="${Y(0)}" class="zero"/><path d="${d}" class="line"/><text x="${W - P}" y="${Y(pts[pts.length - 1].y) - 6}" text-anchor="end" class="lbl">${pts[pts.length - 1].y}R</text><text x="${P}" y="${H - 6}" class="axis">${esc(pts[0].x.slice(0, 10))}</text><text x="${W - P}" y="${H - 6}" text-anchor="end" class="axis">${esc(pts[pts.length - 1].x.slice(0, 10))}</text></svg>`;
}

// 方向表：最近 14 天，沒記到的日子標出來
const dmap = new Map(dirs.map((r) => [r['日期'], r]));
const days = []; for (let k = 13; k >= 0; k--) { const d = new Date(Date.now() + 8 * 3600e3 - k * 86400e3).toISOString().slice(0, 10); if (d >= '2026-12-08') days.push(d); }
const chip = (v) => `<span class="chip ${v === '只做多' ? 'long' : v === '只做空' ? 'short' : v ? 'flat' : 'miss'}">${esc(v || '沒記到')}</span>`;
const fmtR = (x) => (x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(2) + 'R');
const progress = Math.min(1, closed.length / 50);
const alarm = total <= -15;

const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>趨勢領航儀表板</title>
<style>
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1d1b;--mute:#6b6a66;--line:#e4e2dc;--long:#1f7a4d;--short:#b3362f;--flat:#8a877f;--accent:#2f5d9e;--warn:#b26b00}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--card:#1f1f1d;--ink:#eceae4;--mute:#a09d95;--line:#33322f;--long:#4cc38a;--short:#f07a71;--flat:#8f8c84;--accent:#7aa7e6;--warn:#f0b35a}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}
main{max-width:980px;margin:0 auto;padding:24px 16px 48px}h1{font-size:22px;margin:0}h2{font-size:15px;margin:0 0 12px;color:var(--mute);font-weight:600}
.sub{color:var(--mute);font-size:13px;margin:4px 0 20px}.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-bottom:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin-bottom:16px}.kpi{margin:0}.kpi .v{font-size:26px;font-weight:700;font-variant-numeric:tabular-nums}.kpi .l{color:var(--mute);font-size:13px}.kpi .h{color:var(--mute);font-size:12px}
.pos{color:var(--long)}.neg{color:var(--short)}.chips{display:flex;flex-wrap:wrap;gap:8px}.coin{display:flex;flex-direction:column;align-items:center;gap:4px;min-width:84px}.coin b{font-size:13px}
.chip{display:inline-block;padding:2px 10px;border-radius:999px;font-size:13px;font-weight:600;border:1px solid currentColor}.chip.long{color:var(--long)}.chip.short{color:var(--short)}.chip.flat{color:var(--flat)}.chip.miss{color:var(--warn);border-style:dashed}
table{width:100%;border-collapse:collapse;font-size:13.5px;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--mute);font-weight:600}.scroll{overflow-x:auto}
svg{width:100%;height:auto}.line{fill:none;stroke:var(--accent);stroke-width:2.2}.zero{stroke:var(--line);stroke-dasharray:4 4}.lbl{fill:var(--accent);font-size:12px;font-weight:700}.axis{fill:var(--mute);font-size:11px}
.bar{height:10px;background:var(--line);border-radius:6px;overflow:hidden}.bar i{display:block;height:100%;background:var(--accent)}.empty{color:var(--mute);font-size:14px;padding:8px 0}
.alarm{border-color:var(--short);background:color-mix(in srgb,var(--short) 10%,var(--card))}.note{color:var(--mute);font-size:12.5px}
</style></head><body><main>
<h1>趨勢領航 v1 實盤追蹤</h1>
<p class="sub">更新時間：${esc(latest?.runAt || '—')}（每天早晚自動更新；GitHub 排程有時會晚幾小時）・資料：BingX 永續 4H・從 2026-12-08 開始追蹤</p>
${alarm ? `<div class="card alarm"><b>累計已虧到 ${total.toFixed(1)}R，達到 −15R 停下檢查門檻：先暫停照策略下單，等月度檢討。</b></div>` : ''}
${latest?.errors?.length ? `<div class="card alarm">上次執行有錯誤：${esc(latest.errors.join('；'))}</div>` : ''}
<section class="card"><h2>今日方向（台灣 20:00 收盤時檢查進場）</h2><div class="chips">${COINS.map((c) => `<div class="coin"><b>${c}</b>${chip(today[c])}</div>`).join('')}</div></section>
<div class="grid">
<div class="card kpi"><div class="l">累計 R</div><div class="v ${total >= 0 ? 'pos' : 'neg'}">${fmtR(total)}</div><div class="h">每筆風險 0.5% 時 ≈ 帳戶 ${total >= 0 ? '+' : ''}${(total * 0.5).toFixed(1)}%</div></div>
<div class="card kpi"><div class="l">平均每筆</div><div class="v">${fmtR(avg)}</div><div class="h">回測 +${BACKTEST.avg}R</div></div>
<div class="card kpi"><div class="l">勝率</div><div class="v">${win == null ? '—' : Math.round(win * 100) + '%'}</div><div class="h">回測約 ${Math.round(BACKTEST.win * 100)}%</div></div>
<div class="card kpi"><div class="l">已結束 / 持倉中</div><div class="v">${closed.length} / ${open.length}</div><div class="h">滿 50 筆才判斷好壞</div></div>
</div>
<section class="card"><h2>樣本進度：${closed.length} / 50 筆</h2><div class="bar"><i style="width:${(progress * 100).toFixed(0)}%"></i></div><p class="note">勝率約 38% 的策略，連虧 5～6 筆很正常；50 筆前不要因為短期表現改規則。</p></section>
<section class="card"><h2>累計 R</h2>${curveSvg(curve)}</section>
<section class="card"><h2>持倉中</h2>${open.length ? `<div class="scroll"><table><tr><th>幣種</th><th>方向</th><th>進場時間</th><th>進場價</th><th>初始停損</th><th>目前停損</th></tr>${open.map((t) => `<tr><td>${esc(t['幣種'])}</td><td class="${t['方向'] === '多' ? 'pos' : 'neg'}">${esc(t['方向'])}</td><td>${esc(t['進場時間'])}</td><td>${esc(t['進場價'])}</td><td>${esc(t['初始停損'])}</td><td>${esc(t['目前停損'])}</td></tr>`).join('')}</table></div>` : '<div class="empty">目前沒有持倉。</div>'}</section>
<section class="card"><h2>交易紀錄</h2>${trades.length ? `<div class="scroll"><table><tr><th>進場時間</th><th>幣種</th><th>方向</th><th>進場價</th><th>初始停損</th><th>狀態</th><th>出場時間</th><th>出場價</th><th>R</th><th>備註</th></tr>${[...trades].reverse().map((t) => { const r = t['R(扣全部成本)']; return `<tr><td>${esc(t['進場時間'])}</td><td>${esc(t['幣種'])}</td><td class="${t['方向'] === '多' ? 'pos' : 'neg'}">${esc(t['方向'])}</td><td>${esc(t['進場價'])}</td><td>${esc(t['初始停損'])}</td><td>${esc(t['狀態'])}</td><td>${esc(t['出場時間'])}</td><td>${esc(t['出場價'])}</td><td class="${r === '' ? '' : +r >= 0 ? 'pos' : 'neg'}">${r === '' ? '' : fmtR(+r)}</td><td>${esc(t['備註'])}</td></tr>`; }).join('')}</table></div>` : '<div class="empty">還沒有交易。第一筆會在方向符合的那天 20:00 出現。</div>'}</section>
<section class="card"><h2>最近 14 天方向</h2><div class="scroll"><table><tr><th>日期</th>${COINS.map((c) => `<th>${c}</th>`).join('')}</tr>${[...days].reverse().map((d) => { const r = dmap.get(d); return `<tr><td>${d}</td>${COINS.map((c) => `<td>${chip(r?.[c])}</td>`).join('')}</tr>`; }).join('')}</table></div><p class="note">「沒記到」代表那天自動更新沒有跑到；交易會在下次執行時自動補上，只有方向會缺。</p></section>
<section class="card"><h2>v1 / v2 / v3 / v3b / v3c / v4 / v5 候選版（並行觀察，都從 2026-12-08 起算）</h2>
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
${tradesV2.length ? `<div class="scroll"><table><tr><th>v2 進場時間</th><th>幣種</th><th>方向</th><th>進場價</th><th>初始停損</th><th>目前停損</th><th>狀態</th><th>出場價</th><th>R</th></tr>${[...tradesV2].reverse().map((t) => { const r = t['R(扣全部成本)']; return `<tr><td>${esc(t['進場時間'])}</td><td>${esc(t['幣種'])}</td><td class="${t['方向'] === '多' ? 'pos' : 'neg'}">${esc(t['方向'])}</td><td>${esc(t['進場價'])}</td><td>${esc(t['初始停損'])}</td><td>${esc(t['目前停損'])}</td><td>${esc(t['狀態'])}</td><td>${esc(t['出場價'])}</td><td class="${r === '' ? '' : +r >= 0 ? 'pos' : 'neg'}">${r === '' ? '' : fmtR(+r)}</td></tr>`; }).join('')}</table></div>` : ''}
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
</main></body></html>`;
writeFileSync(join(ROOT, '儀表板.html'), html, 'utf8');
console.log('儀表板已更新：儀表板.html');
