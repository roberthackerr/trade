import { CORRIDORS, CRYPTO_ASSETS, MARKET_ASSETS, currencyName, isCryptoCode, isMarketCode, marketMeta, marketName, type AssetCode, type MarketCategory, type PairQuote, type UiLanguage } from './fx';

/** Any tradable asset: fiats, cryptocurrencies and the ariary base currency. */
export type AnyCurrency = AssetCode | 'MGA';

export const MGA_CURRENCY: AnyCurrency = 'MGA';

export interface PairRate {
  /** Mid rate: 1 base = mid quote. */
  mid: number;
  /** Rate paid by a buyer of the base currency (pays quote). */
  ask: number;
  /** Rate received by a seller of the base currency (receives quote). */
  bid: number;
}

interface RateLike {
  rateMga: number;
  bidMga: number;
  askMga: number;
}

const MGA_RATE: RateLike = { rateMga: 1, bidMga: 1, askMga: 1 };

export function isAnyCurrency(value: string | null | undefined): value is AnyCurrency {
  if (!value) return false;
  if (value === 'MGA') return true;
  return (
    CORRIDORS.some((c) => c.code === value) ||
    CRYPTO_ASSETS.some((c) => c.code === value) ||
    isMarketCode(value)
  );
}

export function currencyCodes(): AnyCurrency[] {
  return [
    ...CORRIDORS.map((c) => c.code),
    ...CRYPTO_ASSETS.map((c) => c.code),
    ...MARKET_ASSETS.map((c) => c.code),
    'MGA',
  ];
}

/**
 * Currencies a user may pick as their own wallet currency. MGA is the
 * default when the user never picked one; every corridor fiat is allowed.
 */
export const WALLET_CURRENCIES: AnyCurrency[] = [
  'MGA',
  ...CORRIDORS.map((c) => c.code),
];

export function isWalletCurrency(value: string | null | undefined): value is AnyCurrency {
  return !!value && WALLET_CURRENCIES.includes(value as AnyCurrency);
}

/**
 * Display-currency conversion: every wallet amount is computed/stored in
 * MGA internally, then presented in the user's chosen wallet currency
 * (MGA by default). When the wallet currency is not MGA, the mid MGA rate
 * converts; callers keep the Ariary equivalent as secondary info.
 */
export function mgaRateOf(
  quotes: Record<AssetCode, PairQuote> | null,
  code: AnyCurrency,
): number {
  if (code === 'MGA') return 1;
  const q = quotes?.[code];
  return q && q.rateMga > 0 ? q.rateMga : 0;
}

export function fromMga(
  amountMga: number,
  quotes: Record<AssetCode, PairQuote> | null,
  code: AnyCurrency,
): number {
  const rate = mgaRateOf(quotes, code);
  return rate > 0 ? amountMga / rate : amountMga;
}

function rateFor(
  quotes: Record<AssetCode, PairQuote> | null,
  code: AnyCurrency,
  other: AnyCurrency = 'MGA',
): RateLike | null {
  if (code === 'MGA') return MGA_RATE;
  const q = quotes?.[code];
  if (!q || !(q.rateMga > 0)) return null;
  // USD is the MGA numeraire. Its corridor spread (bid/ask vs MGA) must only
  // apply to direct USD/MGA pairs, never be stacked onto another cross such
  // as BTC/USD or EUR/USD (which made round-trip PnL negative by ~0.36%).
  if (code === 'USD' && other !== 'MGA') {
    return { rateMga: q.rateMga, bidMga: q.rateMga, askMga: q.rateMga };
  }
  return q;
}

/**
 * Cross rate for `base`/`quote` derived from the MGA snapshot:
 * 1 base = rateMga(base) / rateMga(quote) quote.
 *
 * The spread is applied on both legs, so a buyer always pays the wider
 * (ask-base / bid-quote) rate and a seller always receives the tighter
 * (bid-base / ask-quote) rate.
 */
export function pairRate(
  quotes: Record<AssetCode, PairQuote> | null,
  base: AnyCurrency,
  quote: AnyCurrency,
): PairRate | null {
  const b = rateFor(quotes, base, quote);
  const q = rateFor(quotes, quote, base);
  if (!b || !q) return null;
  return {
    mid: b.rateMga / q.rateMga,
    ask: b.askMga / q.bidMga,
    bid: b.bidMga / q.askMga,
  };
}

export function pairLabel(base: AnyCurrency, quote: AnyCurrency): string {
  return `${base}/${quote}`;
}

/**
 * Pairs available on TradingView's `FX:` feed (majors and liquid crosses).
 * Every other supported fiat pair (except TV_UNSUPPORTED) exists on FX_IDC.
 */
