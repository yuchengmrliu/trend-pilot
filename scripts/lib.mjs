// 趨勢領航 v1 共用函式：抓 BingX K 線、算日線偏見 / EMA50、模擬移動停損交易
// 只用 Node.js 內建功能（Node 18+ 有 fetch），不需要安裝任何套件。

export const COINS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB'];
export const RULES = {
  interval: '4h',       // 主時框
  entryHourUTC: 8,      // 檢查「UTC 08:00 開盤」那根 4H K 棒，收盤（UTC 12:00 = 台灣 20:00）進場
  emaLen: 50,           // 日線 EMA 長度
  atrLen: 14,           // ATR 長度（RMA，跟 TradingView ta.atr 相同）
  trailK: 3,            // 初始停損與移動停損都是 3×ATR
  feePctRoundTrip: 0.1, // 來回手續費 %（吃單 0.05% × 2）
};

const BASE = 'https://open-api.bingx.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 回傳 [[openTimeSec, open, high, low, close], ...]，由舊到新
export async function fetchKlines(coin, interval = RULES.interval, bars = 1500) {
  const symbol = `${coin}-USDT`;
  const out = new Map();
  let endTime = Date.now();
  for (let page = 0; page < 10 && out.size < bars; page++) {
    const url = `${BASE}/openApi/swap/v3/quote/klines?symbol=${symbol}&interval=${interval}&limit=1000&endTime=${endTime}&timestamp=${Date.now()}`;
    // BingX 偶爾回「請稍後重試」（限流，code 100410）或暫時性 HTTP 錯誤 → 等一下重試，最多 5 次
    let j = null;
    for (let k = 0; k < 5; k++) {
      const res = await fetch(url).catch(() => null);
      if (res && res.ok) { j = await res.json(); if (j.code === 0 || j.code === '0') break; if (+j.code !== 100410) break; }
      await sleep(3000 * (k + 1));
    }
    if (!j) throw new Error(`BingX 連線失敗 (${symbol})`);
    if (j.code !== 0 && j.code !== '0') throw new Error(`BingX 錯誤 ${j.code}: ${j.msg} (${symbol})`);
    const rows = (j.data || []).map(parseRow).filter(Boolean);
    if (!rows.length) break;
    for (const r of rows) out.set(r[0], r);
    const oldest = Math.min(...rows.map((r) => r[0]));
    endTime = oldest * 1000 - 1;
    await sleep(250);
  }
  return [...out.values()].sort((a, b) => a[0] - b[0]);
}

// BingX 有物件格式 {time, open, high, low, close} 與陣列格式 [time, open, high, low, close, ...] 兩種，都支援
function parseRow(x) {
  if (Array.isArray(x)) return [Math.floor(+x[0] / 1000), +x[1], +x[2], +x[3], +x[4]];
  if (x && x.time != null) return [Math.floor(+x.time / 1000), +x.open, +x.high, +x.low, +x.close];
  return null;
}

// 只保留已收盤的 K 棒
export function closedOnly(B, intervalSec = 4 * 3600, nowSec = Date.now() / 1000) {
  return B.filter((b) => b[0] + intervalSec <= nowSec);
}

export function atrRMA(B, len = RULES.atrLen) {
  const out = []; let a = null;
  for (let i = 0; i < B.length; i++) {
    const b = B[i], p = B[i - 1];
    const tr = p ? Math.max(b[2] - b[3], Math.abs(b[2] - p[4]), Math.abs(b[3] - p[4])) : b[2] - b[3];
    a = a == null ? tr : (a * (len - 1) + tr) / len; out.push(a);
  }
  return out;
}

// 由 4H K 棒組出日 K（UTC 00:00 換日），並算每一天可用的方向（只用前一天已收完的資料）
export function dailyDirections(B) {
  const days = []; const pos = new Map();
  for (const b of B) {
    const d = Math.floor(b[0] / 86400);
    if (!pos.has(d)) { pos.set(d, days.length); days.push({ d, o: b[1], h: b[2], l: b[3], c: b[4] }); }
    else { const x = days[pos.get(d)]; x.h = Math.max(x.h, b[2]); x.l = Math.min(x.l, b[3]); x.c = b[4]; }
  }
  const k = 2 / (RULES.emaLen + 1); let e = null;
  const ema = days.map((x) => (e = e == null ? x.c : x.c * k + e * (1 - k)));
  const info = days.map((x, i) => {
    if (i < RULES.emaLen + 1) return { day: x.d, dir: 0, bias: 0, regime: 0, warm: false };
    const p = days[i - 1], pp = days[i - 2];
    const bias = p.c > pp.h ? 1 : p.c < pp.l ? -1 : (p.h > pp.h && p.c <= pp.h) ? -1 : (p.l < pp.l && p.c >= pp.l) ? 1 : (p.c > p.o ? 1 : -1);
    const regime = Math.sign(p.c - ema[i - 1]);
    return { day: x.d, bias, regime, dir: bias === regime ? bias : 0, warm: true };
  });
  return { days, pos, info };
}

