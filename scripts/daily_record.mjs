// 每日紀錄：台灣時間每天 20:05 之後執行（v1 在 20:00 收盤進場）
// 用法：node scripts/daily_record.mjs
// 產出：
//   data/trades.csv      ← 從 2026-12-08 起的所有交易（每次整份重算，備註欄會保留）
//   data/directions.csv  ← 每天 5 個幣的方向（同一天重跑會覆蓋那一列）
//   data/latest.json     ← 這次執行的完整結果（給 Claude 讀、寫通知用）
//   data/trades_v2.csv   ← v2 候選版（台灣 08:00 進場、1.5×ATR 初始停損）的並行紀錄，2026-12-08 起
//   data/trades_v3.csv   ← v3 候選版（v2 + 自有紅綠燈：同向燈少於 3 個的那筆不做），2026-12-08 起
//   data/trades_v3b.csv  ← v3b 候選版（v3 但移動停損 4×ATR），2026-12-19 加入、從 2026-12-08 起算
//   data/trades_v4.csv   ← v4 候選版（v2 不看燈 + 移動 4×ATR + 波動過濾 360 天第 60 百分位），2026-12-19 加入
//   data/trades_v5.csv   ← v5 候選版（v4 + 只做跟上一根週 K 顏色相反的方向），2026-12-20 加入
//   data/trades_v3c.csv  ← v3c 候選版（v3b + 波動過濾：4H ATR% 高於過去 360 天第 67 百分位不做），2026-12-19 加入
//   data/prices.json     ← 5 幣 4H K 棒（給儀表板價格圖標進出場），2026-12-20 加入
//   data/trades_gold.csv / trades_gold_v2.csv ← 黃金實驗（v1 / v2 規則），2026-12-13 起
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COINS, fetchKlines, closedOnly, simulate, simulateV2, simulateWeekday, RULES_V2, fmtTW, dirText, px, lightsAt, V3_MIN_LIGHTS, fetchFunding, applyCosts, volFilterAt, V4_VOL_PCT, weekColorAt } from './lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
if (!existsSync(DATA)) mkdirSync(DATA, { recursive: true });
const START = Date.parse('2026-12-08T00:00:00Z') / 1000;

const csvEsc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function readCsv(file) {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const parse = (line) => { const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) { const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; }
    out.push(cur); return out; };
  const head = parse(lines[0]);
  return lines.slice(1).map((l) => Object.fromEntries(parse(l).map((v, i) => [head[i], v])));
}
const writeCsv = (file, head, rows) => writeFileSync(file, '﻿' + [head.join(','), ...rows.map((r) => head.map((h) => csvEsc(r[h])).join(','))].join('\r\n') + '\r\n', 'utf8');

