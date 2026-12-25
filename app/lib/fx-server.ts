import {
  CORRIDORS,
  CRYPTO_ASSETS,
  MARKET_ASSETS,
  isCryptoCode,
  isMarketCode,
  type AssetCode,
  type CryptoCode,
  type FxSnapshotResponse,
  type MarketCode,
  type PairQuote,
} from './fx';
import type { AnyCurrency } from './pairs';

interface FxApiResponse {
  rate?: number;
  timestamp?: number | string;
  rates?: Record<string, number>;
}

interface TradingViewScanResponse {
  data?: Array<{ s: string; d: Array<number | string | null> }>;
}

interface OpenErApiResponse {
  result?: string;
  time_last_update_unix?: number;
  rates?: Record<string, number>;
}

interface FawazUsdResponse {
  date?: string;
  usd?: Record<string, number>;
}

interface KrakenTickerEntry {
  a?: string[];
  b?: string[];
  c?: string[];
  o?: string;
}

interface KrakenTickerResponse {
  result?: Record<string, KrakenTickerEntry>;
  error?: string[];
}

interface CoinbaseTickerResponse {
  bid?: string;
  ask?: string;
  price?: string;
}

interface CryptoUsdQuote {
  bid: number;
  ask: number;
  price: number;
  change24hPct: number | null;
}

function parseKrakenTickers(
  result: Record<string, KrakenTickerEntry>
): Map<CryptoCode, CryptoUsdQuote> {
  const map = new Map<CryptoCode, CryptoUsdQuote>();
  for (const asset of CRYPTO_ASSETS) {
    const key = asset.krakenKeys.find((k) => result[k]);
    const entry = key ? result[key] : undefined;
    if (!entry) continue;
    const price = Number(entry.c?.[0]);
    const bid = Number(entry.b?.[0]);
    const ask = Number(entry.a?.[0]);
    const open = Number(entry.o);
    if (!(price > 0)) continue;
    map.set(asset.code, {
      bid: bid > 0 && bid <= ask ? bid : price * 0.9995,
      ask: ask > 0 && ask >= bid ? ask : price * 1.0005,
      price,
      change24hPct: open > 0 ? ((price - open) / open) * 100 : null,
    });
  }
  return map;
}