// 模擬 v1 交易。startSec 之前的交易不回傳（但仍會計算，用來決定之後是否空手）
export function simulate(B, startSec = 0) {
  const n = B.length; const atr = atrRMA(B); const { pos, info } = dailyDirections(B);
  const trades = []; let busyUntil = -1;
  for (let i = 1; i < n; i++) {
    if (new Date(B[i][0] * 1000).getUTCHours() !== RULES.entryHourUTC || i <= busyUntil) continue;
    const dinfo = info[pos.get(Math.floor(B[i][0] / 86400))];
    if (!dinfo || !dinfo.warm || !dinfo.dir) continue;
    const d = dinfo.dir; const ent = B[i][4]; const risk = RULES.trailK * atr[i];
    let stop = ent - d * risk, best = ent, ex = null;
    for (let j = i + 1; j < n; j++) {
      const h = B[j][2], l = B[j][3], c = B[j][4];
      if (d > 0 ? l <= stop : h >= stop) { ex = { j, px: stop }; break; }
      best = d > 0 ? Math.max(best, c) : Math.min(best, c);
      const ns = best - d * RULES.trailK * atr[j];
      stop = d > 0 ? Math.max(stop, ns) : Math.min(stop, ns);
    }
    busyUntil = ex ? ex.j : n;
    if (B[i][0] < startSec) continue;
    const fee = RULES.feePctRoundTrip / (risk / ent * 100);
    trades.push({
      entryTime: B[i][0] + 4 * 3600, dir: d, entry: ent, initStop: ent - d * risk, stop,
      status: ex ? '已出場' : '持倉中', exitTime: ex ? B[ex.j][0] + 4 * 3600 : null, exitPrice: ex ? ex.px : null,
      r: ex ? (ex.px - ent) * d / risk - fee : null,
    });
  }
  // 今天（UTC）的方向：用「現在」的日期算，不能拿最後一根已收完 4H 的日期（台灣 08:00～12:00 那根還是前一天的）
  return { trades, today: dayDirectionFn(B)(Math.floor(Date.now() / 86400e3)) };
}

// ── v2（候選版，2026-12-08 起與 v1 並行觀察）──────────────────────────────────
// 跟 v1 只差兩處：日線一收盤（UTC 00:00 = 台灣 08:00）就進場；初始停損 1.5×ATR（移動停損一樣 3×ATR）。
// 方向跟 v1 同一套規則：某一天 D 的方向只用 D-1、D-2 的日 K 與 D-1 的日線 EMA50。
export const RULES_V2 = { stopK: 1.5, trailK: 3, entryCloseHourUTC: 0 };

export function dayDirectionFn(B) {
  const days = []; const pos = new Map();
  for (const b of B) {
    const d = Math.floor(b[0] / 86400);
    if (!pos.has(d)) { pos.set(d, days.length); days.push({ d, o: b[1], h: b[2], l: b[3], c: b[4], bars: 1 }); }
    else { const x = days[pos.get(d)]; x.h = Math.max(x.h, b[2]); x.l = Math.min(x.l, b[3]); x.c = b[4]; x.bars++; }
  }
  const k = 2 / (RULES.emaLen + 1); let e = null;
  const ema = days.map((x) => (e = e == null ? x.c : x.c * k + e * (1 - k)));
  return (D) => {
    const i = pos.get(D - 1); if (i == null || i < RULES.emaLen + 1) return 0;
    const p = days[i], pp = days[i - 1]; if (p.bars < 6) return 0; // 前一天還沒收完
    const bias = p.c > pp.h ? 1 : p.c < pp.l ? -1 : (p.h > pp.h && p.c <= pp.h) ? -1 : (p.l < pp.l && p.c >= pp.l) ? 1 : (p.c > p.o ? 1 : -1);
    const regime = Math.sign(p.c - ema[i]); return bias === regime ? bias : 0;
  };
}