const TV_FX_FIAT_PAIRS = new Set([
  'AUDCAD',
  'AUDCHF',
  'AUDJPY',
  'AUDUSD',
  'CADCHF',
  'CADJPY',
  'CHFJPY',
  'EURAUD',
  'EURCAD',
  'EURCHF',
  'EURGBP',
  'EURJPY',
  'EURUSD',
  'GBPAUD',
  'GBPCAD',
  'GBPCHF',
  'GBPJPY',
  'GBPUSD',
  'USDCAD',
  'USDCHF',
  'USDJPY',
  'USDZAR',
  'ZARJPY',
]);

/** Fiat pairs (among app currencies) that TradingView does not list at all. */
const TV_UNSUPPORTED_FIAT_PAIRS = new Set([
  'MGAUSD',
  'MGAEUR',
  'MGAGBP',
  'MGACNY',
  'MGAZAR',
  'MGAMUR',
  'MGACHF',
  'MGACAD',
  'MGAAUD',
  'MGAJPY',
  'MURCNY',
  'MURZAR',
  'MURCAD',
  'MURAUD',
  'MURJPY',
  'MURMGA',
]);

/**
 * TradingView symbol matching a fiat pair exactly (never a proxy/inverted
 * chart), or null when TradingView has no chart for that pair.
 */
export function tradingViewFiatSymbol(
  base: AnyCurrency,
  quote: AnyCurrency,
): string | null {
  if (base === quote) return null;
  const pair = `${base}${quote}`;
  if (TV_UNSUPPORTED_FIAT_PAIRS.has(pair)) return null;
  return TV_FX_FIAT_PAIRS.has(pair) ? `FX:${pair}` : `FX_IDC:${pair}`;
}

/** Decimals that keep small cross rates readable (USD/EUR ≈ 0,92). */
export function pairDecimals(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 5;
  if (rate >= 1000) return 2;
  if (rate >= 0.01) return 5;
  return 6;
}

/** Decimals for an amount of a given currency. */
export function amountDecimals(code: AnyCurrency, value: number): number {
  if (code === 'MGA') return 0;
  if (Math.abs(value) >= 100) return 2;
  if (Math.abs(value) >= 1) return 2;
  return 4;
}

export function currencyMeta(code: AnyCurrency) {
  if (code === 'MGA') {
    return { code: 'MGA' as const, flag: '🇲🇬', name: 'Ariary malgache', nameFr: 'Ariary malgache', nameMg: 'Ariary malagasy' };
  }
  if (isCryptoCode(code)) return CRYPTO_ASSETS.find((c) => c.code === code) ?? null;
  if (isMarketCode(code)) return marketMeta(code);
  return CORRIDORS.find((c) => c.code === code) ?? null;
}

const MARKET_CATEGORY_KEYS: Record<MarketCategory, string> = {
  stocks: 'catStocks',
  futures: 'catFutures',
  commodities: 'catCommodities',
  funds: 'catFunds',
  bonds: 'catBonds',
  etfs: 'catEtfs',
};

/** Translation key of the asset family: Devise, Crypto, Action, Matière première... */
export function assetCategoryKey(code: AnyCurrency): string {
  if (code === 'MGA') return 'catAriary';
  if (isCryptoCode(code)) return 'catCrypto';
  if (isMarketCode(code)) {
    const meta = marketMeta(code);
    return meta ? MARKET_CATEGORY_KEYS[meta.category] : 'catStocks';
  }
  return 'catFiat';
}

/** Human-readable asset name in the current language. */
export function assetName(code: AnyCurrency, language: UiLanguage): string {
  if (code === 'MGA') {
    return language === 'en'
      ? 'Malagasy ariary'
      : language === 'mg'
        ? 'Ariary malagasy'
        : 'Ariary malgache';
  }
  if (isCryptoCode(code)) {
    const meta = CRYPTO_ASSETS.find((c) => c.code === code);
    if (!meta) return code;
    return language === 'mg' ? meta.nameMg : language === 'en' ? meta.name : meta.nameFr;
  }
  if (isMarketCode(code)) {
    const meta = marketMeta(code);
    return meta ? marketName(meta, language) : code;
  }
  const meta = CORRIDORS.find((c) => c.code === code);
  return meta ? currencyName(meta, language) : code;
}

/**
 * Curated pairs verified to have real quote + chart history data end-to-end
 * (live crypto crosses, MGA crosses, and major fiat crosses). Shown as
 * one-tap presets in the chart pair picker; manual base/quote selection
 * remains available for every other combination.
 */