async function fetchCoinbaseUsdQuote(code: CryptoCode): Promise<CryptoUsdQuote | null> {
  try {
    const res = await fetch(`https://api.exchange.coinbase.com/products/${code}-USD/ticker`, {
      signal: AbortSignal.timeout(5000),
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as CoinbaseTickerResponse;
    const price = Number(data.price);
    const bid = Number(data.bid);
    const ask = Number(data.ask);
    if (!(price > 0)) return null;
    return {
      bid: bid > 0 && bid <= ask ? bid : price * 0.9995,
      ask: ask > 0 && ask >= bid ? ask : price * 1.0005,
      price,
      change24hPct: null,
    };
  } catch {
    return null;
  }
}

// Short-lived in-isolate caches for the fast ticker endpoint. Stale values are
// served while a refresh is throttled or when upstream fails. Requests never
// share an in-flight promise (Cloudflare Workers forbids awaiting a promise
// created by a previous request).
interface CryptoQuoteState {
  quotes: Map<CryptoCode, CryptoUsdQuote>;
  fetchedAt: number;
  attemptedAt: number;
}
const cryptoQuoteState: CryptoQuoteState = {
  quotes: new Map(),
  fetchedAt: 0,
  attemptedAt: 0,
};

// Short-lived in-isolate caches for the fast (1s) ticker endpoint.
// Requests never share an in-flight promise (Cloudflare Workers forbids
// awaiting a promise created by a previous request); stale values are served
// while a refresh is throttled or when upstream fails.
async function refreshCryptoUsd(): Promise<Map<CryptoCode, CryptoUsdQuote>> {
  const fresh = new Map<CryptoCode, CryptoUsdQuote>();
  try {
    const res = await fetch(
      `https://api.kraken.com/0/public/Ticker?pair=${CRYPTO_ASSETS.map((c) => c.krakenPair).join(',')}`,
      { signal: AbortSignal.timeout(4000), headers: { accept: 'application/json' } }
    );
    if (res.ok) {
      const data = (await res.json()) as KrakenTickerResponse;
      for (const [code, q] of parseKrakenTickers(data.result ?? {})) fresh.set(code, q);
    }
  } catch {
    // Coinbase fallback below.
  }
  const missing = CRYPTO_ASSETS.filter((a) => !fresh.has(a.code));
  if (missing.length > 0) {
    const settled = await Promise.allSettled(
      missing.map((a) => fetchCoinbaseUsdQuote(a.code))
    );
    settled.forEach((res, i) => {
      if (res.status === 'fulfilled' && res.value) {
        fresh.set(missing[i].code, res.value);
      }
    });
  }
  if (fresh.size > 0) {
    // Merge into the previous cache so a partial Kraken response never
    // wipes quotes for assets that could not be refreshed this round.
    const merged = new Map(cryptoQuoteState.quotes);
    for (const [code, quote] of fresh) merged.set(code, quote);
    cryptoQuoteState.quotes = merged;
    cryptoQuoteState.fetchedAt = Date.now();
  }
  return cryptoQuoteState.quotes;
}

async function getCryptoUsdQuotesCached(): Promise<Map<CryptoCode, CryptoUsdQuote>> {
  const now = Date.now();
  if (now - cryptoQuoteState.fetchedAt < 1000) return cryptoQuoteState.quotes;
  if (cryptoQuoteState.quotes.size > 0 && now - cryptoQuoteState.attemptedAt < 2000) {
    return cryptoQuoteState.quotes;
  }
  cryptoQuoteState.attemptedAt = now;
  return refreshCryptoUsd();
}

interface YahooSparkEntry {
  fulldayPrice?: number;
  previousClose?: number | null;
  chartPreviousClose?: number | null;
  fulldayChangePercent?: number | null;
  close?: Array<number | null>;
  timestamp?: number[];
}

interface MarketUsdQuote {
  bid: number;
  ask: number;
  price: number;
  change24hPct: number | null;
  /** Previous session close, used to recompute % after a live overlay. */
  previousClose?: number;
  /** Unix ms of the last Yahoo bar (futures are delayed ~10 min). */
  refTimestamp?: number;
}

interface FxcmRate {
  bid: number;
  ask: number;
  mid: number;
}

/**
 * Yahoo/TradingView CME futures and commodities are delayed ~10 minutes.
 * FXCM streams correlated spot/CFD prices every second, so we rebuild the
 * futures quote from the FXCM live move while preserving the Yahoo basis
 * (futures minus spot) measured at the Yahoo reference bar time.
 */
interface FxcmMarketProxy {
  symbol: string;
  /** True when the futures quote is the inverse of the FXCM symbol (6J/USDJPY). */
  invert?: boolean;
  /** Spot instrument: quote FXCM directly instead of proxying a futures contract. */
  spot?: boolean;
}

const FXCM_MARKET_PROXY: Partial<Record<MarketCode, FxcmMarketProxy>> = {
  // Gold/silver are spot pairs like Investing XAU/USD: do not add the COMEX
  // futures basis (~$20 on gold) or the ~10 min Yahoo futures delay.
  XAU: { symbol: 'XAUUSD', spot: true },
  XAG: { symbol: 'XAGUSD', spot: true },
  WTI: { symbol: 'USOil' },
  BRENT: { symbol: 'UKOil' },
  NATGAS: { symbol: 'NGAS' },
  COPPER: { symbol: 'Copper' },
  CORN: { symbol: 'CORNF' },
  WHEAT: { symbol: 'WHEATF' },
  SOY: { symbol: 'SOYF' },
  ES: { symbol: 'SPX500' },
  NQ: { symbol: 'NAS100' },
  YM: { symbol: 'US30' },
  RTY: { symbol: 'US2000' },
  '6E': { symbol: 'EURUSD' },
  '6B': { symbol: 'GBPUSD' },
  '6A': { symbol: 'AUDUSD' },
  '6J': { symbol: 'USDJPY', invert: true },
};

const FXCM_PROXY_SYMBOLS = [
  ...new Set(
    Object.values(FXCM_MARKET_PROXY).flatMap((p) => (p ? [p.symbol] : [])),
  ),
];

const fxcmRatesState: { rates: Map<string, FxcmRate>; fetchedAt: number } = {
  rates: new Map(),
  fetchedAt: 0,
};
const fxcmHistory: { t: number; mids: Map<string, number> }[] = [];
let fxcmHistoryLastAt = 0;
const fxcmProxyAnchors = new Map<MarketCode, { yahooPrice: number; proxyMid: number }>();

function recordFxcmRates(rates: Map<string, FxcmRate>, now = Date.now()) {
  fxcmRatesState.rates = rates;
  fxcmRatesState.fetchedAt = now;
  if (now - fxcmHistoryLastAt < 900) return;
  fxcmHistoryLastAt = now;
  const mids = new Map<string, number>();
  for (const sym of FXCM_PROXY_SYMBOLS) {
    const r = rates.get(sym);
    if (r && r.mid > 0) mids.set(sym, r.mid);
  }
  if (mids.size === 0) return;
  fxcmHistory.push({ t: now, mids });
  const cutoff = now - 2 * 3600_000;
  while (fxcmHistory.length > 0 && fxcmHistory[0].t < cutoff) fxcmHistory.shift();
}

/** Spot-metal instruments quoted directly from FXCM (XAU/USD, XAG/USD). */
export const FXCM_SPOT_MARKET: Partial<Record<MarketCode, string>> = {
  XAU: 'XAUUSD',
  XAG: 'XAGUSD',
};

/** FXCM mid for a symbol at (or within 2 min of) a past timestamp. */
export function getFxcmSpotMidAt(symbol: string, tsMs: number): number | null {
  if (fxcmHistory.length === 0) return null;
  let best = fxcmHistory[0];
  let bestDiff = Math.abs(best.t - tsMs);
  for (let i = 1; i < fxcmHistory.length; i++) {
    const diff = Math.abs(fxcmHistory[i].t - tsMs);
    if (diff < bestDiff) {
      best = fxcmHistory[i];
      bestDiff = diff;
    }
  }
  if (bestDiff > 120_000) return null;
  const mid = best.mids.get(symbol);
  return mid && mid > 0 ? mid : null;
}

/** Current FXCM quote for a symbol, fetching once if the isolate is cold. */
export async function getFxcmSpotRate(symbol: string): Promise<FxcmRate | null> {
  const cached = fxcmRatesState.rates.get(symbol);
  if (cached && Date.now() - fxcmRatesState.fetchedAt < 15_000) return cached;
  try {
    const res = await fetch(`https://rates.fxcm.com/RatesXML?t=${Date.now()}`, {
      signal: AbortSignal.timeout(3500),
      headers: {
        accept: 'text/xml, application/xml, */*',
        'user-agent': 'Mozilla/5.0',
        'cache-control': 'no-cache',
      },
    });
    if (!res.ok) return cached ?? null;
    const rates = parseFxcmRates(await res.text());
    if (rates.size > 0) recordFxcmRates(rates);
    return rates.get(symbol) ?? cached ?? null;
  } catch {
    return cached ?? null;
  }
}

export interface FxcmSpotCandle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

/** Minute OHLC candles built from the in-memory FXCM spot ring buffer. */
export function getFxcmSpotMinuteCandles(
  symbol: string,
  sinceMs = 0,
): FxcmSpotCandle[] {
  const buckets = new Map<number, { o: number; h: number; l: number; c: number }>();
  for (const rec of fxcmHistory) {
    if (rec.t < sinceMs) continue;
    const mid = rec.mids.get(symbol);
    if (typeof mid !== 'number' || !(mid > 0)) continue;
    const t = Math.floor(rec.t / 60_000) * 60;
    const b = buckets.get(t);
    if (!b) {
      buckets.set(t, { o: mid, h: mid, l: mid, c: mid });
    } else {
      if (mid > b.h) b.h = mid;
      if (mid < b.l) b.l = mid;
      b.c = mid;
    }
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, b]) => ({ t, ...b }));
}

