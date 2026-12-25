import {
  CRYPTO_ASSETS,
  isCryptoCode,
  isMarketCode,
  marketMeta,
  type CryptoCode,
  type HistoryPoint,
  type HistoryResponse,
  type MarketCode,
} from '@/app/lib/fx';
import {
  FXCM_SPOT_MARKET,
  getFxcmSpotMidAt,
  getFxcmSpotMinuteCandles,
  getFxcmSpotRate,
} from '@/app/lib/fx-server';
import { isAnyCurrency, type AnyCurrency } from '@/app/lib/pairs';

interface FawazUsdResponse {
  date?: string;
  usd?: Record<string, number>;
}

function buildSampleDates(range: '7d' | '1m' | '3m'): string[] {
  const totalDays = range === '7d' ? 7 : range === '1m' ? 30 : 90;
  const step = range === '3m' ? 5 : 1;
  const dates: string[] = [];

  for (let offset = totalDays; offset >= 1; offset -= step) {
    const d = new Date(Date.now() - offset * 86_400_000);
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

function rateMgaOf(data: FawazUsdResponse, code: AnyCurrency): number | null {
  const usdMga = data.usd?.mga;
  if (typeof usdMga !== 'number' || usdMga <= 0) return null;
  if (code === 'MGA') return 1;
  if (code === 'USD') return usdMga;
  const cross = data.usd?.[code.toLowerCase()];
  if (typeof cross !== 'number' || cross <= 0) return null;
  return usdMga / cross;
}

function usdPriceOf(data: FawazUsdResponse, code: AnyCurrency): number | null {
  // Price of 1 unit of `code` in USD, from a USD-based daily snapshot.
  if (code === 'USD') return 1;
  if (isCryptoCode(code)) return null; // crypto legs come from Kraken candles
  const usdMga = data.usd?.mga;
  if (typeof usdMga !== 'number' || usdMga <= 0) return null;
  if (code === 'MGA') return 1 / usdMga;
  const cross = data.usd?.[code.toLowerCase()];
  if (typeof cross !== 'number' || cross <= 0) return null;
  return 1 / cross;
}

const fiatDailyCache = new Map<string, FawazUsdResponse>();

async function fetchUsdMapForDate(
  date: string
): Promise<{ date: string; data: FawazUsdResponse } | null> {
  const cached = fiatDailyCache.get(date);
  if (cached) return { date, data: cached };
  try {
    const res = await fetch(
      `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/usd.json`,
      { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as FawazUsdResponse;
    if (!data.usd?.mga) return null;
    if (fiatDailyCache.size > 400) fiatDailyCache.clear();
    fiatDailyCache.set(date, data);
    return { date, data };
  } catch {
    return null;
  }
}

/** Run async tasks with a small concurrency cap (avoids CDN rate limits). */
async function mapLimited<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Latest USD price of a crypto from the public Coinbase ticker. */
async function fetchCryptoLatestUsd(code: CryptoCode): Promise<number | null> {
  try {
    const res = await fetch(
      `https://api.exchange.coinbase.com/products/${code}-USD/ticker`,
      { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { price?: string };
    const price = Number(data.price);
    return price > 0 ? price : null;
  } catch {
    return null;
  }
}

interface KrakenOhlcResponse {
  result?: Record<string, unknown[][]>;
  error?: string[];
}

interface OhlcTuple {
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

function parseKrakenOhlc(data: KrakenOhlcResponse): Map<number, OhlcTuple> {
  const map = new Map<number, OhlcTuple>();
  const result = data.result ?? {};
  const key = Object.keys(result).find((k) => k !== 'last');
  for (const candle of (key ? result[key] : []) ?? []) {
    const t = Number(candle[0]);
    const o = Number(candle[1]);
    const h = Number(candle[2]);
    const l = Number(candle[3]);
    const c = Number(candle[4]);
    const v = Number(candle[6]) || 0;
    if (Number.isFinite(t) && o > 0 && h > 0 && l > 0 && c > 0) {
      map.set(t, { o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v });
    }
  }
  return map;
}

/** Daily Kraken OHLCV candles (USD) mapped by UTC date, today included. */
async function fetchCryptoDailyUsd(
  code: CryptoCode,
  sinceDate: string
): Promise<Map<string, OhlcTuple>> {
  const asset = CRYPTO_ASSETS.find((c) => c.code === code);
  if (!asset) return new Map();
  const since = Math.floor(Date.parse(`${sinceDate}T00:00:00Z`) / 1000);
  const today = new Date().toISOString().slice(0, 10);
  const load = async (): Promise<Map<string, OhlcTuple>> => {
    const out = new Map<string, OhlcTuple>();
    try {
      // No `since`: Kraken's cached `since` responses are sometimes truncated
      // (stale edge cache). Fetching the last 720 daily candles is reliable and
      // we slice the requested range below.
      const res = await fetch(
        `https://api.kraken.com/0/public/OHLC?pair=${asset.krakenPair}&interval=1440`,
        { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } }
      );
      if (!res.ok) return out;
      const data = (await res.json()) as KrakenOhlcResponse;
      for (const [t, candle] of parseKrakenOhlc(data)) {
        if (t < since) continue;
        out.set(new Date(t * 1000).toISOString().slice(0, 10), candle);
      }
    } catch {
      // Empty map: the pair simply renders without history points.
    }
    return out;
  };
  let out = await load();
  if (!out.has(today)) {
    // Stale/truncated Kraken payload: give its edge cache a moment to refresh.
    await new Promise((resolve) => setTimeout(resolve, 350));
    const retry = await load();
    if (retry.has(today) || retry.size > out.size) out = retry;
  }
  return out;
}

/**
 * Historical rate for `currency`/`quote` on a given day (1 currency = X quote).
 * `quote` defaults to MGA for backward compatibility.
 */
async function fetchSnapshotForDate(
  date: string,
  currency: AnyCurrency,
  quote: AnyCurrency,
): Promise<HistoryPoint | null> {
  const url = `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/usd.json`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(5000),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as FawazUsdResponse;
    const baseRate = rateMgaOf(data, currency);
    const quoteRate = rateMgaOf(data, quote);
    if (!baseRate || !quoteRate) return null;
    return { date, rate: baseRate / quoteRate };
  } catch {
    return null;
  }
}

async function fetchKrakenMinuteSlice(
  krakenPair: string,
  sinceSec: number,
  sinceZero = false
): Promise<Map<number, OhlcTuple>> {
  const out = new Map<number, OhlcTuple>();
  try {
    // No `since` (or `since=0`): Kraken's cached `since` responses are
    // sometimes truncated (stale edge cache). The full payload holds the last
    // 720 1-minute candles (~12 h); callers slice from `sinceSec`.
    const res = await fetch(
      `https://api.kraken.com/0/public/OHLC?pair=${krakenPair}&interval=1${
        sinceZero ? '&since=0' : ''
      }`,
      { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } }
    );
    if (!res.ok) return out;
    const data = (await res.json()) as KrakenOhlcResponse;
    for (const [t, candle] of parseKrakenOhlc(data)) {
      if (t >= sinceSec) out.set(t, candle);
    }
  } catch {
    // Empty map: caller retries or falls back.
  }
  return out;
}

async function fetchCoinbaseMinuteUsd(
  code: CryptoCode,
  sinceSec: number
): Promise<Map<number, OhlcTuple>> {
  const out = new Map<number, OhlcTuple>();
  try {
    const res = await fetch(
      `https://api.exchange.coinbase.com/products/${code}-USD/candles?granularity=60`,
      { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } }
    );
    if (!res.ok) return out;
    const rows = (await res.json()) as unknown;
    if (!Array.isArray(rows)) return out;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 6) continue;
      // Coinbase: [time, low, high, open, close, volume]
      const t = Number(row[0]);
      const l = Number(row[1]);
      const h = Number(row[2]);
      const o = Number(row[3]);
      const c = Number(row[4]);
      const v = Number(row[5]) || 0;
      if (Number.isFinite(t) && t >= sinceSec && o > 0 && h > 0 && l > 0 && c > 0) {
        out.set(t, { o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v });
      }
    }
  } catch {
    // Empty map: caller keeps the best previous slice.
  }
  return out;
}

function latestMinute(map: Map<number, OhlcTuple>): number {
  let maxT = -1;
  for (const t of map.keys()) if (t > maxT) maxT = t;
  return maxT;
}

/** Align Coinbase's price level onto Kraken's using the latest shared minute. */
function mergeMinuteSources(
  kraken: Map<number, OhlcTuple>,
  coinbase: Map<number, OhlcTuple>,
  sinceSec: number
): Map<number, OhlcTuple> {
  if (coinbase.size === 0) return kraken;
  if (kraken.size === 0) return coinbase;

  let anchorT = -1;
  for (const t of kraken.keys()) {
    if (coinbase.has(t) && t > anchorT) anchorT = t;
  }
  let factor = 1;
  if (anchorT > 0) {
    const kc = kraken.get(anchorT)?.c ?? 0;
    const cc = coinbase.get(anchorT)?.c ?? 0;
    const ratio = cc > 0 ? kc / cc : 0;
    if (ratio > 0.5 && ratio < 2) factor = ratio;
  }

  const out = new Map<number, OhlcTuple>();
  for (const [t, cb] of coinbase) {
    if (t < sinceSec) continue;
    out.set(t, {
      o: cb.o * factor,
      h: cb.h * factor,
      l: cb.l * factor,
      c: cb.c * factor,
      v: cb.v,
    });
  }

  const freshBefore = Math.floor(Date.now() / 1000) - 150;
  for (const [t, k] of kraken) {
    if (t < sinceSec) continue;
    const cb = out.get(t);
    if (!cb) {
      out.set(t, k);
      continue;
    }
    const krakenFlat = k.h === k.l;
    const coinbaseFlat = cb.h === cb.l;
    // Illiquid minutes on Kraken repeat the previous close (o=h=l=c), which
    // renders as dead dashes. Keep Coinbase's real range for those minutes,
    // but always trust Kraken near "now" (Coinbase candles lag a few minutes).
    if (!krakenFlat || coinbaseFlat || t >= freshBefore) out.set(t, k);
  }
  return out;
}

async function fetchCryptoMinuteUsd(
  code: CryptoCode,
  sinceSec: number
): Promise<Map<number, OhlcTuple>> {
  const empty = new Map<number, OhlcTuple>();
  const asset = CRYPTO_ASSETS.find((c) => c.code === code);
  if (!asset) return empty;
  const freshBefore = Math.floor(Date.now() / 1000) - 150;

  const [krakenFirst, coinbase] = await Promise.all([
    fetchKrakenMinuteSlice(asset.krakenPair, sinceSec),
    fetchCoinbaseMinuteUsd(code, sinceSec),
  ]);
  let kraken = krakenFirst;

  if (latestMinute(kraken) < freshBefore) {
    // Stale/truncated Kraken payload: retry after a short pause so Kraken's
    // edge cache revalidates, then try an alternate cache key.
    await new Promise((resolve) => setTimeout(resolve, 350));
    const retry = await fetchKrakenMinuteSlice(asset.krakenPair, sinceSec);
    if (latestMinute(retry) >= freshBefore) {
      kraken = retry;
    } else {
      if (retry.size > kraken.size) kraken = retry;
      const sinceZero = await fetchKrakenMinuteSlice(asset.krakenPair, sinceSec, true);
      if (latestMinute(sinceZero) >= freshBefore) kraken = sinceZero;
      else if (sinceZero.size > kraken.size) kraken = sinceZero;
    }
  }
  return mergeMinuteSources(kraken, coinbase, sinceSec);
}

async function fetchLatestFiatUsd(): Promise<FawazUsdResponse | null> {
  try {
    const res = await fetch(
      'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
      { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } }
    );
    return res.ok ? ((await res.json()) as FawazUsdResponse) : null;
  } catch {
    return null;
  }
}