const result = { runAt: fmtTW(Date.now() / 1000), directions: {}, trades: [], tradesV2: [], tradesV3: [], tradesV3b: [], tradesV3c: [], tradesV4: [], tradesV5: [], lightsNow: {}, errors: [] };
// v3 燈號：之前算過的沿用（15 分 K 只抓得到最近約 15 天）
const oldV3 = new Map([...readCsv(join(DATA, 'trades_v3b.csv')), ...readCsv(join(DATA, 'trades_v3.csv'))].map((r) => [r['進場時間'] + '|' + r['幣種'], r['紅綠燈(D/4h/1h/30m/15m)']]));
const prices = {};
for (const c of COINS) {
  try {
    const B = closedOnly(await fetchKlines(c, '4h', 1500));
    if (B.length < 400) throw new Error(`K 線太少（${B.length} 根）`);
    // 儀表板價格圖用：追蹤起點前 3 天起的 4H K 棒（最多最近 180 天），[開盤時間秒, 開, 高, 低, 收]
    prices[c] = B.filter((x) => x[0] >= Math.max(START - 3 * 86400, Date.now() / 1000 - 180 * 86400)).map((x) => x.map((v) => +(+v).toPrecision(8)));
    const { trades, today } = simulate(B, START);
    result.directions[c] = dirText(today);
    const fund = await fetchFunding(c);
    for (const t of trades) result.trades.push({ coin: c, ...applyCosts(t, fund) });
    const v2t = simulateV2(B, START).trades.map((t) => applyCosts(t, fund));
    for (const t of v2t) result.tradesV2.push({ coin: c, ...t });
    // v3：v2 的每一筆，進場當下同向燈 < V3_MIN_LIGHTS 個就不做（等 v2 那筆結束前也不另外進場）
    try {
      const at = lightsAt(closedOnly(await fetchKlines(c, '15m', 1500), 900));
      const now = at(Math.floor(Date.now() / 1000)); result.lightsNow[c] = now ? now.join('') : null;
      for (const t of v2t) {
        const saved = oldV3.get(fmtTW(t.entryTime) + '|' + c);
        const l = saved ? saved.split('/').map(Number) : at(t.entryTime);
        const aligned = l ? l.filter((v) => (t.dir > 0 ? v === 1 : v === 0)).length : null;
        result.tradesV3.push({ coin: c, ...t, lights: l ? l.join('/') : '', aligned, take: aligned == null || aligned >= V3_MIN_LIGHTS });
      }
      // v3b：同 v3，但 v2 的移動停損改 4×ATR（2026-12-19 研究：新舊幣都改善，候選觀察）
      for (const t of simulateV2(B, START, { ...RULES_V2, trailK: 4 }).trades.map((t) => applyCosts(t, fund))) {
        const saved = oldV3.get(fmtTW(t.entryTime) + '|' + c);
        const l = saved ? saved.split('/').map(Number) : at(t.entryTime);
        const aligned = l ? l.filter((v) => (t.dir > 0 ? v === 1 : v === 0)).length : null;
        result.tradesV3b.push({ coin: c, ...t, lights: l ? l.join('/') : '', aligned, take: aligned == null || aligned >= V3_MIN_LIGHTS });
      }
      // v3c：v3b 的每一筆再加波動過濾（另外抓約 500 天 4H，只用來算 ATR% 百分位）
      const vf = volFilterAt(closedOnly(await fetchKlines(c, '4h', 3000)));
      const wc = weekColorAt(B);
      for (const t of result.tradesV3b.filter((x) => x.coin === c)) {
        const v = vf(t.entryTime);
        result.tradesV3c.push({ ...t, vol: v ? Math.round(v.rank * 100) : '', take: t.take && (v == null || v.ok), volSkip: t.take && v != null && !v.ok });
        // v4：不看燈，只看波動（門檻 60%）
        const ok4 = v == null || v.rank <= V4_VOL_PCT;
        result.tradesV4.push({ ...t, vol: v ? Math.round(v.rank * 100) : '', take: ok4, volSkip: !ok4 });
        // v5：v4 + 上一根週 K 要跟方向相反（回檔後順勢）
        const w = wc(t.entryTime), okW = w === -t.dir;
        result.tradesV5.push({ ...t, vol: v ? Math.round(v.rank * 100) : '', week: w == null ? '' : w > 0 ? '綠' : w < 0 ? '紅' : '平', take: ok4 && okW, volSkip: !ok4, weekSkip: ok4 && !okW });
      }
    } catch (e) { result.errors.push(`${c} v3 燈號: ${e.message}`); }
  } catch (e) { result.errors.push(`${c}: ${e.message}`); }
}

// 黃金（實驗，2026-12-13 使用者要求加入觀察；研究顯示長期沒有優勢，見 research/傳統商品研究.md）
// 用 BingX 自家黃金永續 NCCOGOLD2USD，方向/停損規則跟幣一樣（只算週一～週五）；從 2026-12-13 台灣 18:00 之後的訊號才算（不回補）
const GOLD = { sym: 'NCCOGOLD2USD', start: Date.parse('2026-12-13T10:00:00Z') / 1000 };
result.gold = { direction: null, trades: [], tradesV2: [] };
try {
  const B = closedOnly(await fetchKlines(GOLD.sym, '4h', 1500));
  if (B.length < 400) throw new Error(`K 線太少（${B.length} 根）`);
  // 黃金週末休市：用只算週一～週五的版本（見 lib.mjs simulateWeekday）
  const gFund = await fetchFunding(GOLD.sym);
  const g1 = simulateWeekday(B, GOLD.start, 'v1'); g1.trades.forEach((t) => applyCosts(t, gFund));
  result.gold.direction = g1.weekend ? '週末休市' : dirText(g1.today);
  result.gold.trades = g1.trades.map((t) => ({ coin: '黃金', ...t }));
  result.gold.tradesV2 = simulateWeekday(B, GOLD.start, 'v2').trades.map((t) => ({ coin: '黃金', ...applyCosts(t, gFund) }));
  // 開始觀察前就已經拿著、還沒出場的部位：不計分，但它會擋住新進場（一次一筆），所以列出來說明
  result.gold.preOpen = ['v1', 'v2'].flatMap((v) => simulateWeekday(B, 0, v).trades.filter((t) => t.entryTime < GOLD.start && t.status === '持倉中')
    .map((t) => ({ ver: v, entryTime: fmtTW(t.entryTime), dir: t.dir > 0 ? '多' : '空', entry: px(t.entry), stop: px(t.stop) })));
} catch (e) { result.errors.push(`黃金: ${e.message}`); }