function applyMarketLiveProxy(code: MarketCode, quote: MarketUsdQuote): MarketUsdQuote {
  const proxy = FXCM_MARKET_PROXY[code];
  if (!proxy) return quote;
  const rate = fxcmRatesState.rates.get(proxy.symbol);
  if (!rate || !(rate.mid > 0)) return quote;
  if (proxy.spot) {
    // Spot metals: show the FXCM spot quote (tight bid/ask) and keep the
    // 24h change ratio from the futures reference, which tracks spot closely.
    let change24hPct = quote.change24hPct;
    if (quote.previousClose && quote.previousClose > 0 && quote.price > 0) {
      const pct = ((quote.price - quote.previousClose) / quote.previousClose) * 100;
      if (Number.isFinite(pct) && Math.abs(pct) < 50) change24hPct = pct;
    }
    return {
      ...quote,
      price: rate.mid,
      bid: rate.bid > 0 ? rate.bid : rate.mid,
      ask: rate.ask > 0 ? rate.ask : rate.mid,
      change24hPct,
    };
  }
  const currentProxy = proxy.invert ? 1 / rate.mid : rate.mid;
  if (!(currentProxy > 0) || !(quote.price > 0)) return quote;

  // Exact ratio at the Yahoo reference bar (10 min ago) once the FXCM ring
  // buffer covers it; before that, anchor once and apply the live move.
  const refTs = quote.refTimestamp && quote.refTimestamp > 0 ? quote.refTimestamp : 0;
  let refProxy = 0;
  if (refTs > 0 && fxcmHistory.length > 0) {
    let best = fxcmHistory[0];
    let bestDiff = Math.abs(best.t - refTs);
    for (let i = 1; i < fxcmHistory.length; i++) {
      const diff = Math.abs(fxcmHistory[i].t - refTs);
      if (diff < bestDiff) {
        best = fxcmHistory[i];
        bestDiff = diff;
      }
    }
    if (bestDiff <= 90_000) {
      const raw = best.mids.get(proxy.symbol);
      if (raw && raw > 0) refProxy = proxy.invert ? 1 / raw : raw;
    }
  }
  let basePrice = quote.price;
  if (!(refProxy > 0)) {
    let anchor = fxcmProxyAnchors.get(code);
    if (!anchor) {
      anchor = { yahooPrice: quote.price, proxyMid: currentProxy };
      fxcmProxyAnchors.set(code, anchor);
    }
    refProxy = anchor.proxyMid;
    basePrice = anchor.yahooPrice;
  }
  if (!(refProxy > 0) || !(basePrice > 0)) return quote;
  const price = currentProxy * (basePrice / refProxy);
  if (!(price > 0) || !Number.isFinite(price)) return quote;
  // Reject a wild proxy jump instead of showing an aberrant price.
  if (Math.abs(price / quote.price - 1) > 0.25) return quote;
  let change24hPct = quote.change24hPct;
  if (quote.previousClose && quote.previousClose > 0) {
    const pct = ((price - quote.previousClose) / quote.previousClose) * 100;
    if (Number.isFinite(pct) && Math.abs(pct) < 50) change24hPct = pct;
  }
  return {
    ...quote,
    price,
    bid: price * 0.99975,
    ask: price * 1.00025,
    change24hPct,
  };
}