// filter（選用）：(closeT, d) => true/false，回傳 false 就不進場（v3 用來擋紅綠燈 0～1 燈同向）
export function simulateV2(B, startSec = 0, R = RULES_V2, filter = null) {
  const H4 = 4 * 3600; const n = B.length; const atr = atrRMA(B); const dirFor = dayDirectionFn(B);
  const trades = []; let busyUntil = -1;
  for (let i = 1; i < n; i++) {
    const closeT = B[i][0] + H4;
    if (new Date(closeT * 1000).getUTCHours() !== R.entryCloseHourUTC || i <= busyUntil) continue;
    const d = dirFor(Math.floor(closeT / 86400)); if (!d) continue;
    if (filter && !filter(closeT, d)) continue;
    const ent = B[i][4]; const risk = R.stopK * atr[i];
    let stop = ent - d * risk, best = ent, ex = null;
    for (let j = i + 1; j < n; j++) {
      const [, o, h, l, c] = B[j];
      if (d > 0 ? l <= stop : h >= stop) { ex = { j, px: d > 0 ? Math.min(o, stop) : Math.max(o, stop) }; break; }
      best = d > 0 ? Math.max(best, c) : Math.min(best, c);
      const ns = best - d * R.trailK * atr[j];
      stop = d > 0 ? Math.max(stop, ns) : Math.min(stop, ns);
    }
    busyUntil = ex ? ex.j : n;
    if (closeT < startSec) continue;
    const fee = RULES.feePctRoundTrip / (risk / ent * 100);
    trades.push({
      entryTime: closeT, dir: d, entry: ent, initStop: ent - d * risk, stop,
      status: ex ? '已出場' : '持倉中', exitTime: ex ? B[ex.j][0] + H4 : null, exitPrice: ex ? ex.px : null,
      r: ex ? (ex.px - ent) * d / risk - fee : null,
    });
  }
  return { trades };
}

// ── v3（2026-12-19）：v2 + 自有紅綠燈過濾 ──────────────────────────────────────
// 紅綠燈 5 燈（D/4h/1h/30m/15m），跟付費「紅綠燈指標」逐根比對 100% 吻合：
//   燈(第 i 根大 K) = 前一根收盤 > 前前一根高 → 綠；< 前前一根低 → 紅；都沒有 → 前前一根陰線綠、陽線紅
// v3 = v2 規則，但進場當下「跟方向同色的燈」少於 3 個就整筆不做（v2 持倉期間也不另外進場）。
// 2026-12-19 由 ≥2 改 ≥3：≥2 在沒參與設計的 8 個幣上沒有效果；≥3 在原 5 幣、新 8 幣都降低回撤、提高平均 R。
export const V3_MIN_LIGHTS = 3;
export const LIGHT_TFS_MIN = [1440, 240, 60, 30, 15];
// B15：15 分 K [[tSec,o,h,l,c]...]；回傳 (tSec) => 該時間點 5 燈 [1/0...]（資料不足回 null）
export function lightsAt(B15) {
  const tables = LIGHT_TFS_MIN.map((min) => {
    const sec = min * 60; const A = [];
    for (const b of B15) { const k = Math.floor(b[0] / sec); const a = A[A.length - 1]; if (!a || a.k !== k) A.push({ k, o: b[1], h: b[2], l: b[3], c: b[4] }); else { a.h = Math.max(a.h, b[2]); a.l = Math.min(a.l, b[3]); a.c = b[4]; } }
    const m = new Map(); for (let i = 2; i < A.length; i++) { const p = A[i - 1], pp = A[i - 2]; if (p.k !== A[i].k - 1 || pp.k !== A[i].k - 2) continue; m.set(A[i].k, p.c > pp.h ? 1 : p.c < pp.l ? 0 : pp.c > pp.o ? 0 : 1); }
    return { sec, m };
  });
  return (t) => { const v = tables.map(({ sec, m }) => m.get(Math.floor(t / sec))); return v.some((x) => x == null) ? null : v; };
}
export function lightFilter(B15, minLights = V3_MIN_LIGHTS) {
  const at = lightsAt(B15);
  return (closeT, d) => { const l = at(closeT); if (!l) return false; return l.filter((v) => (d > 0 ? v === 1 : v === 0)).length >= minLights; };
}