// 交易紀錄（保留使用者在「備註」欄寫的字）
const HEAD = ['進場時間', '幣種', '方向', '進場價', '初始停損', '目前停損', '狀態', '出場時間', '出場價', 'R(扣全部成本)', '資金費(R)', '滑價(R)', '備註'];
function writeTrades(file, list) {
  const old = readCsv(file); const notes = new Map(old.map((r) => [r['進場時間'] + '|' + r['幣種'], r['備註'] || '']));
  const rows = [...list].sort((a, b) => a.entryTime - b.entryTime).map((t) => {
    const key = fmtTW(t.entryTime) + '|' + t.coin;
    return { '進場時間': fmtTW(t.entryTime), '幣種': t.coin, '方向': t.dir > 0 ? '多' : '空', '進場價': px(t.entry), '初始停損': px(t.initStop), '目前停損': px(t.stop), '狀態': t.status, '出場時間': t.exitTime ? fmtTW(t.exitTime) : '', '出場價': px(t.exitPrice), 'R(扣全部成本)': t.r == null ? '' : t.r.toFixed(2), '資金費(R)': t.fundingR == null ? '' : (-t.fundingR).toFixed(3), '滑價(R)': t.slipR == null || t.r == null ? '' : (-t.slipR).toFixed(3), '備註': notes.get(key) || '' };
  });
  // 程式這次沒算出、但表裡有的列（例如手動加的）保留在最後
  const keys = new Set(rows.map((r) => r['進場時間'] + '|' + r['幣種']));
  for (const r of old) if (!keys.has(r['進場時間'] + '|' + r['幣種'])) rows.push(r);
  if (!result.errors.length || rows.length) writeCsv(file, HEAD, rows);
  return rows;
}
const rows = writeTrades(join(DATA, 'trades.csv'), result.trades);
const rowsV2 = writeTrades(join(DATA, 'trades_v2.csv'), result.tradesV2);
// v3：列出 v2 每一筆，標明做或跳過；跳過的不算 R
const HEAD3 = [...HEAD.slice(0, -1), '紅綠燈(D/4h/1h/30m/15m)', '同向燈數', 'v3', '備註'];
const v3rows = (list) => [...list].sort((a, b) => a.entryTime - b.entryTime).map((t) => ({
  '進場時間': fmtTW(t.entryTime), '幣種': t.coin, '方向': t.dir > 0 ? '多' : '空', '進場價': px(t.entry), '初始停損': px(t.initStop), '目前停損': t.take ? px(t.stop) : '', '狀態': t.take ? t.status : '跳過',
  '出場時間': t.take && t.exitTime ? fmtTW(t.exitTime) : '', '出場價': t.take ? px(t.exitPrice) : '', 'R(扣全部成本)': t.take && t.r != null ? t.r.toFixed(2) : '', '資金費(R)': t.take && t.fundingR != null ? (-t.fundingR).toFixed(3) : '', '滑價(R)': t.take && t.r != null ? (-t.slipR).toFixed(3) : '',
  '紅綠燈(D/4h/1h/30m/15m)': t.lights, '同向燈數': t.aligned ?? '', 'v3': t.take ? '進場' : `跳過（v2 這筆 ${t.r == null ? '持倉中' : (t.r >= 0 ? '+' : '') + t.r.toFixed(2) + 'R'}）`, '備註': '' }));
const rowsV3 = v3rows(result.tradesV3), rowsV3b = v3rows(result.tradesV3b).map((r) => ({ ...r, 'v3': r['v3'].replace('v2 這筆', '這筆') }));
if (rowsV3.length) writeCsv(join(DATA, 'trades_v3.csv'), HEAD3, rowsV3);
if (rowsV3b.length) writeCsv(join(DATA, 'trades_v3b.csv'), HEAD3, rowsV3b);
const HEAD3c = [...HEAD3.slice(0, -1), 'ATR%百分位', '備註'];
const v3cRaw = [...result.tradesV3c].sort((a, b) => a.entryTime - b.entryTime);
const rowsV3c = v3rows(v3cRaw).map((r, k) => ({ ...r, 'v3': v3cRaw[k].volSkip ? r['v3'].replace(/^跳過（v2 這筆/, '跳過・波動太大（這筆').replace(/^進場$/, '跳過・波動太大') : r['v3'].replace('v2 這筆', '這筆'), 'ATR%百分位': v3cRaw[k].vol }));
if (rowsV3c.length) writeCsv(join(DATA, 'trades_v3c.csv'), HEAD3c, rowsV3c);
const v4Raw = [...result.tradesV4].sort((a, b) => a.entryTime - b.entryTime);
const rowsV4 = v3rows(v4Raw).map((r, k) => ({ ...r, 'v3': v4Raw[k].volSkip ? r['v3'].replace(/^跳過（v2 這筆/, '跳過・波動太大（這筆') : '進場', 'ATR%百分位': v4Raw[k].vol }));
if (rowsV4.length) writeCsv(join(DATA, 'trades_v4.csv'), HEAD3c, rowsV4);
const HEAD5 = [...HEAD3c.slice(0, -1), '上週K', '備註'];
const v5Raw = [...result.tradesV5].sort((a, b) => a.entryTime - b.entryTime);
const rowsV5 = v3rows(v5Raw).map((r, k) => ({ ...r, 'v3': v5Raw[k].volSkip ? r['v3'].replace(/^跳過（v2 這筆/, '跳過・波動太大（這筆') : v5Raw[k].weekSkip ? r['v3'].replace(/^跳過（v2 這筆/, '跳過・上週K同向（這筆') : '進場', 'ATR%百分位': v5Raw[k].vol, '上週K': v5Raw[k].week }));
if (rowsV5.length) writeCsv(join(DATA, 'trades_v5.csv'), HEAD5, rowsV5);
const rowsGold = writeTrades(join(DATA, 'trades_gold.csv'), result.gold.trades);
const rowsGoldV2 = writeTrades(join(DATA, 'trades_gold_v2.csv'), result.gold.tradesV2);