async function fetchYahooSparkChunk(
  symbols: string[],
  interval: '1m' | '5m' = '5m',
): Promise<Map<string, MarketUsdQuote>> {
  const out = new Map<string, MarketUsdQuote>();
  try {
    const url =
      'https://query1.finance.yahoo.com/v8/finance/spark?symbols=' +
      symbols.map(encodeURIComponent).join(',') +
      `&range=1d&interval=${interval}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(6000),
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' },
    });
    if (!res.ok) return out;
    const data = (await res.json()) as Record<string, YahooSparkEntry | undefined>;
    for (const symbol of symbols) {
      const entry = data[symbol];
      if (!entry) continue;
      let price = Number(entry.fulldayPrice);
      if (!(price > 0) && Array.isArray(entry.close)) {
        for (let i = entry.close.length - 1; i >= 0; i--) {
          const c = Number(entry.close[i]);
          if (c > 0) {
            price = c;
            break;
          }
        }
      }
      if (!(price > 0)) continue;
      const prev = Number(entry.previousClose ?? entry.chartPreviousClose);
      let change24hPct: number | null = null;
      const rawChange = Number(entry.fulldayChangePercent);
      if (Number.isFinite(rawChange)) {
        change24hPct = rawChange;
      } else if (prev > 0) {
        change24hPct = ((price - prev) / prev) * 100;
      }
      const stamps = entry.timestamp;
      const lastStamp =
        Array.isArray(stamps) && stamps.length > 0
          ? Number(stamps[stamps.length - 1])
          : 0;
      // Spark has no bid/ask: indicative ~5 bps spread around the last price.
      out.set(symbol, {
        price,
        bid: price * 0.99975,
        ask: price * 1.00025,
        change24hPct,
        previousClose: prev > 0 ? prev : undefined,
        refTimestamp: lastStamp > 0 ? lastStamp * 1000 : undefined,
      });
    }
  } catch {
    // Caller falls back to stale cache or zero quotes.
  }
  return out;
}

interface MarketQuoteState {
  quotes: Map<MarketCode, MarketUsdQuote>;
  fetchedAt: number;
  attemptedAt: number;
}
const marketQuoteState: MarketQuoteState = {
  quotes: new Map(),
  fetchedAt: 0,
  attemptedAt: 0,
};

async function refreshMarketUsd(): Promise<Map<MarketCode, MarketUsdQuote>> {
  const fresh = new Map<MarketCode, MarketUsdQuote>();
  const assets = MARKET_ASSETS as readonly (typeof MARKET_ASSETS)[number][];
  const chunks: typeof assets[] = [];
  for (let i = 0; i < assets.length; i += 20) chunks.push(assets.slice(i, i + 20));
  const settled = await Promise.allSettled(
    chunks.map((chunk) => fetchYahooSparkChunk(chunk.map((a) => a.yahooSymbol), '1m'))
  );
  settled.forEach((res, idx) => {
    if (res.status !== 'fulfilled') return;
    for (const asset of chunks[idx]) {
      const q = res.value.get(asset.yahooSymbol);
      if (q) fresh.set(asset.code, q);
    }
  });
  if (fresh.size > 0) {
    // Keep the previous quote for assets whose Yahoo chunk timed out, so a
    // partial batch never turns a listed asset into a zero quote.
    const merged = new Map(marketQuoteState.quotes);
    for (const [code, quote] of fresh) merged.set(code, quote);
    marketQuoteState.quotes = merged;
    marketQuoteState.fetchedAt = Date.now();
  }
  return marketQuoteState.quotes;
}

async function getMarketUsdQuotesCached(): Promise<Map<MarketCode, MarketUsdQuote>> {
  const now = Date.now();
  if (marketQuoteState.quotes.size > 0 && now - marketQuoteState.fetchedAt < 8000) {
    return marketQuoteState.quotes;
  }
  if (marketQuoteState.quotes.size > 0 && now - marketQuoteState.attemptedAt < 5000) {
    return marketQuoteState.quotes;
  }
  marketQuoteState.attemptedAt = now;
  return refreshMarketUsd();
}

/** Fast focused quote for a single listed asset (short cache, 1 Yahoo call). */
interface FastMarketState {
  quote: MarketUsdQuote | null;
  fetchedAt: number;
}
const fastMarketState = new Map<MarketCode, FastMarketState>();

async function getMarketUsdQuoteFast(code: MarketCode): Promise<MarketUsdQuote | null> {
  const now = Date.now();
  const cached = fastMarketState.get(code);
  if (cached && now - cached.fetchedAt < 1000) return cached.quote;
  const asset = (MARKET_ASSETS as readonly (typeof MARKET_ASSETS)[number][]).find(
    (a) => a.code === code,
  );
  if (!asset) return null;
  const map = await fetchYahooSparkChunk([asset.yahooSymbol], '1m');
  const quote = map.get(asset.yahooSymbol) ?? null;
  if (quote) fastMarketState.set(code, { quote, fetchedAt: Date.now() });
  return quote ?? cached?.quote ?? null;
}

/** Live fiat overlay: USD/MGA (fxapi) + crosses from TradingView streaming scan. */
interface LiveFiatOverlay {
  usdMga: number | null;
  /** Units of each currency per 1 USD (e.g. EUR ≈ 0.937, JPY ≈ 157). */
  unitsPerUsd: Record<string, number>;
  /** 24h change % of 1 unit of each currency, measured in USD. */
  changePctPerUnit: Record<string, number>;
  timestamp: number;
}
const FX_TV_SYMBOLS: Record<string, { symbol: string; usdPerUnit: boolean }> = {
  EUR: { symbol: 'FX:EURUSD', usdPerUnit: true },
  GBP: { symbol: 'FX:GBPUSD', usdPerUnit: true },
  AUD: { symbol: 'FX:AUDUSD', usdPerUnit: true },
  JPY: { symbol: 'FX:USDJPY', usdPerUnit: false },
  CNY: { symbol: 'FX_IDC:USDCNY', usdPerUnit: false },
  ZAR: { symbol: 'FX:USDZAR', usdPerUnit: false },
  MUR: { symbol: 'FX_IDC:USDMUR', usdPerUnit: false },
  CHF: { symbol: 'FX:USDCHF', usdPerUnit: false },
  CAD: { symbol: 'FX:USDCAD', usdPerUnit: false },
};
/**
 * FXCM public streaming rates: bid/ask updated every ~1s for the major
 * currencies. This is the primary live FX feed (TradingView's scanner is
 * cached and lags several seconds behind the chart).
 */
const FX_FXCM_SYMBOLS: Record<string, { symbol: string; usdPerUnit: boolean }> = {
  EUR: { symbol: 'EURUSD', usdPerUnit: true },
  GBP: { symbol: 'GBPUSD', usdPerUnit: true },
  AUD: { symbol: 'AUDUSD', usdPerUnit: true },
  JPY: { symbol: 'USDJPY', usdPerUnit: false },
  ZAR: { symbol: 'USDZAR', usdPerUnit: false },
  CHF: { symbol: 'USDCHF', usdPerUnit: false },
  CAD: { symbol: 'USDCAD', usdPerUnit: false },
};

function parseFxcmRates(xml: string): Map<string, FxcmRate> {
  const out = new Map<string, FxcmRate>();
  const re = /<Rate\s+Symbol="([^"]+)">([\s\S]*?)<\/Rate>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const symbol = match[1];
    const block = match[2];
    const bid = Number(/<Bid>([^<]+)<\/Bid>/.exec(block)?.[1]);
    const ask = Number(/<Ask>([^<]+)<\/Ask>/.exec(block)?.[1]);
    if (!(bid > 0) && !(ask > 0)) continue;
    const mid = bid > 0 && ask > 0 ? (bid + ask) / 2 : bid > 0 ? bid : ask;
    if (!(mid > 0)) continue;
    out.set(symbol, {
      bid: bid > 0 ? bid : mid,
      ask: ask > 0 ? ask : mid,
      mid,
    });
  }
  return out;
}

const FX_YAHOO_SYMBOLS: Record<string, { symbol: string; usdPerUnit: boolean }> = {
  EUR: { symbol: 'EURUSD=X', usdPerUnit: true },
  GBP: { symbol: 'GBPUSD=X', usdPerUnit: true },
  AUD: { symbol: 'AUDUSD=X', usdPerUnit: true },
  JPY: { symbol: 'USDJPY=X', usdPerUnit: false },
  CNY: { symbol: 'USDCNY=X', usdPerUnit: false },
  ZAR: { symbol: 'USDZAR=X', usdPerUnit: false },
  MUR: { symbol: 'USDMUR=X', usdPerUnit: false },
  CHF: { symbol: 'USDCHF=X', usdPerUnit: false },
  CAD: { symbol: 'USDCAD=X', usdPerUnit: false },
};
const liveFiatState: {
  value: LiveFiatOverlay;
  fetchedAt: number;
  mgaFetchedAt: number;
  changeFetchedAt: number;
} = {
  value: {
    usdMga: null,
    unitsPerUsd: {},
    changePctPerUnit: {},
    timestamp: 0,
  },
  fetchedAt: 0,
  mgaFetchedAt: 0,
  changeFetchedAt: 0,
};

/** 24h change % of the Yahoo spark symbol price, validated to a sane range. */
function sparkChangePct(entry: YahooSparkEntry, price: number): number | null {
  const raw = Number(entry.fulldayChangePercent);
  if (Number.isFinite(raw) && Math.abs(raw) < 50) return raw;
  const prev = Number(entry.previousClose ?? entry.chartPreviousClose);
  if (prev > 0) {
    const pct = ((price - prev) / prev) * 100;
    if (Number.isFinite(pct) && Math.abs(pct) < 50) return pct;
  }
  return null;
}

function applyUnitChange(
  next: LiveFiatOverlay,
  code: string,
  usdPerUnit: boolean,
  symbolPct: number | null,
) {
  if (symbolPct === null) return;
  // For USD/XXX symbols, a rise of the quote is a fall of the foreign
  // currency's USD value (and vice-versa).
  next.changePctPerUnit[code] = usdPerUnit
    ? symbolPct
    : (1 / (1 + symbolPct / 100) - 1) * 100;
}

async function refreshLiveFiat(): Promise<LiveFiatOverlay> {
  const prev = liveFiatState.value;
  const next: LiveFiatOverlay = {
    usdMga: prev.usdMga,
    unitsPerUsd: { ...prev.unitsPerUsd },
    changePctPerUnit: { ...prev.changePctPerUnit },
    timestamp: prev.timestamp,
  };
  const tickers = Object.values(FX_TV_SYMBOLS).map((s) => s.symbol);
  // USD/MGA moves slowly: refresh it every 30s, while TradingView crosses
  // refresh on every short tick so EUR/USD etc. track the widget live.
  const needMga =
    !(prev.usdMga && prev.usdMga > 0) ||
    Date.now() - liveFiatState.mgaFetchedAt > 30_000;
  // 24h change % and CNY/MUR quotes move slowly: refresh every 15s so the
  // fast ticker never waits on the TradingView scanner.
  const needChange =
    Date.now() - liveFiatState.changeFetchedAt > 15_000 ||
    Object.keys(prev.changePctPerUnit).length === 0 ||
    !(prev.unitsPerUsd.CNY > 0) ||
    !(prev.unitsPerUsd.MUR > 0);
  const [mgaRes, tvRes, fxcmRes] = await Promise.allSettled([
    needMga
      ? fetch('https://fxapi.app/api/usd/mga.json', {
          signal: AbortSignal.timeout(4000),
          headers: { accept: 'application/json' },
        })
      : Promise.resolve(null),
    needChange
      ? fetch('https://scanner.tradingview.com/forex/scan', {
          method: 'POST',
          signal: AbortSignal.timeout(2500),
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'user-agent': 'Mozilla/5.0',
          },
          body: JSON.stringify({
            symbols: { tickers },
            columns: ['close', 'change'],
          }),
        })
      : Promise.resolve(null),
    fetch(`https://rates.fxcm.com/RatesXML?t=${Date.now()}`, {
      signal: AbortSignal.timeout(3500),
      headers: {
        accept: 'text/xml, application/xml, */*',
        'user-agent': 'Mozilla/5.0',
        'cache-control': 'no-cache',
      },
    }),
  ]);
  let changed = false;
  if (mgaRes.status === 'fulfilled' && mgaRes.value && mgaRes.value.ok) {
    try {
      const data = (await mgaRes.value.json()) as FxApiResponse;
      if (typeof data.rate === 'number' && data.rate > 0) {
        next.usdMga = data.rate;
        liveFiatState.mgaFetchedAt = Date.now();
        changed = true;
      }
    } catch {
      // Keep the previous value.
    }
  }
  const covered = new Set<string>();
  // 1) Primary: FXCM streaming bid/ask (fresh every ~1s).
  let fxcmOk = false;
  if (fxcmRes.status === 'fulfilled' && fxcmRes.value.ok) {
    try {
      const fxcm = parseFxcmRates(await fxcmRes.value.text());
      if (fxcm.size > 0) recordFxcmRates(fxcm);
      for (const [code, cfg] of Object.entries(FX_FXCM_SYMBOLS)) {
        const entry = fxcm.get(cfg.symbol);
        if (!entry) continue;
        next.unitsPerUsd[code] = cfg.usdPerUnit ? 1 / entry.mid : entry.mid;
        covered.add(code);
        changed = true;
        fxcmOk = true;
      }
    } catch {
      // Fall back to TradingView / Yahoo below.
    }
  }
  // 2) TradingView scanner: 24h change % (and prices for currencies FXCM
  //    does not stream, e.g. CNY / MUR, or when FXCM is unavailable).
  if (tvRes.status === 'fulfilled' && tvRes.value && tvRes.value.ok) {
    try {
      const data = (await tvRes.value.json()) as TradingViewScanResponse;
      const bySymbol = new Map<string, { close: number; change: number | null }>();
      for (const row of data.data ?? []) {
        const close = Number(row.d?.[0]);
        if (!(close > 0)) continue;
        const rawChange = Number(row.d?.[1]);
        const change =
          Number.isFinite(rawChange) && Math.abs(rawChange) < 50 ? rawChange : null;
        bySymbol.set(row.s, { close, change });
      }
      for (const [code, cfg] of Object.entries(FX_TV_SYMBOLS)) {
        const entry = bySymbol.get(cfg.symbol);
        if (!entry) continue;
        if (!covered.has(code)) {
          next.unitsPerUsd[code] = cfg.usdPerUnit ? 1 / entry.close : entry.close;
          covered.add(code);
          changed = true;
        }
        applyUnitChange(next, code, cfg.usdPerUnit, entry.change);
      }
      liveFiatState.changeFetchedAt = Date.now();
    } catch {
      // Fall back to Yahoo below.
    }
  }
  if (fxcmOk) next.timestamp = Date.now();
  // Fallback only when the slow reference (TV/Yahoo) is being refreshed and
  // currencies are still missing.
  if (needChange && covered.size < Object.keys(FX_TV_SYMBOLS).length) {
    const symbols = Object.values(FX_YAHOO_SYMBOLS).map((s) => s.symbol);
    try {
      const yahooRes = await fetch(
        'https://query1.finance.yahoo.com/v8/finance/spark?symbols=' +
          symbols.map(encodeURIComponent).join(',') +
          '&range=1d&interval=1m',
        {
          signal: AbortSignal.timeout(5000),
          headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' },
        },
      );
      if (yahooRes.ok) {
        const data = (await yahooRes.json()) as Record<string, YahooSparkEntry | undefined>;
        for (const [code, cfg] of Object.entries(FX_YAHOO_SYMBOLS)) {
          if (covered.has(code)) continue;
          const entry = data[cfg.symbol];
          if (!entry) continue;
          let price = Number(entry.fulldayPrice);
          if (!(price > 0) && Array.isArray(entry.close)) {
            for (let i = entry.close.length - 1; i >= 0; i--) {
              const c = Number(entry.close[i]);
              if (c > 0) {
                price = c;
                break;
              }
            }
          }
          if (!(price > 0)) continue;
          next.unitsPerUsd[code] = cfg.usdPerUnit ? 1 / price : price;
          applyUnitChange(next, code, cfg.usdPerUnit, sparkChangePct(entry, price));
          changed = true;
        }
      }
    } catch {
      // Keep the previous values.
    }
  }
  if (needChange) liveFiatState.changeFetchedAt = Date.now();
  if (changed) next.timestamp = Date.now();
  liveFiatState.value = next;
  liveFiatState.fetchedAt = Date.now();
  return next;
}

