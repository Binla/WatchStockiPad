/**
 * WatchStock iPad 純前端全市場抓取與 7 大策略量化引擎
 * - 支援 CapacitorHttp (iOS/iPadOS 原生 HTTP 繞過 CORS) 與一般瀏覽器 fetch
 * - 資料來源：Yahoo Finance (日K & 加權指數 ^TWII) + FinMind (月營收、三大法人、備援日K)
 * - 計算邏輯與電腦端 wstock.py 100% 對齊，並將掃描結果持久化至 IndexedDB
 */
(function (global) {
  'use strict';

  const API_FINMIND = 'https://api.finmindtrade.com/api/v4/data';
  const SHOW_BARS = 250;
  const RS_LOOKBACK = 126;
  const FEE = 0.001425;
  const TAX = 0.003;

  // ---------- IndexedDB 持久化儲存 ----------
  const DB_NAME = 'watchstock_ipad_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'kv';

  function openDB() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) return reject(new Error('IndexedDB not supported'));
      const req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      return null;
    }
  }

  async function idbSet(key, val) {
    try {
      const db = await openDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const req = tx.objectStore(STORE_NAME).put(val, key);
        req.onsuccess = () => resolve(true);
        req.onerror = () => reject(req.error);
      });
    } catch (e) {
      return false;
    }
  }

  // ---------- 日期與數值工具 ----------
  function toDateStr(tsSec) {
    const d = new Date((tsSec + 8 * 3600) * 1000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function daysAgoStr(days) {
    const d = new Date(Date.now() - days * 86400000);
    return d.toISOString().slice(0, 10);
  }

  function roundN(v, n = 2) {
    if (v == null || Number.isNaN(v)) return null;
    const p = Math.pow(10, n);
    return Math.round(v * p) / p;
  }

  // ---------- HTTP Fetch (CapacitorHttp 自動接管 fetch 繞過 CORS) ----------
  async function fetchJson(url, timeoutMs = 15000) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // ---------- 資料抓取 (Yahoo Finance + FinMind) ----------
  async function fetchYahooChart(symbol, range = '1y') {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d`;
    const data = await fetchJson(url, 12000);
    const result = data && data.chart && data.chart.result && data.chart.result[0];
    if (!result || !result.timestamp || !result.indicators || !result.indicators.quote) {
      return [];
    }
    const ts = result.timestamp;
    const q = result.indicators.quote[0];
    const map = new Map();
    for (let i = 0; i < ts.length; i++) {
      const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume[i];
      if (o == null || h == null || l == null || c == null) continue;
      const date = toDateStr(ts[i]);
      map.set(date, {
        date,
        open: roundN(Number(o), 2),
        high: roundN(Number(h), 2),
        low: roundN(Number(l), 2),
        close: roundN(Number(c), 2),
        volume: Math.round(Number(v || 0)),
      });
    }
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  async function fetchStockPricesYahoo(sid, existingBars) {
    // 若已有歷史資料，只抓 6mo 並合併；若無則抓 2y
    const range = existingBars && existingBars.length >= 120 ? '6mo' : '2y';
    let bars = [];
    for (const suffix of ['.TW', '.TWO']) {
      try {
        bars = await fetchYahooChart(sid + suffix, range);
        if (bars.length > 0) break;
      } catch (e) {
        // try next suffix
      }
    }
    if (!bars.length && (!existingBars || !existingBars.length)) {
      // 備援 FinMind 日K
      try {
        const start = daysAgoStr(560);
        const j = await fetchJson(`${API_FINMIND}?dataset=TaiwanStockPrice&data_id=${sid}&start_date=${start}`, 20000);
        if (j && j.status === 200 && Array.isArray(j.data)) {
          bars = j.data
            .filter(x => x.open != null && x.close != null)
            .map(x => ({
              date: x.date,
              open: Number(x.open),
              high: Number(x.max),
              low: Number(x.min),
              close: Number(x.close),
              volume: Number(x.Trading_Volume || 0),
            }));
        }
      } catch (e) {}
    }
    const merged = new Map();
    (existingBars || []).forEach(b => merged.set(b.date, b));
    bars.forEach(b => merged.set(b.date, b));
    return Array.from(merged.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  async function fetchRevenueFilter(sid, fallbackStock) {
    const cacheKey = `rev_${sid}`;
    const cached = await idbGet(cacheKey);
    const now = Date.now();
    // 月營收每月公布一次，快取 7 天避免重複消耗 FinMind 次數
    if (cached && cached.ts && (now - cached.ts) < 7 * 86400000) {
      return { ok: cached.ok, yoy: cached.yoy };
    }
    try {
      const start = daysAgoStr(550);
      const j = await fetchJson(`${API_FINMIND}?dataset=TaiwanStockMonthRevenue&data_id=${sid}&start_date=${start}`, 15000);
      if (j && j.status === 200 && Array.isArray(j.data) && j.data.length >= 15) {
        const sorted = [...j.data].sort((a, b) => a.date.localeCompare(b.date));
        const dedup = [];
        const seen = new Set();
        for (const r of sorted) {
          if (!seen.has(r.date)) {
            seen.add(r.date);
            dedup.push({ date: r.date, rev: Number(r.revenue) });
          }
        }
        const yoys = [];
        for (let i = 12; i < dedup.length; i++) {
          const prev = dedup[i - 12].rev;
          if (prev > 0) {
            yoys.push((dedup[i].rev / prev - 1) * 100);
          }
        }
        if (yoys.length >= 3) {
          const last3 = yoys.slice(-3);
          const ok = last3.every(v => v > 0);
          const yoy = roundN(last3[last3.length - 1], 1);
          await idbSet(cacheKey, { ts: now, ok, yoy });
          return { ok, yoy };
        }
      }
    } catch (e) {
      // FinMind 限流或離線時，沿用舊資料的營收通過狀態
    }
    if (fallbackStock) {
      return { ok: fallbackStock.status !== 'FAIL', yoy: fallbackStock.yoy ?? null };
    }
    return { ok: true, yoy: null };
  }

  async function fetchInstitutional(sid) {
    const today = daysAgoStr(0);
    const cacheKey = `inst_${sid}`;
    const cached = await idbGet(cacheKey);
    if (cached && cached.date === today && cached.data) {
      return cached.data;
    }
    try {
      const start = daysAgoStr(45);
      const j = await fetchJson(`${API_FINMIND}?dataset=TaiwanStockInstitutionalInvestorsBuySell&data_id=${sid}&start_date=${start}`, 15000);
      if (j && j.status === 200 && Array.isArray(j.data) && j.data.length > 0) {
        const totalByDate = {};
        const foreignByDate = {};
        for (const row of j.data) {
          const net = Number(row.buy || 0) - Number(row.sell || 0);
          if (row.name === 'Foreign_Investor') {
            foreignByDate[row.date] = (foreignByDate[row.date] || 0) + net;
            totalByDate[row.date] = (totalByDate[row.date] || 0) + net;
          } else if (row.name === 'Investment_Trust') {
            totalByDate[row.date] = (totalByDate[row.date] || 0) + net;
          }
        }
        const payload = { total: totalByDate, foreign: foreignByDate };
        await idbSet(cacheKey, { date: today, data: payload });
        return payload;
      }
    } catch (e) {}
    return cached ? cached.data : null;
  }

  async function fetchTaiex() {
    try {
      const bars = await fetchYahooChart('^TWII', '2y');
      if (bars.length > 80) return bars;
    } catch (e) {}
    return null;
  }

  // ---------- 技術指標與策略計算 (對齊 wstock.py) ----------
  function rollingMean(arr, period) {
    const out = new Array(arr.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      sum += arr[i];
      if (i >= period) sum -= arr[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function rollingMaxShift1(arr, period) {
    const out = new Array(arr.length).fill(NaN);
    for (let i = period; i < arr.length; i++) {
      let mx = -Infinity;
      for (let j = i - period; j < i; j++) {
        if (arr[j] > mx) mx = arr[j];
      }
      out[i] = mx;
    }
    return out;
  }

  function rollingMinShift1(arr, period) {
    const out = new Array(arr.length).fill(NaN);
    for (let i = period; i < arr.length; i++) {
      let mn = Infinity;
      for (let j = i - period; j < i; j++) {
        if (arr[j] < mn) mn = arr[j];
      }
      out[i] = mn;
    }
    return out;
  }

  function rollingMeanShift1(arr, period) {
    const out = new Array(arr.length).fill(NaN);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      if (i >= period) {
        out[i] = sum / period;
        sum -= arr[i - period];
      }
      sum += arr[i];
    }
    return out;
  }

  function ewmAlpha(arr, alpha) {
    const out = new Array(arr.length).fill(NaN);
    if (!arr.length) return out;
    out[0] = arr[0];
    for (let i = 1; i < arr.length; i++) {
      out[i] = alpha * arr[i] + (1 - alpha) * out[i - 1];
    }
    return out;
  }

  function calcRSI(closes, n = 14) {
    const up = new Array(closes.length).fill(0);
    const dn = new Array(closes.length).fill(0);
    for (let i = 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      up[i] = diff > 0 ? diff : 0;
      dn[i] = diff < 0 ? -diff : 0;
    }
    const eUp = ewmAlpha(up, 1 / n);
    const eDn = ewmAlpha(dn, 1 / n);
    return closes.map((_, i) => {
      if (eDn[i] === 0) return eUp[i] === 0 ? 50 : 100;
      return 100 - 100 / (1 + eUp[i] / eDn[i]);
    });
  }

  function stateful(entryArr, exitArr) {
    let pos = 0;
    return entryArr.map((e, i) => {
      if (pos === 0 && e) pos = 1;
      else if (pos === 1 && exitArr[i]) pos = 0;
      return pos;
    });
  }

  function getTickSize(raw) {
    if (raw < 10) return 0.01;
    if (raw < 50) return 0.05;
    if (raw < 100) return 0.1;
    if (raw < 500) return 0.5;
    if (raw < 1000) return 1.0;
    return 5.0;
  }

  function calcLimitUp(prevC) {
    if (prevC <= 0 || Number.isNaN(prevC)) return Infinity;
    const raw = roundN(prevC * 1.10, 4);
    const tick = getTickSize(raw);
    return roundN(Math.floor(roundN(raw / tick, 6)) * tick, 2);
  }

  function calcLimitDown(prevC) {
    if (prevC <= 0 || Number.isNaN(prevC)) return 0.0;
    const raw = roundN(prevC * 0.90, 4);
    const tick = getTickSize(raw);
    return roundN(Math.ceil(roundN(raw / tick, 6)) * tick, 2);
  }

  function statefulTrade(entry, exitCond, close, maExitLine, isLimitUp, isLimitDown, maExitEnabled) {
    let pos = 0;
    let sawAbove = false;
    let consecAbove = 0;
    let pendingExit = false;
    const out = new Array(entry.length).fill(0);

    for (let i = 0; i < entry.length; i++) {
      const e = entry[i];
      const c = close[i];
      const m10 = maExitLine[i];
      const x = exitCond[i];
      const lUp = isLimitUp ? Boolean(isLimitUp[i]) : false;
      const lDown = isLimitDown ? Boolean(isLimitDown[i]) : false;

      if (pos === 0) {
        if (e && !lDown) {
          pos = 1;
          consecAbove = (!Number.isNaN(m10) && c >= m10) ? 1 : 0;
          sawAbove = !Number.isNaN(m10) && c >= m10 * 1.015;
          pendingExit = false;
        }
      } else if (pos === 1) {
        if (!Number.isNaN(m10) && c >= m10) consecAbove += 1;
        else consecAbove = 0;

        if (!Number.isNaN(m10) && (consecAbove >= 2 || c >= m10 * 1.015)) {
          sawAbove = true;
        }

        const sellByMa = (maExitEnabled && sawAbove && !Number.isNaN(m10) && c < m10);
        const shouldExit = x || sellByMa || pendingExit;
        if (shouldExit) {
          if (lUp) {
            pendingExit = true;
          } else {
            pos = 0;
            sawAbove = false;
            consecAbove = 0;
            pendingExit = false;
          }
        }
      }
      out[i] = pos;
    }
    return out;
  }

  function backtest(pos, bars, first) {
    const closed = [];
    let ent = null;
    for (let i = 0; i < bars.length - 1; i++) {
      const diff = i === 0 ? 0 : pos[i] - pos[i - 1];
      if (diff === 1) {
        ent = i + 1;
      } else if (diff === -1 && ent !== null) {
        if (ent >= first) {
          const ret = ((bars[i + 1].open * (1 - FEE - TAX)) / (bars[ent].open * (1 + FEE)) - 1) * 100;
          closed.push(roundN(ret, 2));
        }
        ent = null;
      }
    }
    let openRet = null;
    if (ent !== null && ent >= first) {
      const ret = ((bars[bars.length - 1].close * (1 - FEE - TAX)) / (bars[ent].open * (1 + FEE)) - 1) * 100;
      openRet = roundN(ret, 2);
    }
    let total = 1.0;
    for (const r of closed) total *= (1 + r / 100);
    if (openRet !== null) total *= (1 + openRet / 100);
    return { closed, openRet, total };
  }

  function makeLineSeries(bars, values, startIdx) {
    const out = [];
    for (let i = startIdx; i < bars.length; i++) {
      if (!Number.isNaN(values[i]) && values[i] != null) {
        out.push({ time: bars[i].date, value: roundN(values[i], 2) });
      }
    }
    return out;
  }

  function marketPayload(bars) {
    const closes = bars.map(b => b.close);
    const res10 = rollingMean(closes, 10);
    const res20 = rollingMean(closes, 20);
    const startIdx = Math.max(0, bars.length - SHOW_BARS);
    const last = closes[closes.length - 1];
    const r10 = res10[res10.length - 1];
    return {
      close: makeLineSeries(bars, closes, startIdx),
      res10: makeLineSeries(bars, res10, startIdx),
      res20: makeLineSeries(bars, res20, startIdx),
      last: roundN(last, 2),
      res10_last: roundN(r10, 2),
      gap: roundN((r10 / last - 1) * 100, 2),
      asof: bars[bars.length - 1].date,
    };
  }

  function computeRSPercentiles(barsBySid) {
    // 對齊所有日期，計算 126 日報酬率的橫截面百分比排名
    const dateSet = new Set();
    const sids = Object.keys(barsBySid);
    for (const sid of sids) {
      for (const b of barsBySid[sid]) dateSet.add(b.date);
    }
    const allDates = Array.from(dateSet).sort();
    const dateIdx = new Map(allDates.map((d, idx) => [d, idx]));

    const closesMat = {};
    const retMat = {};
    for (const sid of sids) {
      const arr = new Array(allDates.length).fill(NaN);
      for (const b of barsBySid[sid]) {
        arr[dateIdx.get(b.date)] = b.close;
      }
      // ffill
      for (let i = 1; i < arr.length; i++) {
        if (Number.isNaN(arr[i]) && !Number.isNaN(arr[i - 1])) arr[i] = arr[i - 1];
      }
      closesMat[sid] = arr;
      const ret = new Array(allDates.length).fill(NaN);
      for (let i = RS_LOOKBACK; i < allDates.length; i++) {
        if (!Number.isNaN(arr[i]) && !Number.isNaN(arr[i - RS_LOOKBACK]) && arr[i - RS_LOOKBACK] > 0) {
          ret[i] = arr[i] / arr[i - RS_LOOKBACK] - 1;
        }
      }
      retMat[sid] = ret;
    }

    const rsPctBySid = {};
    for (const sid of sids) rsPctBySid[sid] = {};

    for (let i = RS_LOOKBACK; i < allDates.length; i++) {
      const valid = [];
      for (const sid of sids) {
        const v = retMat[sid][i];
        if (!Number.isNaN(v)) valid.push({ sid, v });
      }
      if (!valid.length) continue;
      valid.sort((a, b) => a.v - b.v);
      const n = valid.length;
      const dStr = allDates[i];
      for (let k = 0; k < n; k++) {
        rsPctBySid[valid[k].sid][dStr] = (k + 1) / n;
      }
    }
    return rsPctBySid;
  }

  function analyzeStock(sid, name, sector, bars, yoy, fundOk, rsMap, inst, cfg) {
    if (!bars || bars.length < 120) return null;
    const len = bars.length;
    const c = bars.map(b => b.close);
    const h = bars.map(b => b.high);
    const l = bars.map(b => b.low);
    const v = bars.map(b => b.volume);

    const ma5 = rollingMean(c, 5);
    const ma10 = rollingMean(c, 10);
    const ma20 = rollingMean(c, 20);
    const ma60 = rollingMean(c, 60);
    const hi20 = rollingMaxShift1(h, 20);
    const lo10 = rollingMinShift1(l, 10);

    const ema12 = ewmAlpha(c, 2 / 13);
    const ema26 = ewmAlpha(c, 2 / 27);
    const macd = ema12.map((val, i) => val - ema26[i]);
    const sig = ewmAlpha(macd, 2 / 10);
    const r = calcRSI(c, 14);

    const sMa = ma20.map((val, i) => (!Number.isNaN(val) && !Number.isNaN(ma60[i]) && val > ma60[i]) ? 1 : 0);
    const sDc = stateful(
      c.map((val, i) => !Number.isNaN(hi20[i]) && val > hi20[i]),
      c.map((val, i) => !Number.isNaN(lo10[i]) && val < lo10[i])
    );
    const sMacd = macd.map((val, i) => val > sig[i] ? 1 : 0);
    const sRsi = stateful(
      r.map((val, i) => i > 0 && val > 30 && r[i - 1] <= 30),
      r.map((val, i) => (i > 0 && val < 70 && r[i - 1] >= 70) || (!Number.isNaN(ma60[i]) && c[i] < ma60[i]))
    );
    const rsp = bars.map(b => (rsMap && rsMap[b.date] != null) ? rsMap[b.date] : NaN);
    const sRs = stateful(
      rsp.map(val => !Number.isNaN(val) && val >= 0.7),
      rsp.map(val => !Number.isNaN(val) && val < 0.5)
    );
    const vma = rollingMeanShift1(v, 20);
    const sVb = stateful(
      c.map((val, i) => !Number.isNaN(hi20[i]) && !Number.isNaN(vma[i]) && val > hi20[i] && v[i] > 1.5 * vma[i]),
      c.map((val, i) => !Number.isNaN(ma20[i]) && val < ma20[i])
    );

    let sInst = new Array(len).fill(0);
    let inst5 = null;
    let foreignToday = null;
    let foreignDate = null;
    let foreignIsToday = false;

    if (inst && inst.total) {
      const net = bars.map(b => Number(inst.total[b.date] || 0));
      for (let i = 19; i < len; i++) {
        let sum5 = 0, sum20 = 0;
        for (let j = i - 4; j <= i; j++) sum5 += net[j];
        for (let j = i - 19; j <= i; j++) sum20 += net[j];
        if (sum5 > 0 && sum20 > 0) sInst[i] = 1;
      }
      let s5 = 0;
      for (let i = Math.max(0, len - 5); i < len; i++) s5 += net[i];
      inst5 = Math.round(s5 / 1000);

      const latestDate = bars[len - 1].date;
      if (inst.foreign) {
        const fDates = Object.keys(inst.foreign).sort();
        if (fDates.length > 0) {
          if (inst.foreign[latestDate] != null) {
            foreignToday = Math.round(inst.foreign[latestDate] / 1000);
            foreignDate = latestDate;
            foreignIsToday = true;
          } else {
            const lastD = fDates[fDates.length - 1];
            foreignToday = Math.round(inst.foreign[lastD] / 1000);
            foreignDate = lastD;
            foreignIsToday = false;
          }
        }
      }
    }

    const score = c.map((_, i) => sMa[i] + sDc[i] + sMacd[i] + sRsi[i] + sRs[i] + sVb[i] + sInst[i]);

    const isLimitUp = new Array(len).fill(false);
    const isLimitDown = new Array(len).fill(false);
    for (let i = 1; i < len; i++) {
      const prevC = c[i - 1];
      const lup = calcLimitUp(prevC);
      const ldown = calcLimitDown(prevC);
      isLimitUp[i] = (c[i] >= lup - 0.001) || (c[i] >= prevC * 1.095 && c[i] === h[i]);
      isLimitDown[i] = (c[i] <= ldown + 0.001) || (c[i] <= prevC * 0.905 && c[i] === l[i]);
    }

    const revLoDays = Number(cfg.rev_lo_days || 10);
    const revHiDays = Number(cfg.rev_hi_days || 20);
    const noBuyLdown = Boolean(cfg.no_buy_limit_down !== false);
    const noSellLup = Boolean(cfg.no_sell_limit_up !== false);
    const maExitEn = Boolean(cfg.ma_exit_enabled !== false);
    const maExitP = Number(cfg.ma_exit_period || 10);
    const revTrigger = cfg.rev_buy_trigger || 'intraday';
    const vBuyScore = Number(cfg.vote_buy_score || 4);
    const vSellScore = Number(cfg.vote_sell_score || 2);
    const sigMode = cfg.signal_mode || 'reverse';
    const watchScore = Math.max(1, vBuyScore - 1);

    const loRef = rollingMinShift1(l, revLoDays);
    const hiRef = rollingMaxShift1(h, revHiDays);
    const maExitLine = maExitP === 5 ? ma5 : maExitP === 20 ? ma20 : ma10;

    const revEntry = bars.map((_, i) => !Number.isNaN(loRef[i]) && ((revTrigger === 'intraday' ? l[i] : c[i]) < loRef[i]));
    const revExit = bars.map((_, i) => !Number.isNaN(hiRef[i]) && c[i] > hiRef[i]);

    const posVote = statefulTrade(
      score.map(s => s >= vBuyScore),
      score.map(s => s <= vSellScore),
      c, maExitLine,
      noSellLup ? isLimitUp : null,
      noBuyLdown ? isLimitDown : null,
      maExitEn
    );
    const posRev = statefulTrade(
      revEntry, revExit, c, maExitLine,
      noSellLup ? isLimitUp : null,
      noBuyLdown ? isLimitDown : null,
      maExitEn
    );

    const rev = sigMode === 'reverse';
    const pos = rev ? posRev : posVote;
    const altPos = rev ? posVote : posRev;

    const n = Math.min(SHOW_BARS, len);
    const first = len - n;
    const btMain = backtest(pos, bars, first);
    const btAlt = backtest(altPos, bars, first);

    const markers = [];
    for (let i = first; i < len; i++) {
      const tr = i === 0 ? 0 : pos[i] - pos[i - 1];
      if (tr === 1) {
        markers.push({
          time: bars[i].date, position: 'belowBar', color: '#ff40ff',
          shape: 'arrowUp', size: 3, text: `買 ${c[i].toFixed(1)}`,
        });
      } else if (tr === -1) {
        markers.push({
          time: bars[i].date, position: 'aboveBar', color: '#ff9100',
          shape: 'arrowDown', size: 3, text: `賣 ${c[i].toFixed(1)}`,
        });
      }
    }

    let fresh = false;
    for (let i = Math.max(1, len - 5); i < len; i++) {
      if (posVote[i] - posVote[i - 1] === 1) { fresh = true; break; }
    }

    const sc = score[len - 1];
    const lastLdown = isLimitDown[len - 1];
    const status = !fundOk
      ? 'FAIL'
      : (sc >= vBuyScore && lastLdown)
        ? 'WATCH'
        : sc >= vBuyScore
          ? 'BUY'
          : sc >= watchScore ? 'WATCH' : 'NONE';

    const sliceBars = bars.slice(first);
    return {
      id: sid,
      name,
      sector,
      status,
      score: sc,
      asof: bars[len - 1].date,
      fresh,
      close: roundN(c[len - 1], 2),
      chg: roundN((c[len - 1] / c[len - 2] - 1) * 100, 2),
      yoy,
      strat: roundN((btMain.total - 1) * 100, 1),
      tr: btMain.closed,
      open_ret: btMain.openRet,
      mode: sigMode,
      alt: {
        mode: rev ? 'vote' : 'reverse',
        tr: btAlt.closed,
        open_ret: btAlt.openRet,
        strat: roundN((btAlt.total - 1) * 100, 1),
      },
      bh: roundN((c[len - 1] / bars[first].open - 1) * 100, 1),
      max: 7,
      inst5,
      f_vol: foreignToday,
      f_date: foreignDate,
      f_today: foreignIsToday,
      rs_top: Number.isNaN(rsp[len - 1]) ? null : Math.max(1, Math.round((1 - rsp[len - 1]) * 100)),
      detail: {
        ma: sMa[len - 1], dc: sDc[len - 1], macd: sMacd[len - 1],
        rsi: sRsi[len - 1], rs: sRs[len - 1], vb: sVb[len - 1], inst: sInst[len - 1],
      },
      candles: sliceBars.map(b => ({ time: b.date, open: b.open, high: b.high, low: b.low, close: b.close })),
      volume: sliceBars.map(b => ({
        time: b.date,
        volume: Math.round(b.volume / 1000),
        value: Math.round(b.volume / 1000),
        color: b.close >= b.open ? '#ef535088' : '#26a69a88',
      })),
      ma5: makeLineSeries(bars, ma5, first),
      ma10: makeLineSeries(bars, ma10, first),
      ma20: makeLineSeries(bars, ma20, first),
      ma60: makeLineSeries(bars, ma60, first),
      hi20: makeLineSeries(bars, hiRef, first),
      lo10: makeLineSeries(bars, loRef, first),
      lv: {
        ma5: roundN(ma5[len - 1], 2),
        ma10: roundN(ma10[len - 1], 2),
        ma20: roundN(ma20[len - 1], 2),
        ma60: roundN(ma60[len - 1], 2),
        hi20: roundN(hi20[len - 1], 2),
        lo10: roundN(lo10[len - 1], 2),
      },
      markers,
    };
  }

  // ---------- 全市場 / 族群掃描主流程 ----------
  async function runScan(sectorFilter, existingList, sectorsMap, cfg, onProgress) {
    const existingMap = new Map((existingList || []).map(s => [s.id, s]));
    const universe = [];
    for (const [sec, stocks] of Object.entries(sectorsMap)) {
      if (sectorFilter && sec !== sectorFilter) continue;
      for (const [sid, name] of Object.entries(stocks)) {
        universe.push({ sid, name, sector: sec });
      }
    }

    const barsBySid = {};
    const fundBySid = {};
    const instBySid = {};
    const total = universe.length;
    let done = 0;

    // 恢復過去存入 IndexedDB 的完整 K 線基底
    const savedBarsMap = (await idbGet('all_bars_map')) || {};

    // 分批並行抓取 (每批 6 檔，兼顧速度與避免觸發伺服器限流)
    const BATCH = 6;
    for (let i = 0; i < total; i += BATCH) {
      const chunk = universe.slice(i, i + BATCH);
      await Promise.all(chunk.map(async (item) => {
        const oldStock = existingMap.get(item.sid);
        let baseBars = savedBarsMap[item.sid] || [];
        if (!baseBars.length && oldStock && Array.isArray(oldStock.candles)) {
          const volMap = new Map((oldStock.volume || []).map(v => [v.time, (v.volume || v.value || 0) * 1000]));
          baseBars = oldStock.candles.map(c => ({
            date: typeof c.time === 'string' ? c.time : `${c.time.year}-${String(c.time.month).padStart(2, '0')}-${String(c.time.day).padStart(2, '0')}`,
            open: c.open, high: c.high, low: c.low, close: c.close,
            volume: volMap.get(c.time) || 0,
          }));
        }

        const [bars, rev, inst] = await Promise.all([
          fetchStockPricesYahoo(item.sid, baseBars),
          fetchRevenueFilter(item.sid, oldStock),
          fetchInstitutional(item.sid),
        ]);

        if (bars.length > 0) {
          barsBySid[item.sid] = bars;
          savedBarsMap[item.sid] = bars.slice(-380);
        }
        fundBySid[item.sid] = rev;
        instBySid[item.sid] = inst;

        done += 1;
        if (onProgress) onProgress(done, total, item);
      }));
    }

    // 若是單一族群更新，仍保留其他族群的歷史收盤價以計算全市場 RS 強勢排名
    const rsSourceBars = { ...barsBySid };
    for (const [sid, s] of existingMap.entries()) {
      if (!rsSourceBars[sid] && Array.isArray(s.candles) && s.candles.length) {
        rsSourceBars[sid] = s.candles.map(c => ({
          date: typeof c.time === 'string' ? c.time : `${c.time.year}-${String(c.time.month).padStart(2, '0')}-${String(c.time.day).padStart(2, '0')}`,
          close: c.close,
        }));
      }
    }
    const rsPctBySid = computeRSPercentiles(rsSourceBars);

    const out = [];
    for (const item of universe) {
      const bars = barsBySid[item.sid];
      if (!bars || bars.length < 120) continue;
      const rev = fundBySid[item.sid] || { ok: true, yoy: null };
      const res = analyzeStock(
        item.sid, item.name, item.sector, bars,
        rev.yoy, rev.ok, rsPctBySid[item.sid], instBySid[item.sid], cfg
      );
      if (res) out.push(res);
    }

    let mkt = null;
    const taiexBars = await fetchTaiex();
    if (taiexBars && taiexBars.length > 80) {
      mkt = marketPayload(taiexBars);
    }

    await idbSet('all_bars_map', savedBarsMap);

    // 合併保留其他族群資料並寫入 IndexedDB 持久化
    let fullData = out;
    if (sectorFilter) {
      const map = new Map((existingList || []).map(s => [s.id, s]));
      out.forEach(s => map.set(s.id, s));
      fullData = Array.from(map.values());
    }

    const now = new Date();
    const nowTime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    await idbSet('latest_scan', { data: fullData, mkt, time: nowTime, ts: Date.now() });

    return { data: out, fullData, mkt, time: nowTime };
  }

  async function restoreSavedScan() {
    return await idbGet('latest_scan');
  }

  global.IpadScanner = {
    runScan,
    restoreSavedScan,
    analyzeStock,
    computeRSPercentiles,
    marketPayload,
  };
})(window);