// 每日方向
const DIRS = join(DATA, 'directions.csv'); const DH = ['日期', ...COINS, '黃金', '備註'];
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const drows = readCsv(DIRS).filter((r) => r['日期'] !== today);
drows.push({ '日期': today, ...result.directions, '黃金': result.gold.direction ?? '', '備註': result.errors.length ? '部分失敗：' + result.errors.join('；') : '' });
writeCsv(DIRS, DH, drows.sort((a, b) => a['日期'].localeCompare(b['日期'])));

// 統計
function statsOf(rs) {
  const closed = rs.filter((r) => r['R(扣全部成本)'] !== '').map((r) => +r['R(扣全部成本)']);
  const sum = closed.reduce((a, b) => a + b, 0);
  return { closed: closed.length, totalR: +sum.toFixed(2), avgR: closed.length ? +(sum / closed.length).toFixed(3) : null, winRate: closed.length ? +(closed.filter((x) => x > 0).length / closed.length).toFixed(3) : null, open: rs.filter((r) => r['狀態'] === '持倉中').length };
}
result.stats = statsOf(rows);
result.statsV2 = statsOf(rowsV2);
result.statsV3 = { ...statsOf(rowsV3), skipped: rowsV3.filter((r) => r['狀態'] === '跳過').length };
result.statsV3c = { ...statsOf(rowsV3c), skipped: rowsV3c.filter((r) => r['狀態'] === '跳過').length };
result.statsV4 = { ...statsOf(rowsV4), skipped: rowsV4.filter((r) => r['狀態'] === '跳過').length };
result.statsV5 = { ...statsOf(rowsV5), skipped: rowsV5.filter((r) => r['狀態'] === '跳過').length };
result.statsV3b = { ...statsOf(rowsV3b), skipped: rowsV3b.filter((r) => r['狀態'] === '跳過').length };
result.statsGold = statsOf(rowsGold);
result.statsGoldV2 = statsOf(rowsGoldV2);
writeFileSync(join(DATA, 'latest.json'), JSON.stringify(result, null, 2), 'utf8');
if (Object.keys(prices).length) writeFileSync(join(DATA, 'prices.json'), JSON.stringify({ updated: result.runAt, interval: '4h', bars: prices }), 'utf8');

const line = (s) => `已結束 ${s.closed} 筆｜累計 ${s.totalR}R｜平均 ${s.avgR ?? '-'}R｜勝率 ${s.winRate ?? '-'}｜持倉中 ${s.open}`;
console.log(`執行時間 ${result.runAt}`);
console.log('今日方向：' + COINS.map((c) => `${c} ${result.directions[c] ?? '失敗'}`).join('｜'));
console.log('v1 ' + line(result.stats));
console.log('v2 ' + line(result.statsV2));
console.log('v3 ' + line(result.statsV3) + `｜跳過 ${result.statsV3.skipped}`);
console.log('v3b ' + line(result.statsV3b) + `｜跳過 ${result.statsV3b.skipped}`);
console.log('v3c ' + line(result.statsV3c) + `｜跳過 ${result.statsV3c.skipped}`);
console.log('v4 ' + line(result.statsV4) + `｜跳過 ${result.statsV4.skipped}`);
console.log('v5 ' + line(result.statsV5) + `｜跳過 ${result.statsV5.skipped}`);
console.log(`黃金（實驗）今日 ${result.gold.direction ?? '失敗'}｜v1 ${line(result.statsGold)}｜v2 ${line(result.statsGoldV2)}`);
if (result.errors.length) { console.error('錯誤：' + result.errors.join('；')); process.exitCode = 1; }
