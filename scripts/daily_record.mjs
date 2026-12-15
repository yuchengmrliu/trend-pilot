// 每日紀錄：台灣時間每天 20:05 之後執行（v1 在 20:00 收盤進場）
// 用法：node scripts/daily_record.mjs
// 產出：
//   data/trades.csv      ← 從 2026-12-08 起的所有交易（每次整份重算，備註欄會保留）
//   data/directions.csv  ← 每天 5 個幣的方向（同一天重跑會覆蓋那一列）
//   data/latest.json     ← 這次執行的完整結果（給 Claude 讀、寫通知用）
//   data/trades_v2.csv   ← v2 候選版（台灣 08:00 進場、1.5×ATR 初始停損）的並行紀錄，2026-12-08 起
//   data/trades_gold.csv / trades_gold_v2.csv ← 黃金實驗（v1 / v2 規則），2026-12-13 起
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COINS, fetchKlines, closedOnly, simulate, simulateV2, simulateWeekday, fmtTW, dirText, px } from './lib.mjs';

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

const result = { runAt: fmtTW(Date.now() / 1000), directions: {}, trades: [], tradesV2: [], errors: [] };
for (const c of COINS) {
  try {
    const B = closedOnly(await fetchKlines(c, '4h', 1500));
    if (B.length < 400) throw new Error(`K 線太少（${B.length} 根）`);
    const { trades, today } = simulate(B, START);
    result.directions[c] = dirText(today);
    for (const t of trades) result.trades.push({ coin: c, ...t });
    for (const t of simulateV2(B, START).trades) result.tradesV2.push({ coin: c, ...t });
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
  const g1 = simulateWeekday(B, GOLD.start, 'v1');
  result.gold.direction = g1.weekend ? '週末休市' : dirText(g1.today);
  result.gold.trades = g1.trades.map((t) => ({ coin: '黃金', ...t }));
  result.gold.tradesV2 = simulateWeekday(B, GOLD.start, 'v2').trades.map((t) => ({ coin: '黃金', ...t }));
  // 開始觀察前就已經拿著、還沒出場的部位：不計分，但它會擋住新進場（一次一筆），所以列出來說明
  result.gold.preOpen = ['v1', 'v2'].flatMap((v) => simulateWeekday(B, 0, v).trades.filter((t) => t.entryTime < GOLD.start && t.status === '持倉中')
    .map((t) => ({ ver: v, entryTime: fmtTW(t.entryTime), dir: t.dir > 0 ? '多' : '空', entry: px(t.entry), stop: px(t.stop) })));
} catch (e) { result.errors.push(`黃金: ${e.message}`); }

// 交易紀錄（保留使用者在「備註」欄寫的字）
const HEAD = ['進場時間', '幣種', '方向', '進場價', '初始停損', '目前停損', '狀態', '出場時間', '出場價', 'R(扣手續費)', '備註'];
function writeTrades(file, list) {
  const old = readCsv(file); const notes = new Map(old.map((r) => [r['進場時間'] + '|' + r['幣種'], r['備註'] || '']));
  const rows = [...list].sort((a, b) => a.entryTime - b.entryTime).map((t) => {
    const key = fmtTW(t.entryTime) + '|' + t.coin;
    return { '進場時間': fmtTW(t.entryTime), '幣種': t.coin, '方向': t.dir > 0 ? '多' : '空', '進場價': px(t.entry), '初始停損': px(t.initStop), '目前停損': px(t.stop), '狀態': t.status, '出場時間': t.exitTime ? fmtTW(t.exitTime) : '', '出場價': px(t.exitPrice), 'R(扣手續費)': t.r == null ? '' : t.r.toFixed(2), '備註': notes.get(key) || '' };
  });
  // 程式這次沒算出、但表裡有的列（例如手動加的）保留在最後
  const keys = new Set(rows.map((r) => r['進場時間'] + '|' + r['幣種']));
  for (const r of old) if (!keys.has(r['進場時間'] + '|' + r['幣種'])) rows.push(r);
  if (!result.errors.length || rows.length) writeCsv(file, HEAD, rows);
  return rows;
}
const rows = writeTrades(join(DATA, 'trades.csv'), result.trades);
const rowsV2 = writeTrades(join(DATA, 'trades_v2.csv'), result.tradesV2);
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
  const closed = rs.filter((r) => r['R(扣手續費)'] !== '').map((r) => +r['R(扣手續費)']);
  const sum = closed.reduce((a, b) => a + b, 0);
  return { closed: closed.length, totalR: +sum.toFixed(2), avgR: closed.length ? +(sum / closed.length).toFixed(3) : null, winRate: closed.length ? +(closed.filter((x) => x > 0).length / closed.length).toFixed(3) : null, open: rs.filter((r) => r['狀態'] === '持倉中').length };
}
result.stats = statsOf(rows);
result.statsV2 = statsOf(rowsV2);
result.statsGold = statsOf(rowsGold);
result.statsGoldV2 = statsOf(rowsGoldV2);
writeFileSync(join(DATA, 'latest.json'), JSON.stringify(result, null, 2), 'utf8');

const line = (s) => `已結束 ${s.closed} 筆｜累計 ${s.totalR}R｜平均 ${s.avgR ?? '-'}R｜勝率 ${s.winRate ?? '-'}｜持倉中 ${s.open}`;
console.log(`執行時間 ${result.runAt}`);
console.log('今日方向：' + COINS.map((c) => `${c} ${result.directions[c] ?? '失敗'}`).join('｜'));
console.log('v1 ' + line(result.stats));
console.log('v2 ' + line(result.statsV2));
console.log(`黃金（實驗）今日 ${result.gold.direction ?? '失敗'}｜v1 ${line(result.statsGold)}｜v2 ${line(result.statsGoldV2)}`);
if (result.errors.length) { console.error('錯誤：' + result.errors.join('；')); process.exitCode = 1; }