function combineOhlc(
  base: OhlcTuple | null,
  quote: OhlcTuple | null
): OhlcTuple | null {
  if (!base || !quote) return null;
  if (!(base.c > 0 && quote.c > 0 && base.o > 0 && quote.o > 0)) return null;
  const o = base.o / quote.o;
  const c = base.c / quote.c;
  // When one leg is constant (fiat/USD), quote.h === quote.l === quote.c so
  // high/low are exact. For crypto/crypto crosses, bound wicks to avoid
  // impossible unaligned extremes.
  const quoteFlat = quote.h === quote.l;
  const baseFlat = base.h === base.l;
  let h = Math.max(o, c);
  let l = Math.min(o, c);
  if (quoteFlat) {
    h = base.h / quote.c;
    l = base.l / quote.c;
  } else if (baseFlat) {
    h = base.c / quote.l;
    l = base.c / quote.h;
  } else {
    h = Math.max(o, c, base.h / quote.c, base.c / quote.l);
    l = Math.min(o, c, base.l / quote.c, base.c / quote.h);
  }
  return { o, h, l, c, v: base.v || quote.v };
}

/**
 * Live ("now") history for crypto pairs: the last 4 hours of real Kraken
 * 1-minute OHLC candles. The client overlays the WebSocket trade stream on
 * the current minute candle, so it updates sub-second while every candle
 * keeps a real open/high/low/close and volume.
 */