// ── 實盤成本（2026-12-19 使用者要求）：資金費率 + 滑價（手續費已在各模擬裡扣）────────────
// 滑價：進場是 K 棒收盤市價單 0.02%；出場是停損觸發後市價單 0.05%（跳空時模擬已用開盤價）
export const COSTS = { slipEntryPct: 0.02, slipStopPct: 0.05 };
// BingX 歷史資金費率（含標記價格），回傳 [{t 秒, rate, mark}] 由舊到新
export async function fetchFunding(sym) {
  const url = `${BASE}/openApi/swap/v2/quote/fundingRate?symbol=${sym}-USDT&limit=1000&timestamp=${Date.now()}`;
  for (let k = 0; k < 5; k++) {
    const res = await fetch(url).catch(() => null);
    if (res && res.ok) { const j = await res.json(); if (+j.code === 0) return (j.data || []).map((x) => ({ t: Math.floor(+x.fundingTime / 1000), rate: +x.fundingRate, mark: +x.markPrice })).sort((a, b) => a.t - b.t); }
    await sleep(3000 * (k + 1));
  }
  throw new Error(`BingX 資金費率讀取失敗 (${sym})`);
}
// 把資金費率與滑價換算成 R，從 t.r 扣掉（原本只扣手續費的值留在 t.rFeeOnly）
// 資金費：持倉期間（進場後～出場那根 K 棒開始前）每次結算，費率 > 0 時多單付、空單收
export function applyCosts(t, funding, barSec = 4 * 3600) {
  const risk = Math.abs(t.entry - t.initStop); if (!(risk > 0)) return t;
  const until = t.exitTime ? t.exitTime - barSec : Infinity;
  const fund = funding.filter((f) => f.t > t.entryTime && f.t <= until).reduce((a, f) => a + t.dir * f.rate * (f.mark || t.entry), 0) / risk;
  const slip = (t.entry * COSTS.slipEntryPct / 100 + (t.exitPrice != null ? t.exitPrice * COSTS.slipStopPct / 100 : 0)) / risk;
  t.fundingR = fund; t.slipR = slip; t.rFeeOnly = t.r;
  if (t.r != null) t.r = t.r - fund - slip;
  return t;
}

// ── v3c 波動過濾（2026-12-19 研究）：進場前那根 4H 的 ATR%（ATR÷收盤）高於該幣過去 360 天的第 67 百分位 → 整筆不做
export const VOL_FILTER = { days: 360, pct: 0.67 };
// v4（2026-12-19 自動研究第 9 節）：v2 不看燈 + 移動 4ATR + 波動百分位 > 60% 不做
export const V4_VOL_PCT = 0.6;
// v5（2026-12-20 自動研究第 12 節）：v4 + 只做跟「上一根已收完週 K」（週一 00:00 UTC 起算）顏色相反的方向（回檔後順勢）
// B4 = 4H K 棒；回傳 entryTime → 1（上週綠）/ -1（上週紅）/ 0（平）/ null（資料不足）
export function weekColorAt(B4) {
  const wk = (t) => Math.floor((t / 86400 - 4) / 7), W = new Map();
  for (const b of B4) { const k = wk(b[0]); const w = W.get(k); if (!w) W.set(k, { o: b[1], c: b[4], first: b[0], last: b[0] }); else { w.c = b[4]; w.last = b[0]; } }
  // 週 K 要完整：第一根是週一 00:00、最後一根是週日 20:00 開盤的 4H
  return (entryTime) => { const k = wk(entryTime) - 1, w = W.get(k), s0 = (k * 7 + 4) * 86400; if (!w || w.first !== s0 || w.last !== s0 + 7 * 86400 - 14400) return null; return Math.sign(w.c - w.o); };
}
// B4 需要約 360 天以上的 4H K 棒；回傳 entryTime → { rank, ok }（資料不足回傳 null）
export function volFilterAt(B4, cfg = VOL_FILTER) {
  const atr = atrRMA(B4), pct = B4.map((b, i) => atr[i] / b[4] * 100), pos = new Map(B4.map((b, i) => [b[0], i])), N = cfg.days * 6;
  return (entryTime) => {
    const i = pos.get(entryTime - 4 * 3600); if (i == null || i < N / 2) return null;
    const w = pct.slice(Math.max(0, i - N), i), rank = w.filter((v) => v < pct[i]).length / w.length;
    return { rank, ok: rank <= cfg.pct };
  };
}