async function getLiveFiatOverlay(): Promise<LiveFiatOverlay> {
  const now = Date.now();
  if (now - liveFiatState.fetchedAt < 500) return liveFiatState.value;
  return refreshLiveFiat();
}

/** Daily FX reference (USD/MGA + crosses + previous day) cached 10 minutes. */
interface DailyFxBase {
  usdMga: number;
  unitsPerUsd: Record<string, number>;
  prevUsdMap: Record<string, number> | null;
  timestamp: number;
  sourceParts: string[];
}
const dailyFxState: {
  value: DailyFxBase | null;
  fetchedAt: number;
  attemptedAt: number;
} = { value: null, fetchedAt: 0, attemptedAt: 0 };

async function getDailyFxBase(): Promise<DailyFxBase | null> {
  const now = Date.now();
  if (dailyFxState.value && now - dailyFxState.fetchedAt < 10 * 60_000) {
    return dailyFxState.value;
  }
  if (dailyFxState.value && now - dailyFxState.attemptedAt < 30_000) {
    return dailyFxState.value;
  }
  dailyFxState.attemptedAt = now;
  {
    try {
      const yesterday = isoDateDaysAgo(1);
      const twoDaysAgo = isoDateDaysAgo(2);
      const [fxApiRes, openErRes, fawazLatestRes, fawazPrevRes, fawazPrev2Res] =
        await Promise.allSettled([
          fetch('https://fxapi.app/api/usd/mga.json', {
            signal: AbortSignal.timeout(6000),
            headers: { accept: 'application/json' },
          }),
          fetch('https://open.er-api.com/v6/latest/USD', {
            signal: AbortSignal.timeout(6000),
            headers: { accept: 'application/json' },
          }),
          fetch(
            'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json',
            { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } },
          ),
          fetch(
            `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${yesterday}/v1/currencies/usd.json`,
            { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } },
          ),
          fetch(
            `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${twoDaysAgo}/v1/currencies/usd.json`,
            { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } },
          ),
        ]);

      let usdMga: number | null = null;
      let timestamp = Date.now();
      const sourceParts: string[] = [];

      if (fxApiRes.status === 'fulfilled' && fxApiRes.value.ok) {
        const data = (await fxApiRes.value.json()) as FxApiResponse;
        if (typeof data.rate === 'number' && data.rate > 0) {
          usdMga = data.rate;
          if (typeof data.timestamp === 'number' && data.timestamp > 0) {
            timestamp = data.timestamp;
          }
          sourceParts.push('fxapi');
        }
      }

      let usdRates: Record<string, number> = {};
      if (openErRes.status === 'fulfilled' && openErRes.value.ok) {
        const data = (await openErRes.value.json()) as OpenErApiResponse;
        if (data.rates) {
          usdRates = data.rates;
          if (!usdMga && typeof data.rates.MGA === 'number' && data.rates.MGA > 0) {
            usdMga = data.rates.MGA;
          }
          if (typeof data.time_last_update_unix === 'number') {
            timestamp = Math.max(timestamp, data.time_last_update_unix * 1000);
          }
          sourceParts.push('open-er');
        }
      }

      if (fawazLatestRes.status === 'fulfilled' && fawazLatestRes.value.ok) {
        const data = (await fawazLatestRes.value.json()) as FawazUsdResponse;
        if (data.usd) {
          for (const c of CORRIDORS) {
            const lower = c.code.toLowerCase();
            if (!usdRates[c.code] && typeof data.usd[lower] === 'number') {
              usdRates[c.code] = data.usd[lower];
            }
          }
          if (!usdMga && typeof data.usd.mga === 'number' && data.usd.mga > 0) {
            usdMga = data.usd.mga;
          }
          sourceParts.push('currency-api');
        }
      }

      if (!usdMga) return dailyFxState.value;

      let prevUsdMap: Record<string, number> | null = null;
      if (fawazPrevRes.status === 'fulfilled' && fawazPrevRes.value.ok) {
        const data = (await fawazPrevRes.value.json()) as FawazUsdResponse;
        if (data.usd?.mga) prevUsdMap = data.usd;
      } else if (fawazPrev2Res.status === 'fulfilled' && fawazPrev2Res.value.ok) {
        const data = (await fawazPrev2Res.value.json()) as FawazUsdResponse;
        if (data.usd?.mga) prevUsdMap = data.usd;
      }

      const value: DailyFxBase = {
        usdMga,
        unitsPerUsd: usdRates,
        prevUsdMap,
        timestamp,
        sourceParts,
      };
      dailyFxState.value = value;
      dailyFxState.fetchedAt = Date.now();
      return value;
    } catch {
      return dailyFxState.value;
    }
  }
}