async function fetchCryptoLivePoints(
  currency: AnyCurrency,
  quote: AnyCurrency
): Promise<HistoryPoint[]> {
  const sinceSec = Math.floor(Date.now() / 1000) - 4 * 3600;
  return fetchCryptoIntradayPoints(currency, quote, sinceSec);
}

/**
 * Intraday (1-minute) real OHLC candles for today (or from `sinceSec`),
 * used by crypto pairs. Fiat legs use the latest snapshot as a constant divisor.
 */
async function fetchCryptoIntradayPoints(
  currency: AnyCurrency,
  quote: AnyCurrency,
  overrideSinceSec?: number
): Promise<HistoryPoint[]> {
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const sinceSec = overrideSinceSec ?? Math.floor(dayStart.getTime() / 1000);

  const needsFiat =
    (currency !== 'USD' && !isCryptoCode(currency)) ||
    (quote !== 'USD' && !isCryptoCode(quote));

  const [latestFiat, baseMinutes, quoteMinutes] = await Promise.all([
    needsFiat ? fetchLatestFiatUsd() : Promise.resolve(null),
    isCryptoCode(currency)
      ? fetchCryptoMinuteUsd(currency, sinceSec)
      : Promise.resolve(null),
    isCryptoCode(quote)
      ? fetchCryptoMinuteUsd(quote, sinceSec)
      : Promise.resolve(null),
  ]);

  const ohlcUsdAt = (
    code: AnyCurrency,
    t: number,
    cryptoMap: Map<number, OhlcTuple> | null
  ): OhlcTuple | null => {
    if (isCryptoCode(code)) return cryptoMap?.get(t) ?? null;
    const val = code === 'USD' ? 1 : latestFiat ? usdPriceOf(latestFiat, code) : null;
    return val && val > 0 ? { o: val, h: val, l: val, c: val, v: 0 } : null;
  };

  const times = new Set<number>([
    ...(baseMinutes ? baseMinutes.keys() : []),
    ...(quoteMinutes ? quoteMinutes.keys() : []),
  ]);
  const points: HistoryPoint[] = [];
  for (const t of [...times].sort((a, b) => a - b)) {
    const combo = combineOhlc(
      ohlcUsdAt(currency, t, baseMinutes),
      ohlcUsdAt(quote, t, quoteMinutes)
    );
    if (combo) {
      points.push({
        date: new Date(t * 1000).toISOString(),
        rate: combo.c,
        o: combo.o,
        h: combo.h,
        l: combo.l,
        c: combo.c,
        v: combo.v,
      });
    }
  }
  return points;
}

interface FiatUsdSymbol {
  symbol: string;
  /** True when the Yahoo symbol is USD/XXX (needs inversion to USD per unit). */
  inverse: boolean;
}

/** Yahoo 1-minute FX symbols used to derive any fiat cross in USD terms. */
const FIAT_USD_SYMBOLS: Record<string, FiatUsdSymbol> = {
  EUR: { symbol: 'EURUSD=X', inverse: false },
  GBP: { symbol: 'GBPUSD=X', inverse: false },
  AUD: { symbol: 'AUDUSD=X', inverse: false },
  JPY: { symbol: 'USDJPY=X', inverse: true },
  CNY: { symbol: 'USDCNY=X', inverse: true },
  ZAR: { symbol: 'USDZAR=X', inverse: true },
  MUR: { symbol: 'USDMUR=X', inverse: true },
  CHF: { symbol: 'USDCHF=X', inverse: true },
  CAD: { symbol: 'USDCAD=X', inverse: true },
};

const fiatIntradayCache = new Map<string, { at: number; map: Map<number, OhlcTuple> }>();

function invertOhlcMap(source: Map<number, OhlcTuple>): Map<number, OhlcTuple> {
  const out = new Map<number, OhlcTuple>();
  for (const [t, c] of source) {
    if (!(c.o > 0 && c.h > 0 && c.l > 0 && c.c > 0)) continue;
    out.set(t, {
      o: 1 / c.o,
      h: 1 / c.l,
      l: 1 / c.h,
      c: 1 / c.c,
      v: c.v,
    });
  }
  return out;
}

/** Cached Yahoo intraday candles (raw quoted prices) for a fiat symbol. */
async function fetchFiatYahooIntraday(symbol: string): Promise<Map<number, OhlcTuple>> {
  const now = Date.now();
  const cached = fiatIntradayCache.get(symbol);
  if (cached && now - cached.at < 15_000) return cached.map;
  let map = await fetchYahooChart(symbol, '1d', '1m');
  if (map.size === 0) map = await fetchYahooChart(symbol, '1d', '5m');
  if (map.size > 0) {
    if (fiatIntradayCache.size > 80) fiatIntradayCache.clear();
    fiatIntradayCache.set(symbol, { at: now, map });
    return map;
  }
  return cached?.map ?? map;
}