export const fmtTW = (sec) => new Date(sec * 1000 + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
export const dirText = (d) => (d > 0 ? '只做多' : d < 0 ? '只做空' : '觀望');
export const px = (v) => (v == null ? '' : +(+v).toPrecision(8));

// ── 黃金等「週末休市」商品用（2026-12-13 起黃金實驗）─────────────────────────────
// BingX 的黃金永續週末也有報價，但幾乎不動（真實市場休市）。週末的小 K 棒會讓日線偏見變成雜訊、ATR 變小，所以：
//   1) 日 K、EMA50、ATR 都只用週一～週五（UTC）的 K 棒算
//   2) 只在週一～週五進場（v1：UTC 08:00 開盤那根收盤；v2：UTC 00:00 那根收盤）
//   3) 週末 K 棒照樣檢查會不會打到停損（BingX 週末真的會成交），但不移動停損
// 方向、停損倍數、移動停損、手續費都跟 v1 / v2 一樣。
export function simulateWeekday(B, startSec = 0, ver = 'v1') {
  const H4 = 4 * 3600; const wd = (t) => { const g = new Date(t * 1000).getUTCDay(); return g >= 1 && g <= 5; };
  const W = B.map((b, i) => [b, i]).filter(([b]) => wd(b[0]));
  const atrW = atrRMA(W.map(([b]) => b)); const atr = new Map(W.map(([, i], k) => [i, atrW[k]]));
  const days = []; const pos = new Map();
  for (const [b] of W) { const d = Math.floor(b[0] / 86400);
    if (!pos.has(d)) { pos.set(d, days.length); days.push({ d, o: b[1], h: b[2], l: b[3], c: b[4], n: 1 }); }
    else { const x = days[pos.get(d)]; x.h = Math.max(x.h, b[2]); x.l = Math.min(x.l, b[3]); x.c = b[4]; x.n++; } }
  const k = 2 / (RULES.emaLen + 1); let e = null; const ema = days.map((x) => (e = e == null ? x.c : x.c * k + e * (1 - k)));
  const dirBefore = (day) => { // 用 day 之前最近兩個完整交易日
    let i = days.length - 1; while (i >= 0 && days[i].d >= day) i--;
    if (i < RULES.emaLen + 1 || days[i].n < 4) return 0; const p = days[i], pp = days[i - 1];
    const bias = p.c > pp.h ? 1 : p.c < pp.l ? -1 : (p.h > pp.h && p.c <= pp.h) ? -1 : (p.l < pp.l && p.c >= pp.l) ? 1 : (p.c > p.o ? 1 : -1);
    const regime = Math.sign(p.c - ema[i]); return bias === regime ? bias : 0;
  };
  const stopK = ver === 'v2' ? RULES_V2.stopK : RULES.trailK, trailK = ver === 'v2' ? RULES_V2.trailK : RULES.trailK;
  const trades = []; let busy = -1;
  for (let i = 1; i < B.length; i++) {
    const closeT = B[i][0] + H4; if (i <= busy || !atr.has(i)) continue;
    const isEntry = ver === 'v2' ? new Date(closeT * 1000).getUTCHours() === 0 && wd(closeT) : new Date(B[i][0] * 1000).getUTCHours() === RULES.entryHourUTC;
    if (!isEntry) continue;
    const d = dirBefore(Math.floor(closeT / 86400)); if (!d) continue;
    const ent = B[i][4]; const risk = stopK * atr.get(i); let stop = ent - d * risk, best = ent, ex = null;
    for (let j = i + 1; j < B.length; j++) {
      const [, o, h, l, c] = B[j];
      if (d > 0 ? l <= stop : h >= stop) { ex = { j, px: d > 0 ? Math.min(o, stop) : Math.max(o, stop) }; break; }
      if (!atr.has(j)) continue; // 週末不移動停損
      best = d > 0 ? Math.max(best, c) : Math.min(best, c); const ns = best - d * trailK * atr.get(j);
      stop = d > 0 ? Math.max(stop, ns) : Math.min(stop, ns);
    }
    busy = ex ? ex.j : B.length;
    if (closeT < startSec) continue;
    const fee = RULES.feePctRoundTrip / (risk / ent * 100);
    trades.push({ entryTime: closeT, dir: d, entry: ent, initStop: ent - d * risk, stop, status: ex ? '已出場' : '持倉中',
      exitTime: ex ? B[ex.j][0] + H4 : null, exitPrice: ex ? ex.px : null, r: ex ? (ex.px - ent) * d / risk - fee : null });
  }
  const todayDay = Math.floor(Date.now() / 1000 / 86400);
  return { trades, today: wd(Date.now() / 1000) ? dirBefore(todayDay) : 0, weekend: !wd(Date.now() / 1000) };
}