/**
 * Fast pair ticker for the 1-second crypto chart feed: live Kraken quotes
 * for crypto legs, freshly cached fiat snapshot for MGA/fiat legs.
 */
export async function getPairTicker(
  base: AnyCurrency,
  quote: AnyCurrency
): Promise<{ mid: number; bid: number; ask: number } | null> {
  const hasCrypto = isCryptoCode(base) || isCryptoCode(quote);
  const hasMarket = isMarketCode(base) || isMarketCode(quote);

  const marketCodes: MarketCode[] = [];
  if (isMarketCode(base)) marketCodes.push(base);
  if (isMarketCode(quote) && !marketCodes.includes(quote)) marketCodes.push(quote);

  const [liveFiat, cryptoQuotes, fastMarketList] = await Promise.all([
    getLiveFiatOverlay(),
    hasCrypto ? getCryptoUsdQuotesCached() : Promise.resolve(null),
    hasMarket
      ? Promise.all(marketCodes.map((code) => getMarketUsdQuoteFast(code)))
      : Promise.resolve([]),
  ]);
  const fastMarket = new Map<MarketCode, MarketUsdQuote>();
  marketCodes.forEach((code, i) => {
    const raw = fastMarketList[i];
    if (!raw) return;
    const q = applyMarketLiveProxy(code, raw);
    fastMarket.set(code, q);
  });

  // Only wait for the daily reference when the live overlay cannot cover the
  // requested fiat leg or the USD/MGA rate.
  const fiatLegs = [base, quote].filter(
    (c) => c !== 'MGA' && !isCryptoCode(c) && !isMarketCode(c),
  );
  const needsDaily =
    !(liveFiat.usdMga && liveFiat.usdMga > 0) ||
    fiatLegs.some((c) => c !== 'USD' && !(liveFiat.unitsPerUsd[c] > 0));
  const daily = needsDaily ? await getDailyFxBase() : null;
  const usdMga = liveFiat.usdMga ?? daily?.usdMga ?? 0;
  if (!(usdMga > 0)) return null;

  const halfSpreadRatio = 0.0018;
  const legOf = (code: AnyCurrency): { mid: number; bid: number; ask: number } | null => {
    if (code === 'MGA') return { mid: 1, bid: 1, ask: 1 };
    if (code === 'USD') {
      // USD is the MGA numeraire: keep its MGA value but do not stack a
      // second synthetic spread on USD-quoted pairs (it doubled the spread
      // on EUR/USD and widened XAU/USD by ~0.36%). Only direct USD/MGA pairs
      // carry the fiat corridor spread.
      const directMgaPair =
        (base === 'USD' && quote === 'MGA') || (base === 'MGA' && quote === 'USD');
      const spread = directMgaPair ? halfSpreadRatio : 0;
      return {
        mid: usdMga,
        bid: usdMga * (1 - spread),
        ask: usdMga * (1 + spread),
      };
    }
    if (isCryptoCode(code)) {
      const q = cryptoQuotes?.get(code);
      return q ? { mid: q.price * usdMga, bid: q.bid * usdMga, ask: q.ask * usdMga } : null;
    }
    if (isMarketCode(code)) {
      const q = fastMarket.get(code);
      return q ? { mid: q.price * usdMga, bid: q.bid * usdMga, ask: q.ask * usdMga } : null;
    }
    // Fiat corridor: live overlay first, then daily reference.
    const unitsPerUsd =
      liveFiat.unitsPerUsd[code] ?? daily?.unitsPerUsd[code] ?? 0;
    if (!(unitsPerUsd > 0)) return null;
    const rateMga = usdMga / unitsPerUsd;
    if (!(rateMga > 0)) return null;
    return {
      mid: rateMga,
      bid: rateMga * (1 - halfSpreadRatio),
      ask: rateMga * (1 + halfSpreadRatio),
    };
  };

  const b = legOf(base);
  const q = legOf(quote);
  if (!b || !q) return null;
  return { mid: b.mid / q.mid, bid: b.bid / q.ask, ask: b.ask / q.bid };
}

function isoDateDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Live MGA snapshot shared by /api/fx (display) and /api/trade (execution).
 * Returns null when every upstream feed is unavailable.
 */
export async function getFxSnapshot(): Promise<FxSnapshotResponse | null> {
  try {
    const [daily, liveFiat, cryptoUsd, marketUsd] = await Promise.all([
      getDailyFxBase(),
      getLiveFiatOverlay(),
      getCryptoUsdQuotesCached(),
      getMarketUsdQuotesCached(),
    ]);
    const usdMga = liveFiat.usdMga ?? daily?.usdMga ?? 0;
    if (!(usdMga > 0)) return null;

    let timestamp = daily?.timestamp ?? Date.now();
    const sourceParts = [...(daily?.sourceParts ?? [])];
    if (liveFiat.usdMga) sourceParts.push('fxapi-live');
    if (Object.keys(liveFiat.unitsPerUsd).length > 0) sourceParts.push('fx-live');
    if (liveFiat.timestamp > timestamp) timestamp = liveFiat.timestamp;

    const quotes = {} as Record<AssetCode, PairQuote>;
    const halfSpreadRatio = 0.0018; // 18 bps half-spread indicative interbank bid/ask
    const prevUsdMap = daily?.prevUsdMap ?? null;
    const prevUsdMgaRate = Number(prevUsdMap?.mga);
    const usdMgaPct =
      prevUsdMap && prevUsdMgaRate > 0
        ? ((usdMga - prevUsdMgaRate) / prevUsdMgaRate) * 100
        : null;
    const toMgaChange = (usdChangePct: number | null): number | null => {
      if (typeof usdChangePct !== 'number' || !Number.isFinite(usdChangePct)) {
        return null;
      }
      if (typeof usdMgaPct !== 'number' || !Number.isFinite(usdMgaPct)) {
        return usdChangePct;
      }
      const blended =
        ((1 + usdChangePct / 100) * (1 + usdMgaPct / 100) - 1) * 100;
      return Math.abs(blended) <= 50 ? blended : null;
    };

    for (const corridor of CORRIDORS) {
      const code = corridor.code;
      const unitsPerUsd =
        code === 'USD'
          ? 1
          : liveFiat.unitsPerUsd[code] ?? daily?.unitsPerUsd[code] ?? 0;
      const rateMga = unitsPerUsd > 0 ? usdMga / unitsPerUsd : 0;

      let change24hPct: number | null = null;
      if (code === 'USD') {
        if (typeof usdMgaPct === 'number') change24hPct = usdMgaPct;
      } else {
        const unitPct = liveFiat.changePctPerUnit[code];
        if (typeof unitPct === 'number' && typeof usdMgaPct === 'number') {
          change24hPct = ((1 + usdMgaPct / 100) * (1 + unitPct / 100) - 1) * 100;
        }
      }
      if (change24hPct === null && prevUsdMap && rateMga > 0) {
        const prevUsdMga = prevUsdMap.mga;
        const prevCross = code === 'USD' ? 1 : prevUsdMap[code.toLowerCase()];
        if (prevUsdMga && prevCross && prevCross > 0) {
          const prevRateMga = prevUsdMga / prevCross;
          change24hPct = ((rateMga - prevRateMga) / prevRateMga) * 100;
        }
      }
      if (
        change24hPct !== null &&
        (!Number.isFinite(change24hPct) || Math.abs(change24hPct) > 50)
      ) {
        change24hPct = null;
      }

      quotes[code] = {
        code,
        rateMga,
        bidMga: rateMga * (1 - halfSpreadRatio),
        askMga: rateMga * (1 + halfSpreadRatio),
        change24hPct,
        usdCross: unitsPerUsd,
      };
    }

    for (const asset of CRYPTO_ASSETS) {
      const q = cryptoUsd.get(asset.code);
      quotes[asset.code] = q
        ? {
            code: asset.code,
            rateMga: q.price * usdMga,
            bidMga: q.bid * usdMga,
            askMga: q.ask * usdMga,
            change24hPct: toMgaChange(q.change24hPct),
            usdCross: 1 / q.price,
          }
        : {
            code: asset.code,
            rateMga: 0,
            bidMga: 0,
            askMga: 0,
            change24hPct: null,
            usdCross: 0,
          };
    }
    if (cryptoUsd.size > 0) sourceParts.push('crypto-live');

    for (const asset of MARKET_ASSETS as readonly (typeof MARKET_ASSETS)[number][]) {
      const fast = fastMarketState.get(asset.code);
      const raw =
        fast && Date.now() - fast.fetchedAt < 10_000
          ? fast.quote
          : marketUsd.get(asset.code);
      const q = raw ? applyMarketLiveProxy(asset.code, raw) : undefined;
      quotes[asset.code] = q
        ? {
            code: asset.code,
            rateMga: q.price * usdMga,
            bidMga: q.bid * usdMga,
            askMga: q.ask * usdMga,
            change24hPct: toMgaChange(q.change24hPct),
            usdCross: 1 / q.price,
          }
        : {
            code: asset.code,
            rateMga: 0,
            bidMga: 0,
            askMga: 0,
            change24hPct: null,
            usdCross: 0,
          };
    }
    if (marketUsd.size > 0) sourceParts.push('markets-live');

    const eurUnits = liveFiat.unitsPerUsd.EUR ?? daily?.unitsPerUsd.EUR;
    const eurUsd = eurUnits && eurUnits > 0 ? 1 / eurUnits : null;

    const payload: FxSnapshotResponse = {
      base: 'MGA',
      timestamp,
      source: sourceParts.join('+') || 'upstream',
      eurUsd,
      quotes,
    };

    return payload;
  } catch (error) {
    console.error('getFxSnapshot failed:', error);
    return null;
  }
}