export const WORKING_PAIRS: Array<{ base: AnyCurrency; quote: AnyCurrency }> = [
  { base: 'BTC', quote: 'USD' },
  { base: 'ETH', quote: 'USD' },
  { base: 'SOL', quote: 'USD' },
  { base: 'XRP', quote: 'USD' },
  { base: 'ADA', quote: 'USD' },
  { base: 'DOGE', quote: 'USD' },
  { base: 'LTC', quote: 'USD' },
  { base: 'LINK', quote: 'USD' },
  { base: 'BTC', quote: 'MGA' },
  { base: 'ETH', quote: 'MGA' },
  { base: 'SOL', quote: 'MGA' },
  { base: 'XRP', quote: 'MGA' },
  { base: 'ADA', quote: 'MGA' },
  { base: 'DOGE', quote: 'MGA' },
  { base: 'LTC', quote: 'MGA' },
  { base: 'LINK', quote: 'MGA' },
  { base: 'USD', quote: 'MGA' },
  { base: 'EUR', quote: 'MGA' },
  { base: 'GBP', quote: 'MGA' },
  { base: 'EUR', quote: 'USD' },
  { base: 'GBP', quote: 'USD' },
  { base: 'BTC', quote: 'EUR' },
  { base: 'ETH', quote: 'EUR' },
  // Listed markets (one representative pair per category).
  { base: 'AAPL', quote: 'USD' },
  { base: 'NVDA', quote: 'USD' },
  { base: 'TSLA', quote: 'USD' },
  { base: 'SPY', quote: 'USD' },
  { base: 'QQQ', quote: 'USD' },
  { base: 'ES', quote: 'USD' },
  { base: 'XAU', quote: 'USD' },
  { base: 'WTI', quote: 'USD' },
  { base: 'TLT', quote: 'USD' },
  { base: 'VFIAX', quote: 'USD' },
];

/**
 * Complete catalog of tradable pairs shared across /chart and the Admin panel
 * (starts with WORKING_PAIRS, then adds every FX corridor, crypto, and market
 * asset cross). Keeping one single source of truth ensures the Admin panel
 * can find, configure minimums for, and suspend every pair available in /chart.
 */
export const ALL_CATALOG_PAIRS: Array<{ base: AnyCurrency; quote: AnyCurrency }> = (() => {
  const seen = new Set<string>();
  const out: Array<{ base: AnyCurrency; quote: AnyCurrency }> = [];
  const add = (base: AnyCurrency, quote: AnyCurrency) => {
    if (base === quote) return;
    const key = `${base}/${quote}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ base, quote });
  };

  for (const pr of WORKING_PAIRS) add(pr.base, pr.quote);

  for (const c of CORRIDORS) {
    add(c.code, 'MGA');
    if (c.code !== 'USD') add(c.code, 'USD');
    if (c.code !== 'EUR') add(c.code, 'EUR');
  }
  const fxBases: AnyCurrency[] = ['EUR', 'GBP', 'AUD', 'USD', 'CAD', 'CHF'];
  const fxQuotes: AnyCurrency[] = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'CAD', 'AUD', 'ZAR', 'CNY'];
  for (const b of fxBases) {
    for (const q of fxQuotes) add(b, q);
  }

  for (const c of CRYPTO_ASSETS) {
    add(c.code, 'USD');
    add(c.code, 'MGA');
    add(c.code, 'EUR');
  }

  for (const m of MARKET_ASSETS) {
    add(m.code, 'USD');
    add(m.code, 'EUR');
    add(m.code, 'MGA');
  }

  return out;
})();

/**
 * Parse free-text pair input such as "BTCUSD", "BTC/USD", "eth-mga" or a
 * single code ("BTC" -> BTC/USD, "USD" -> BTC/USD, "MGA" -> USD/MGA).
 * Accepts the common XBT alias and a trailing "T" (perpetual style,
 * e.g. BTCUSDT). Returns null when no valid pair can be read.
 */
export function parsePairInput(raw: string): { base: AnyCurrency; quote: AnyCurrency } | null {
  const attempt = (n: string): { base: AnyCurrency; quote: AnyCurrency } | null => {
    if (!n) return null;
    if (isAnyCurrency(n)) {
      if (n === 'MGA') return { base: 'USD', quote: 'MGA' };
      if (n === 'USD') return { base: 'BTC', quote: 'USD' };
      return { base: n, quote: 'USD' };
    }
    const candidates = [...currencyCodes()].sort((a, b) => b.length - a.length);
    for (const base of candidates) {
      if (!n.startsWith(base)) continue;
      const rest = n.slice(base.length);
      if (isAnyCurrency(rest) && rest !== base) return { base, quote: rest };
    }
    return null;
  };

  let normalized = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (normalized.startsWith('XBT')) normalized = `BTC${normalized.slice(3)}`;
  return attempt(normalized) ?? (normalized.endsWith('T') ? attempt(normalized.slice(0, -1)) : null);
}
