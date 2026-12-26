import type { AssetCode, PairQuote } from './fx';
import { pairRate, type AnyCurrency } from './pairs';

const MICRO_BIG = BigInt(1_000_000);
const ZERO_BIG = BigInt(0);
const ONE_BIG = BigInt(1);
const TWO_BIG = BigInt(2);

export type OrderSide = 'buy' | 'sell';
export type OrderStrategy = 'spot' | 'margin';
export type OrderQuotes = Record<AssetCode, PairQuote> | null;

export interface OrderRates {
  /** Server-side entry price in quote currency, scaled by 1e6. */
  rateMicro: number;
  /** MGA value of one unit of the quote currency. */
  quoteRateMga: number;
}

export interface OrderLegs {
  quoteMicro: bigint;
  marginMicro: bigint | null;
  rawTotalMga: number;
  rawMarginMga: number | null;
  totalMga: number;
}

export interface OrderMinimumParams {
  quotes: OrderQuotes;
  base: AnyCurrency;
  quote: AnyCurrency;
  side: OrderSide;
  strategy: OrderStrategy;
  leverage: number;
  minTotalMga: number;
  minBaseMicro: number;
}

function ceilDivBig(value: bigint, divisor: bigint): bigint {
  if (value <= ZERO_BIG) return ZERO_BIG;
  if (divisor <= ZERO_BIG) return ZERO_BIG;
  return (value + divisor - ONE_BIG) / divisor;
}

function ceilToMicro(value: bigint): bigint {
  return ceilDivBig(value, MICRO_BIG) * MICRO_BIG;
}

/** Same rounding as the server's `toMicro`/`toMicro` for base amounts. */
export function toOrderBaseMicro(amount: number, base: AnyCurrency): bigint {
  if (!Number.isFinite(amount) || amount <= 0) return ZERO_BIG;
  if (base === 'MGA') return BigInt(Math.round(amount)) * MICRO_BIG;
  return BigInt(Math.round(amount * 1_000_000));
}

export function getOrderRates(
  quotes: OrderQuotes,
  base: AnyCurrency,
  quote: AnyCurrency,
  side: OrderSide,
): OrderRates | null {
  const pair = pairRate(quotes, base, quote);
  if (!pair) return null;
  const price = side === 'sell' ? pair.bid : pair.ask;
  if (!(price > 0) || !Number.isFinite(price)) return null;
  const rateMicro = Math.round(price * 1_000_000);
  if (!(rateMicro > 0)) return null;
  const quoteRateMga =
    quote === 'MGA' ? 1 : quotes?.[quote as AssetCode]?.rateMga ?? 0;
  if (!(quoteRateMga > 0) || !Number.isFinite(quoteRateMga)) return null;
  return { rateMicro, quoteRateMga };
}

export function orderLegsForBaseMicro(
  baseMicro: bigint,
  rates: OrderRates,
  quote: AnyCurrency,
  side: OrderSide,
  strategy: OrderStrategy,
  leverage: number,
): OrderLegs {
  const product = baseMicro * BigInt(rates.rateMicro);
  let quoteMicro: bigint;
  let marginMicro: bigint | null = null;

  if (strategy === 'margin') {
    let notionalMicro = ceilDivBig(product, MICRO_BIG);
    if (quote === 'MGA') notionalMicro = ceilToMicro(notionalMicro);
    quoteMicro = notionalMicro;
    const lev = BigInt(Math.max(1, Math.floor(leverage) || 1));
    marginMicro = ceilDivBig(notionalMicro, lev);
    if (quote === 'MGA') marginMicro = ceilToMicro(marginMicro);
  } else if (side === 'buy') {
    quoteMicro = ceilDivBig(product, MICRO_BIG);
    if (quote === 'MGA') quoteMicro = ceilToMicro(quoteMicro);
  } else {
    quoteMicro = product / MICRO_BIG;
    if (quote === 'MGA') quoteMicro = (quoteMicro / MICRO_BIG) * MICRO_BIG;
  }

  const rawTotalMga =
    quote === 'MGA'
      ? Number(quoteMicro / MICRO_BIG)
      : (Number(quoteMicro) / 1_000_000) * rates.quoteRateMga;
  const rawMarginMga =
    marginMicro === null
      ? null
      : quote === 'MGA'
        ? Number(marginMicro / MICRO_BIG)
        : (Number(marginMicro) / 1_000_000) * rates.quoteRateMga;

  return {
    quoteMicro,
    marginMicro,
    rawTotalMga,
    rawMarginMga,
    totalMga: quote === 'MGA' ? rawTotalMga : Math.ceil(rawTotalMga),
  };
}

export function orderPassesMinimum(
  baseMicro: bigint,
  rates: OrderRates,
  params: Pick<
    OrderMinimumParams,
    'quote' | 'side' | 'strategy' | 'leverage' | 'minTotalMga' | 'minBaseMicro'
  >,
): boolean {
  const minBase = BigInt(Math.max(1, Math.floor(params.minBaseMicro)));
  if (baseMicro < minBase) return false;
  if (params.minTotalMga <= 0) return true;
  const legs = orderLegsForBaseMicro(
    baseMicro,
    rates,
    params.quote,
    params.side,
    params.strategy,
    params.leverage,
  );
  if (legs.quoteMicro <= ZERO_BIG) return false;
  if (legs.rawTotalMga + 1e-6 < params.minTotalMga) return false;
  if (
    params.strategy === 'margin' &&
    (legs.rawMarginMga ?? 0) + 1e-6 < params.minTotalMga
  ) {
    return false;
  }
  return true;
}

/**
 * Find the smallest base quantity (in micro-units) the server accepts for this
 * pair, side, strategy and leverage, mirroring `/api/trade` rounding exactly.
 */
export function minimumOrderBaseMicro(
  params: OrderMinimumParams,
): { baseMicro: bigint; rates: OrderRates; legs: OrderLegs } | null {
  const rates = getOrderRates(params.quotes, params.base, params.quote, params.side);
  if (!rates) return null;
  const minBase = BigInt(Math.max(1, Math.floor(params.minBaseMicro)));
  if (orderPassesMinimum(minBase, rates, params)) {
    return {
      baseMicro: minBase,
      rates,
      legs: orderLegsForBaseMicro(
        minBase,
        rates,
        params.quote,
        params.side,
        params.strategy,
        params.leverage,
      ),
    };
  }

  let low = minBase;
  let high = minBase;
  let found = false;
  for (let i = 0; i < 120; i += 1) {
    high *= TWO_BIG;
    if (orderPassesMinimum(high, rates, params)) {
      found = true;
      break;
    }
  }
  if (!found) return null;

  while (low + ONE_BIG < high) {
    const mid = (low + high) / TWO_BIG;
    if (orderPassesMinimum(mid, rates, params)) high = mid;
    else low = mid;
  }
  return {
    baseMicro: high,
    rates,
    legs: orderLegsForBaseMicro(
      high,
      rates,
      params.quote,
      params.side,
      params.strategy,
      params.leverage,
    ),
  };
}