/** USD value of one unit of a fiat corridor, as real intraday OHLC candles. */
async function fetchFiatUsdLegIntraday(
  code: AnyCurrency
): Promise<Map<number, OhlcTuple> | null> {
  if (code === 'USD') return null;
  const cfg = FIAT_USD_SYMBOLS[code];
  if (!cfg) return null;
  const raw = await fetchFiatYahooIntraday(cfg.symbol);
  if (raw.size === 0) return null;
  return cfg.inverse ? invertOhlcMap(raw) : raw;
}

const liveUsdMgaCache: { at: number; rate: number | null } = { at: 0, rate: null };

/** Latest live USD/MGA rate (fxapi first, daily snapshot as fallback). */
async function fetchLiveUsdMga(): Promise<number | null> {
  const now = Date.now();
  if (
    now - liveUsdMgaCache.at < 15_000 &&
    liveUsdMgaCache.rate &&
    liveUsdMgaCache.rate > 0
  ) {
    return liveUsdMgaCache.rate;
  }
  liveUsdMgaCache.at = now;
  try {
    const res = await fetch('https://fxapi.app/api/usd/mga.json', {
      signal: AbortSignal.timeout(4000),
      headers: { accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as { rate?: number };
      if (typeof data.rate === 'number' && data.rate > 0) {
        liveUsdMgaCache.rate = data.rate;
        return data.rate;
      }
    }
  } catch {
    // Fall back to the daily snapshot below.
  }
  try {
    const latest = await fetchLatestFiatUsd();
    const rate = latest?.usd?.mga;
    if (typeof rate === 'number' && rate > 0) {
      liveUsdMgaCache.rate = rate;
      return rate;
    }
  } catch {
    // Keep the last known value.
  }
  return liveUsdMgaCache.rate;
}

/**
 * Real intraday (1m) history for plain fiat pairs, built from Yahoo FX.
 * MGA has no reliable Yahoo intraday series, so MGA legs use the current
 * live USD/MGA rate while the other leg keeps its real intraday path.
 */
async function fetchFiatIntradayPoints(
  currency: AnyCurrency,
  quote: AnyCurrency,
  isLive: boolean
): Promise<HistoryPoint[]> {
  const needsMga = currency === 'MGA' || quote === 'MGA';
  const [baseMap, quoteMap, usdMga] = await Promise.all([
    fetchFiatUsdLegIntraday(currency),
    fetchFiatUsdLegIntraday(quote),
    needsMga ? fetchLiveUsdMga() : Promise.resolve(null),
  ]);
  const needBase = currency !== 'USD' && currency !== 'MGA';
  const needQuote = quote !== 'USD' && quote !== 'MGA';
  if ((needBase && !baseMap) || (needQuote && !quoteMap)) return [];

  const usdPerMga = needsMga && usdMga && usdMga > 0 ? 1 / usdMga : null;
  if (needsMga && !usdPerMga) return [];
  const constantUsd: OhlcTuple = { o: 1, h: 1, l: 1, c: 1, v: 0 };
  const constantMga: OhlcTuple | null = usdPerMga
    ? { o: usdPerMga, h: usdPerMga, l: usdPerMga, c: usdPerMga, v: 0 }
    : null;

  const baseEntries = baseMap ? [...baseMap.entries()].sort((a, b) => a[0] - b[0]) : [];
  const quoteEntries = quoteMap ? [...quoteMap.entries()].sort((a, b) => a[0] - b[0]) : [];
  const times = [
    ...new Set([
      ...(baseMap ? baseMap.keys() : []),
      ...(quoteMap ? quoteMap.keys() : []),
    ]),
  ].sort((a, b) => a - b);
  // Both legs constant (USD/MGA): the client builds the path from live ticks.
  if (times.length === 0) return [];

  const points: (HistoryPoint & { tSec: number })[] = [];
  let bi = -1;
  let qi = -1;
  for (const t of times) {
    while (bi + 1 < baseEntries.length && baseEntries[bi + 1][0] <= t) bi++;
    while (qi + 1 < quoteEntries.length && quoteEntries[qi + 1][0] <= t) qi++;
    const baseLeg =
      currency === 'USD'
        ? constantUsd
        : currency === 'MGA'
          ? constantMga
          : bi >= 0
            ? baseEntries[bi][1]
            : null;
    const quoteLeg =
      quote === 'USD'
        ? constantUsd
        : quote === 'MGA'
          ? constantMga
          : qi >= 0
            ? quoteEntries[qi][1]
            : null;
    const combo = combineOhlc(baseLeg, quoteLeg);
    if (!combo || !(combo.c > 0) || !Number.isFinite(combo.c)) continue;
    points.push({
      tSec: t,
      date: new Date(t * 1000).toISOString(),
      rate: combo.c,
      o: combo.o,
      h: combo.h,
      l: combo.l,
      c: combo.c,
      v: combo.v,
    });
  }
  if (points.length === 0) return [];

  const nowSec = Math.floor(Date.now() / 1000);
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const sinceSec = isLive
    ? nowSec - 4 * 3600
    : Math.floor(dayStart.getTime() / 1000);
  let selected = points.filter((p) => p.tSec >= sinceSec);
  // Closed FX session (week-end) or very thin data: keep the latest real
  // session slice instead of showing a month of daily points as "live".
  if (selected.length < 2) selected = points.slice(-60);

  return selected.map((p) => ({
    date: p.date,
    rate: p.rate,
    o: p.o,
    h: p.h,
    l: p.l,
    c: p.c,
    v: p.v,
  }));
}

interface YahooChartResult {
  timestamp?: number[];
  indicators?: {
    quote?: Array<{
      open?: Array<number | null>;
      high?: Array<number | null>;
      low?: Array<number | null>;
      close?: Array<number | null>;
      volume?: Array<number | null>;
    }>;
  };
}

interface YahooChartResponse {
  chart?: {
    result?: YahooChartResult[];
    error?: { description?: string } | null;
  };
}

/** Yahoo Finance chart OHLCV candles keyed by unix timestamp (seconds). */
async function fetchYahooChart(
  yahooSymbol: string,
  range: string,
  interval: string,
  includePrePost = false
): Promise<Map<number, OhlcTuple>> {
  const out = new Map<number, OhlcTuple>();
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
  for (const host of hosts) {
    try {
      const res = await fetch(
        `https://${host}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=${range}&interval=${interval}${includePrePost ? '&includePrePost=true' : ''}`,
        {
          signal: AbortSignal.timeout(6000),
          headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' },
        }
      );
      if (!res.ok) continue;
      const data = (await res.json()) as YahooChartResponse;
      const result = data.chart?.result?.[0];
      const ts = result?.timestamp ?? [];
      const q = result?.indicators?.quote?.[0];
      if (!q || ts.length === 0) continue;
      for (let i = 0; i < ts.length; i++) {
        const t = Number(ts[i]);
        const o = Number(q.open?.[i]);
        const h = Number(q.high?.[i]);
        const l = Number(q.low?.[i]);
        const c = Number(q.close?.[i]);
        const v = Number(q.volume?.[i]) || 0;
        if (
          Number.isFinite(t) &&
          t > 0 &&
          o > 0 &&
          h > 0 &&
          l > 0 &&
          c > 0 &&
          Number.isFinite(o) &&
          Number.isFinite(h) &&
          Number.isFinite(l) &&
          Number.isFinite(c)
        ) {
          out.set(t, { o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v });
        }
      }
      if (out.size > 0) break;
    } catch {
      // Try the alternate Yahoo host.
    }
  }
  return out;
}

/**
 * Spot metals (XAU/XAG) are listed as COMEX futures on Yahoo. Shift the
 * futures OHLC by the futures-minus-spot basis so candles match the live
 * FXCM spot quote (and Investing XAU/USD spot), then splice the live FXCM
 * spot minutes to remove Yahoo's ~10 min futures delay.
 */
async function adjustSpotMarketMap(
  code: MarketCode,
  map: Map<number, OhlcTuple>,
  includeLiveCandles: boolean
): Promise<Map<number, OhlcTuple>> {
  const symbol = FXCM_SPOT_MARKET[code];
  if (!symbol || map.size === 0) return map;
  const entries = [...map.entries()].sort((a, b) => a[0] - b[0]);
  const lastEntry = entries[entries.length - 1];
  const lastClose = lastEntry[1].c;
  let spotRef = getFxcmSpotMidAt(symbol, lastEntry[0] * 1000);
  if (!(spotRef && spotRef > 0)) {
    const rate = await getFxcmSpotRate(symbol);
    spotRef = rate?.mid ?? null;
  }
  if (!(spotRef && spotRef > 0) || !(lastClose > 0)) return map;
  const basis = lastClose - spotRef;
  if (!Number.isFinite(basis) || Math.abs(basis / lastClose) > 0.1) return map;
  const out = new Map<number, OhlcTuple>();
  for (const [t, c] of entries) {
    out.set(t, {
      o: c.o - basis,
      h: c.h - basis,
      l: c.l - basis,
      c: c.c - basis,
      v: c.v,
    });
  }
  if (includeLiveCandles) {
    const byMinute = new Map<number, number[]>();
    for (const t of out.keys()) {
      const m = Math.floor(t / 60);
      const list = byMinute.get(m);
      if (list) list.push(t);
      else byMinute.set(m, [t]);
    }
    for (const candle of getFxcmSpotMinuteCandles(symbol)) {
      const { o, h, l, c } = candle;
      if (!(o > 0 && h > 0 && l > 0 && c > 0)) continue;
      const minute = Math.floor(candle.t / 60);
      for (const old of byMinute.get(minute) ?? []) out.delete(old);
      out.set(candle.t, { o, h: Math.max(h, o, c), l: Math.min(l, o, c), c, v: 0 });
    }
  }
  return out;
}

async function fetchMarketIntradayUsd(
  code: MarketCode
): Promise<{ map: Map<number, OhlcTuple>; daily: boolean }> {
  const meta = marketMeta(code);
  if (!meta) return { map: new Map(), daily: false };
  if (meta.intraday === 'daily') {
    return { map: await fetchYahooChart(meta.yahooSymbol, '5d', '1d'), daily: true };
  }
  if (meta.intraday === 'futures') {
    // Futures trade nearly 24h. Yahoo 1d/1m starts at the 05:00 UTC exchange
    // session and misses the overnight move, so spot metals (XAU/XAG) use
    // 5d/1m to cover the full UTC day (00:00 -> now). Other futures keep the
    // lighter 1d/1m window and fall back to 5d/5m outside the session.
    const spotMetal = Boolean(FXCM_SPOT_MARKET[code]);
    let map = await fetchYahooChart(meta.yahooSymbol, spotMetal ? '5d' : '1d', '1m', true);
    if (map.size === 0) map = await fetchYahooChart(meta.yahooSymbol, '5d', '5m', true);
    map = await adjustSpotMarketMap(code, map, true);
    return { map, daily: false };
  }
  // Stocks / ETFs / bonds: include pre-market and after-hours prints so the
  // chart matches the live Yahoo spark tick (which already includes them).
  let map = await fetchYahooChart(meta.yahooSymbol, '1d', '1m', true);
  if (map.size === 0) map = await fetchYahooChart(meta.yahooSymbol, '1d', '5m', true);
  return { map, daily: false };
}

function sliceIntradayMarketMap(
  map: Map<number, OhlcTuple>,
  isLive: boolean,
  daily: boolean
): Map<number, OhlcTuple> {
  if (daily || map.size === 0) return map;
  const entries = [...map.entries()].sort((a, b) => a[0] - b[0]);
  const now = Math.floor(Date.now() / 1000);
  let filtered: [number, OhlcTuple][];
  if (isLive) {
    const since = now - 4 * 3600;
    filtered = entries.filter(([t]) => t >= since);
  } else {
    const dayStart = new Date();
    dayStart.setUTCHours(0, 0, 0, 0);
    const since = Math.floor(dayStart.getTime() / 1000);
    filtered = entries.filter(([t]) => t >= since);
  }
  if (filtered.length < 2) filtered = entries.slice(-60);
  return new Map(filtered);
}

/** Intraday (live/today) history for pairs involving a listed market asset. */
async function fetchMarketIntradayPoints(
  currency: AnyCurrency,
  quote: AnyCurrency,
  isLive: boolean
): Promise<HistoryPoint[]> {
  const now = Math.floor(Date.now() / 1000);
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);
  const cryptoSince = isLive ? now - 4 * 3600 : Math.floor(dayStart.getTime() / 1000);
  const needsFiat =
    (currency !== 'USD' && !isCryptoCode(currency) && !isMarketCode(currency)) ||
    (quote !== 'USD' && !isCryptoCode(quote) && !isMarketCode(quote));

  const baseIsCrypto = isCryptoCode(currency);
  const quoteIsCrypto = isCryptoCode(quote);
  const [latestFiat, baseMkt, quoteMkt, baseCrypto, quoteCrypto, baseCryptoLatest, quoteCryptoLatest] =
    await Promise.all([
      needsFiat ? fetchLatestFiatUsd() : Promise.resolve(null),
      isMarketCode(currency) ? fetchMarketIntradayUsd(currency) : Promise.resolve(null),
      isMarketCode(quote) ? fetchMarketIntradayUsd(quote) : Promise.resolve(null),
      baseIsCrypto ? fetchCryptoMinuteUsd(currency, cryptoSince) : Promise.resolve(null),
      quoteIsCrypto ? fetchCryptoMinuteUsd(quote, cryptoSince) : Promise.resolve(null),
      baseIsCrypto ? fetchCryptoLatestUsd(currency) : Promise.resolve(null),
      quoteIsCrypto ? fetchCryptoLatestUsd(quote) : Promise.resolve(null),
    ]);

  const baseMarketMap = baseMkt
    ? sliceIntradayMarketMap(baseMkt.map, isLive, baseMkt.daily)
    : null;
  const quoteMarketMap = quoteMkt
    ? sliceIntradayMarketMap(quoteMkt.map, isLive, quoteMkt.daily)
    : null;

  const legMap = (code: AnyCurrency): Map<number, OhlcTuple> | null => {
    if (isMarketCode(code)) return code === currency ? baseMarketMap : quoteMarketMap;
    if (isCryptoCode(code)) return code === currency ? baseCrypto : quoteCrypto;
    return null;
  };
  const constantUsd = (code: AnyCurrency): number | null => {
    if (code === 'USD') return 1;
    if (isMarketCode(code) || isCryptoCode(code)) return null;
    return latestFiat ? usdPriceOf(latestFiat, code) : null;
  };

  const times = new Set<number>();
  for (const code of [currency, quote]) {
    const map = legMap(code);
    if (map) for (const t of map.keys()) times.add(t);
  }

  const baseConst = constantUsd(currency);
  const quoteConst = constantUsd(quote);
  const baseLeg = legMap(currency);
  const quoteLeg = legMap(quote);

  const buildPoints = (fillCryptoWithLatest: boolean): HistoryPoint[] => {
    const points: HistoryPoint[] = [];
    const flat = (v: number | null | undefined): OhlcTuple | null =>
      v && v > 0 ? { o: v, h: v, l: v, c: v, v: 0 } : null;
    const legValue = (
      code: AnyCurrency,
      t: number,
      leg: Map<number, OhlcTuple> | null,
      constVal: number | null,
      cryptoLatest: number | null
    ): OhlcTuple | null => {
      if (leg) {
        const hit = leg.get(t);
        if (hit) return hit;
        if (fillCryptoWithLatest && isCryptoCode(code)) return flat(cryptoLatest);
        return null;
      }
      if (isCryptoCode(code)) return flat(cryptoLatest ?? constVal);
      return flat(constVal);
    };
    for (const t of [...times].sort((a, b) => a - b)) {
      const baseOhlc = legValue(currency, t, baseLeg, baseConst, baseCryptoLatest);
      const quoteOhlc = legValue(quote, t, quoteLeg, quoteConst, quoteCryptoLatest);
      const combo = combineOhlc(baseOhlc, quoteOhlc);
      if (combo) {
        points.push({
          date: new Date(t * 1000).toISOString(),
          rate: combo.c,
          o: combo.o,
          h: combo.h,
          l: combo.l,
          c: combo.c,
          v: combo.v,
        });
      }
    }
    return points;
  };

  let points = buildPoints(false);
  // Market/crypto cross where minute timestamps do not overlap (e.g. market
  // closed over the week-end while crypto trades 24/7): price the crypto leg
  // at its latest USD tick so the chart still shows the market series.
  if (points.length < 2 && ((baseLeg && quoteIsCrypto) || (quoteLeg && baseIsCrypto))) {
    const fallback = buildPoints(true);
    if (fallback.length > points.length) points = fallback;
  }
  return points;
}

async function fetchMarketDailyMap(
  code: MarketCode,
  yahooRange: string
): Promise<Map<string, OhlcTuple>> {
  const meta = marketMeta(code);
  const out = new Map<string, OhlcTuple>();
  if (!meta) return out;
  let map = await fetchYahooChart(meta.yahooSymbol, yahooRange, '1d');
  if (FXCM_SPOT_MARKET[code]) map = await adjustSpotMarketMap(code, map, false);
  for (const [t, candle] of map) {
    out.set(new Date(t * 1000).toISOString().slice(0, 10), candle);
  }
  return out;
}

/** Daily history (7d/1m/3m) for pairs involving a listed market asset. */
async function fetchMarketDailyPoints(
  currency: AnyCurrency,
  quote: AnyCurrency,
  range: '7d' | '1m' | '3m',
  dates: string[]
): Promise<HistoryPoint[]> {
  const sinceDate = dates[0] ?? new Date().toISOString().slice(0, 10);
  const yahooRange = range === '3m' ? '3mo' : '1mo';
  const [baseMarket, quoteMarket, baseCrypto, quoteCrypto] = await Promise.all([
    isMarketCode(currency) ? fetchMarketDailyMap(currency, yahooRange) : Promise.resolve(null),
    isMarketCode(quote) ? fetchMarketDailyMap(quote, yahooRange) : Promise.resolve(null),
    isCryptoCode(currency) ? fetchCryptoDailyUsd(currency, sinceDate) : Promise.resolve(null),
    isCryptoCode(quote) ? fetchCryptoDailyUsd(quote, sinceDate) : Promise.resolve(null),
  ]);

  const dateSet = new Set<string>();
  for (const map of [baseMarket, quoteMarket, baseCrypto, quoteCrypto]) {
    if (!map) continue;
    for (const d of map.keys()) if (d >= sinceDate) dateSet.add(d);
  }
  const marketDates = [...dateSet].sort();

  const isPlainFiat = (code: AnyCurrency) =>
    code !== 'USD' && !isCryptoCode(code) && !isMarketCode(code);
  const needsFiatDate = isPlainFiat(currency) || isPlainFiat(quote);
  const fiatByDate = new Map<string, FawazUsdResponse>();
  if (needsFiatDate) {
    const fiatDates = new Set<string>(marketDates);
    for (const d of dates) if (d >= sinceDate) fiatDates.add(d);
    const sortedFiatDates = [...fiatDates].sort();
    const results = await mapLimited(sortedFiatDates, 6, (d) => fetchUsdMapForDate(d));
    for (const r of results) if (r) fiatByDate.set(r.date, r.data);
    // The daily FX CDN occasionally misses a date: carry the previous day's
    // rates forward (and back-fill leading gaps) so the pair series never
    // drops a market session.
    const firstKnown = sortedFiatDates.find((d) => fiatByDate.has(d));
    let carry = firstKnown ? fiatByDate.get(firstKnown) : undefined;
    for (const d of sortedFiatDates) {
      const hit = fiatByDate.get(d);
      if (hit) {
        carry = hit;
      } else if (carry) {
        fiatByDate.set(d, carry);
      }
    }
  }

  const ohlcUsdFor = (code: AnyCurrency, date: string): OhlcTuple | null => {
    if (isMarketCode(code)) {
      const map = code === currency ? baseMarket : quoteMarket;
      return map?.get(date) ?? null;
    }
    if (isCryptoCode(code)) {
      const map = code === currency ? baseCrypto : quoteCrypto;
      return map?.get(date) ?? null;
    }
    if (code === 'USD') return { o: 1, h: 1, l: 1, c: 1, v: 0 };
    const data = fiatByDate.get(date);
    const val = data ? usdPriceOf(data, code) : null;
    return val && val > 0 ? { o: val, h: val, l: val, c: val, v: 0 } : null;
  };

  const points: HistoryPoint[] = [];
  for (const date of marketDates) {
    const combo = combineOhlc(ohlcUsdFor(currency, date), ohlcUsdFor(quote, date));
    if (combo) {
      points.push({
        date,
        rate: combo.c,
        o: combo.o,
        h: combo.h,
        l: combo.l,
        c: combo.c,
        v: combo.v,
      });
    }
  }
  return points;
}

/**
 * Build the history payload directly (server-side). Used by the history API
 * route and by the Master AI engine, which needs the real price series even
 * when a Worker cannot fetch its own public URL.
 */
export async function buildHistoryResponse(
  inputCurrency: string,
  inputQuote: string,
  inputRange: string,
): Promise<HistoryResponse> {
  const rawCurrency = (inputCurrency || 'USD').toUpperCase();
  const rawRange = inputRange || '1m';

  const rawQuote = (inputQuote || 'MGA').toUpperCase();
  const currency: AnyCurrency = isAnyCurrency(rawCurrency)
    ? rawCurrency
    : 'USD';
  const quote: AnyCurrency = isAnyCurrency(rawQuote) ? rawQuote : 'MGA';
  const range: '7d' | '1m' | '3m' =
    rawRange === '7d' || rawRange === '3m' ? rawRange : '1m';

  const dates = buildSampleDates(range);
  const involvesCrypto = isCryptoCode(currency) || isCryptoCode(quote);
  const involvesMarket = isMarketCode(currency) || isMarketCode(quote);
  const isToday = rawRange === 'today';
  const isLive = rawRange === 'live';

  if (involvesMarket && (isLive || isToday)) {
    const pts = await fetchMarketIntradayPoints(currency, quote, isLive);
    let high: number | null = null;
    let low: number | null = null;
    let changePct: number | null = null;
    if (pts.length > 0) {
      high = Math.max(...pts.map((pt) => pt.h ?? pt.rate));
      low = Math.min(...pts.map((pt) => pt.l ?? pt.rate));
      const first = pts[0].o ?? pts[0].rate;
      const last = pts[pts.length - 1].c ?? pts[pts.length - 1].rate;
      if (first > 0) changePct = ((last - first) / first) * 100;
    }
    const marketIntradayResponse: HistoryResponse = {
      currency,
      range: isLive ? 'live' : 'today',
      points: pts,
      high,
      low,
      changePct,
    };
    return marketIntradayResponse;
  }

  if (isLive && involvesCrypto) {
    const livePts = await fetchCryptoLivePoints(currency, quote);
    let high: number | null = null;
    let low: number | null = null;
    let changePct: number | null = null;
    if (livePts.length > 0) {
      high = Math.max(...livePts.map((pt) => pt.h ?? pt.rate));
      low = Math.min(...livePts.map((pt) => pt.l ?? pt.rate));
      const first = livePts[0].o ?? livePts[0].rate;
      const last = livePts[livePts.length - 1].c ?? livePts[livePts.length - 1].rate;
      if (first > 0) changePct = ((last - first) / first) * 100;
    }
    const liveResponse: HistoryResponse = {
      currency,
      range: 'live',
      points: livePts,
      high,
      low,
      changePct,
    };
    return liveResponse;
  }

  if (isToday && involvesCrypto) {
    const intraday = await fetchCryptoIntradayPoints(currency, quote);
    let high: number | null = null;
    let low: number | null = null;
    let changePct: number | null = null;
    if (intraday.length > 0) {
      high = Math.max(...intraday.map((pt) => pt.h ?? pt.rate));
      low = Math.min(...intraday.map((pt) => pt.l ?? pt.rate));
      const first = intraday[0].o ?? intraday[0].rate;
      const last = intraday[intraday.length - 1].c ?? intraday[intraday.length - 1].rate;
      if (first > 0) changePct = ((last - first) / first) * 100;
    }
    const intradayResponse: HistoryResponse = {
      currency,
      range: 'today',
      points: intraday,
      high,
      low,
      changePct,
    };
    return intradayResponse;
  }
  if (!involvesCrypto && !involvesMarket && (isLive || isToday)) {
    const pts = await fetchFiatIntradayPoints(currency, quote, isLive);
    let high: number | null = null;
    let low: number | null = null;
    let changePct: number | null = null;
    if (pts.length > 0) {
      high = Math.max(...pts.map((pt) => pt.h ?? pt.rate));
      low = Math.min(...pts.map((pt) => pt.l ?? pt.rate));
      const first = pts[0].o ?? pts[0].rate;
      const last = pts[pts.length - 1].c ?? pts[pts.length - 1].rate;
      if (first > 0) changePct = ((last - first) / first) * 100;
    }
    const fiatIntradayResponse: HistoryResponse = {
      currency,
      range: isLive ? 'live' : 'today',
      points: pts,
      high,
      low,
      changePct,
    };
    return fiatIntradayResponse;
  }

  let points: HistoryPoint[] = [];

  if (involvesMarket) {
    points = await fetchMarketDailyPoints(currency, quote, range, dates);
  } else if (involvesCrypto) {
    // Crypto leg from Kraken daily OHLCV candles, fiat leg from daily USD snapshots,
    // combined as (USD price of base) / (USD price of quote) per date.
    const needsDailyFiat =
      (currency !== 'USD' && !isCryptoCode(currency)) ||
      (quote !== 'USD' && !isCryptoCode(quote));
    const sinceDate = dates[0] ?? new Date().toISOString().slice(0, 10);
    const todayDate = new Date().toISOString().slice(0, 10);
    const fiatDates = needsDailyFiat
      ? Array.from(new Set([...dates, todayDate])).sort()
      : [];
    const [baseCryptoMap, quoteCryptoMap, fiatResults] = await Promise.all([
      isCryptoCode(currency) ? fetchCryptoDailyUsd(currency, sinceDate) : Promise.resolve(null),
      isCryptoCode(quote) ? fetchCryptoDailyUsd(quote, sinceDate) : Promise.resolve(null),
      needsDailyFiat
        ? mapLimited(fiatDates, 6, (date) => fetchUsdMapForDate(date))
        : Promise.resolve([]),
    ]);
    const fiatByDate = new Map<string, FawazUsdResponse>();
    for (const r of fiatResults) {
      if (r) fiatByDate.set(r.date, r.data);
    }
    if (needsDailyFiat) {
      // Carry the previous day forward when today's (or any) daily snapshot
      // is not published yet, so the latest crypto/fiat candle is not dropped.
      const firstKnown = fiatDates.find((d) => fiatByDate.has(d));
      let carry = firstKnown ? fiatByDate.get(firstKnown) : undefined;
      for (const d of fiatDates) {
        const hit = fiatByDate.get(d);
        if (hit) {
          carry = hit;
        } else if (carry) {
          fiatByDate.set(d, carry);
        }
      }
    }
    const ohlcUsdFor = (code: AnyCurrency, date: string): OhlcTuple | null => {
      if (isCryptoCode(code)) {
        const map = code === currency ? baseCryptoMap : quoteCryptoMap;
        return map?.get(date) ?? null;
      }
      if (code === 'USD') return { o: 1, h: 1, l: 1, c: 1, v: 0 };
      const data = fiatByDate.get(date);
      const val = data ? usdPriceOf(data, code) : null;
      return val && val > 0 ? { o: val, h: val, l: val, c: val, v: 0 } : null;
    };
    const dateSet = needsDailyFiat
      ? new Set([...dates, todayDate])
      : new Set([
          ...(baseCryptoMap ? baseCryptoMap.keys() : []),
          ...(quoteCryptoMap ? quoteCryptoMap.keys() : []),
        ]);
    const allDates = [...dateSet].sort();
    for (const date of allDates) {
      const combo = combineOhlc(
        ohlcUsdFor(currency, date),
        ohlcUsdFor(quote, date)
      );
      if (combo) {
        points.push({
          date,
          rate: combo.c,
          o: combo.o,
          h: combo.h,
          l: combo.l,
          c: combo.c,
          v: combo.v,
        });
      }
    }
  } else {
    const [historicalResults, latestRes] = await Promise.all([
      mapLimited(dates, 6, (d) => fetchSnapshotForDate(d, currency, quote)),
      fetch('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json', {
        signal: AbortSignal.timeout(5000),
        headers: { accept: 'application/json' },
      })
        .then((r) => (r.ok ? (r.json() as Promise<FawazUsdResponse>) : null))
        .catch(() => null),
    ]);

    points = historicalResults.filter((pt): pt is HistoryPoint => pt !== null);

    if (latestRes?.usd?.mga) {
      const todayDate = latestRes.date || new Date().toISOString().slice(0, 10);
      const baseRate = rateMgaOf(latestRes, currency);
      const quoteRate = rateMgaOf(latestRes, quote);
      const rate = baseRate && quoteRate ? baseRate / quoteRate : null;

      if (rate && rate > 0 && points[points.length - 1]?.date !== todayDate) {
        points.push({ date: todayDate, rate });
      }
    }
  }

  let high: number | null = null;
  let low: number | null = null;
  let changePct: number | null = null;

  if (points.length > 0) {
    high = Math.max(...points.map((p) => p.rate));
    low = Math.min(...points.map((p) => p.rate));
    const first = points[0].rate;
    const last = points[points.length - 1].rate;
    if (first > 0) {
      changePct = ((last - first) / first) * 100;
    }
  }

  return {
    currency,
    range,
    points,
    high,
    low,
    changePct,
  };
}
