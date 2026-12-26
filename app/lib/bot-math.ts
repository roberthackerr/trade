import type { AssetCode, PairQuote } from './fx';
import {
  ALL_CATALOG_PAIRS,
  fromMga,
  mgaRateOf,
  pairRate,
  type AnyCurrency,
} from './pairs';
import {
  getOrderRates,
  minimumOrderBaseMicro,
  orderLegsForBaseMicro,
  orderPassesMinimum,
  toOrderBaseMicro,
  type OrderQuotes,
  type OrderSide,
  type OrderStrategy,
} from './order-math';
import {
  DEFAULT_MIN_BASE_MICRO,
  isPairDisabled,
  minTotalMgaForPair,
  pairKey,
  type SiteSettings,
  type TradeStrategy,
} from './site-shared';

export type BotStrategy = 'auto' | TradeStrategy;

export type BotMinimumInfo = {
  minTotalMga: number;
  minBaseMicro: number;
  minBaseAmount: number;
  /** Minimum stake in display currency, rounded safely upward to clear server checks. */
  minStakeDisplay: number;
  /** Effective minimum in MGA equivalent (accounts for minBaseMicro too). */
  effectiveMinMga: number;
  /** True when the admin set a specific minimum override for this pair. */
  isPairOverride: boolean;
  /** True when minBaseMicro is stricter than minTotalMga for this pair. */
  governedByBaseMicro: boolean;
  pairDisabled: boolean;
  tradingDisabled: boolean;
  displayCode: AnyCurrency;
  /** True when live quotes are available for exact conversion. */
  ready: boolean;
};

export type BotStakeValidation =
  | {
      ok: true;
      stakeValue: number;
      baseAmount: number;
      estimatedMga: number;
      displayCode: AnyCurrency;
    }
  | {
      ok: false;
      error: string;
      displayCode: AnyCurrency;
    };

export type BotStakePlan =
  | {
      ok: true;
      adapted: boolean;
      stakeValue: number;
      baseAmount: number;
      estimatedMga: number;
      /** Quote-currency amount actually needed by the order. */
      neededQuote: number;
      /** Quote-currency amount fundable from the user's available balances. */
      spendableQuote: number;
      /** Display-currency equivalent of spendableQuote (what the balance can cover). */
      availableStakeDisplay: number;
      /** Effective stake ceiling: requested stake, capped by available balance. */
      maxStakeDisplay: number;
      minimumStakeDisplay: number;
      displayCode: AnyCurrency;
    }
  | {
      ok: false;
      reason: 'invalid' | 'below_minimum';
      error: string;
      displayCode: AnyCurrency;
      spendableQuote: number;
      /** Display-currency equivalent of spendableQuote (what the balance can cover). */
      availableStakeDisplay: number;
      /** Maximum stake affordable from balance (below the pair minimum). */
      maxStakeDisplay: number;
      minimumStakeDisplay: number;
    };

/** Pairs configured on the site; anything else is treated as non-existent. */
const CATALOG_PAIR_KEYS = new Set(
  ALL_CATALOG_PAIRS.map((pr) => pairKey(pr.base, pr.quote)),
);

/** Default Margin leverage for bot orders; AI never chooses leverage. */
export const DEFAULT_BOT_LEVERAGE = 2;

/** Clamp a bot leverage setting to [2, maxLeverage]; 2 when Margin is disabled. */
export function clampBotLeverage(raw: unknown, maxLeverage: number): number {
  const max = Math.floor(maxLeverage);
  if (!Number.isFinite(max) || max < 2) return DEFAULT_BOT_LEVERAGE;
  const numeric = Number(raw);
  const wanted =
    Number.isFinite(numeric) && numeric >= 2 ? Math.round(numeric) : DEFAULT_BOT_LEVERAGE;
  return Math.min(max, Math.max(2, wanted));
}

function displayCodeFor(
  quotes: Record<AssetCode, PairQuote> | null,
  code: AnyCurrency,
): AnyCurrency {
  return code === 'MGA' || mgaRateOf(quotes, code) > 0 ? code : 'MGA';
}

export function parseBotStake(raw: string): number {
  const cleaned = raw.replace(/[\s\u00A0\u202F_]+/g, '').replace(',', '.');
  if (!cleaned) return Number.NaN;
  return Number(cleaned);
}

export function stakeDecimalsFor(code: AnyCurrency, value: number): number {
  if (code === 'MGA') return 0;
  if (Math.abs(value) >= 1) return 2;
  if (Math.abs(value) >= 0.01) return 4;
  return 6;
}

function ceilStake(value: number, code: AnyCurrency): number {
  if (!Number.isFinite(value) || value <= 0) return code === 'MGA' ? 1 : 0;
  if (code === 'MGA') return Math.ceil(value - 1e-9);
  const decimals = stakeDecimalsFor(code, value);
  const factor = 10 ** decimals;
  return Math.ceil(value * factor - 1e-12) / factor;
}

export function formatBotAmount(value: number, code: AnyCurrency): string {
  const decimals = stakeDecimalsFor(code, value);
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: decimals })} ${code}`;
}

function botDisplayToQuoteRate(
  quotes: OrderQuotes,
  displayCode: AnyCurrency,
  quote: AnyCurrency,
): number {
  if (displayCode === quote) return 1;
  return pairRate(quotes, displayCode, quote)?.bid ?? 0;
}

function botStakeBaseMicro(
  stakeValue: number,
  displayCode: AnyCurrency,
  quotes: OrderQuotes,
  base: AnyCurrency,
  quote: AnyCurrency,
  strategy: OrderStrategy,
  leverageFactor: number,
  entryPrice: number,
): bigint {
  const displayRate = botDisplayToQuoteRate(quotes, displayCode, quote);
  if (!(displayRate > 0) || !(entryPrice > 0)) return BigInt(0);
  const stakeQuote = stakeValue * displayRate;
  const baseAmount =
    strategy === 'margin'
      ? (stakeQuote * leverageFactor) / entryPrice
      : stakeQuote / entryPrice;
  return toOrderBaseMicro(baseAmount, base);
}

function nextStakeTick(value: number, code: AnyCurrency): number {
  if (code === 'MGA') return ceilStake(value + 0.5, code);
  const step = 10 ** -stakeDecimalsFor(code, value);
  return ceilStake(value + step * 0.5, code);
}

function minStakeForOrderSide(
  m: bigint,
  side: OrderSide,
  rates: NonNullable<ReturnType<typeof getOrderRates>>,
  quotes: OrderQuotes,
  base: AnyCurrency,
  quote: AnyCurrency,
  displayCode: AnyCurrency,
  strategy: OrderStrategy,
  leverageFactor: number,
): number | null {
  const displayRate = botDisplayToQuoteRate(quotes, displayCode, quote);
  if (!(displayRate > 0) || !(rates.rateMicro > 0)) return null;
  const entryPrice = rates.rateMicro / 1_000_000;
  const requiredQuote =
    ((Number(m) / 1_000_000) * entryPrice) /
    (strategy === 'margin' ? leverageFactor : 1);
  let candidate = ceilStake(requiredQuote / displayRate, displayCode);
  for (let i = 0; i < 12; i += 1) {
    const baseMicro = botStakeBaseMicro(
      candidate,
      displayCode,
      quotes,
      base,
      quote,
      strategy,
      leverageFactor,
      entryPrice,
    );
    if (baseMicro >= m) return candidate;
    // Rare floating-point underflow near a rounding boundary: nudge upward.
    const next = nextStakeTick(candidate, displayCode);
    if (!(next > candidate)) break;
    candidate = next;
  }
  return candidate;
}

export function computeBotMinimum(
  site: SiteSettings | null,
  quotes: Record<AssetCode, PairQuote> | null,
  base: AnyCurrency,
  quote: AnyCurrency,
  walletCurrency: AnyCurrency,
  strategy: BotStrategy = 'spot',
  leverage = 2,
): BotMinimumInfo {
  const displayCode = displayCodeFor(quotes, walletCurrency);
  const minTotalMga = minTotalMgaForPair(site, base, quote);
  const isPairOverride = typeof site?.pairMinMga?.[pairKey(base, quote)] === 'number';
  const minBaseMicro = site?.minBaseMicro ?? DEFAULT_MIN_BASE_MICRO;
  const pairDisabled = isPairDisabled(site, base, quote);
  const tradingDisabled = site?.tradingEnabled === false;
  const isMargin = strategy === 'margin';
  const maxLeverage = Math.max(1, Math.floor(site?.maxLeverage ?? 1));
  const leverageFactor = isMargin
    ? Math.min(Math.max(2, maxLeverage), Math.max(2, Math.floor(leverage) || 2))
    : 1;
  const orderStrategy: OrderStrategy = isMargin ? 'margin' : 'spot';

  const baseAskMga = base === 'MGA' ? 1 : quotes?.[base]?.askMga ?? 0;
  const pair = pairRate(quotes, base, quote);
  const minByMga = baseAskMga > 0 ? minTotalMga / baseAskMga : 0;
  const minBaseBySetting = minBaseMicro / 1_000_000;
  const minBaseForOrder = minByMga * leverageFactor;
  const governedByBaseMicro =
    baseAskMga > 0 && minBaseBySetting > minBaseForOrder * (1 + 1e-9);

  let minStakeDisplay = 0;
  let minBaseAmount = Math.max(minBaseBySetting, minBaseForOrder);
  let effectiveMinMga = minTotalMga;
  let ready = Boolean(baseAskMga > 0 && pair && pair.ask > 0);

  if (ready) {
    const buyParams = {
      quotes,
      base,
      quote,
      side: 'buy' as const,
      strategy: orderStrategy,
      leverage: leverageFactor,
      minTotalMga,
      minBaseMicro,
    };
    const sellParams = { ...buyParams, side: 'sell' as const };
    const minBuy = minimumOrderBaseMicro(buyParams);
    const minSell = minimumOrderBaseMicro(sellParams);
    if (minBuy && minSell) {
      const buyStake = minStakeForOrderSide(
        minBuy.baseMicro,
        'buy',
        minBuy.rates,
        quotes,
        base,
        quote,
        displayCode,
        orderStrategy,
        leverageFactor,
      );
      const sellStake = minStakeForOrderSide(
        minSell.baseMicro,
        'sell',
        minSell.rates,
        quotes,
        base,
        quote,
        displayCode,
        orderStrategy,
        leverageFactor,
      );
      if (buyStake !== null && sellStake !== null) {
        minStakeDisplay = Math.max(buyStake, sellStake);
        minBaseAmount =
          Number(minBuy.baseMicro > minSell.baseMicro ? minBuy.baseMicro : minSell.baseMicro) /
          1_000_000;
        const displayRate = botDisplayToQuoteRate(quotes, displayCode, quote);
        if (displayRate > 0) {
          effectiveMinMga = Math.ceil(
            minStakeDisplay * displayRate * minBuy.rates.quoteRateMga - 1e-9,
          );
        }
      } else {
        ready = false;
      }
    } else {
      ready = false;
    }
  }

  if (!ready) {
    const rawMinStake = fromMga(minTotalMga, quotes, displayCode);
    minStakeDisplay = ceilStake(
      Number.isFinite(rawMinStake) && rawMinStake > 0 ? rawMinStake : minTotalMga,
      displayCode,
    );
  }

  return {
    minTotalMga,
    minBaseMicro,
    minBaseAmount,
    minStakeDisplay,
    effectiveMinMga,
    isPairOverride,
    governedByBaseMicro,
    pairDisabled,
    tradingDisabled,
    displayCode,
    ready,
  };
}

function minimumErrorText(minInfo: BotMinimumInfo): string {
  const stakeLabel = formatBotAmount(minInfo.minStakeDisplay, minInfo.displayCode);
  if (minInfo.displayCode === 'MGA') {
    return `Montant minimum requis : ${stakeLabel}.`;
  }
  return `Montant minimum requis : ${stakeLabel} (≈ ${minInfo.effectiveMinMga.toLocaleString('fr-FR')} Ar).`;
}

export function validateBotStake(
  rawStake: string,
  site: SiteSettings | null,
  quotes: Record<AssetCode, PairQuote> | null,
  base: AnyCurrency,
  quote: AnyCurrency,
  walletCurrency: AnyCurrency,
  horizonSec?: number,
  strategy: BotStrategy = 'spot',
  leverage = 2,
  side: 'buy' | 'sell' = 'buy',
): BotStakeValidation {
  const marginMode = strategy === 'margin';
  const maxLeverage = Math.max(1, Math.floor(site?.maxLeverage ?? 1));
  const leverageFactor = marginMode
    ? Math.min(Math.max(2, maxLeverage), Math.max(2, Math.floor(leverage) || 2))
    : 1;
  const minInfo = computeBotMinimum(
    site,
    quotes,
    base,
    quote,
    walletCurrency,
    strategy,
    leverageFactor,
  );
  const { displayCode } = minInfo;

  if (minInfo.tradingDisabled) {
    return {
      ok: false,
      error: 'Le trading est temporairement suspendu par l’administrateur.',
      displayCode,
    };
  }
  if (base === quote) {
    return {
      ok: false,
      error: 'Choisissez deux devises différentes.',
      displayCode,
    };
  }
  if (minInfo.pairDisabled) {
    return {
      ok: false,
      error: `La paire ${base}/${quote} est désactivée par l’administrateur.`,
      displayCode,
    };
  }
  if (!CATALOG_PAIR_KEYS.has(pairKey(base, quote))) {
    return {
      ok: false,
      error: `La paire ${base}/${quote} n’est pas configurée sur le site.`,
      displayCode,
    };
  }
  if (marginMode && site && maxLeverage < 2) {
    return {
      ok: false,
      error: 'Le trading sur marge est désactivé par l’administrateur.',
      displayCode,
    };
  }
  if (horizonSec !== undefined && horizonSec > 0 && site) {
    // 'auto' may resolve to either strategy at trade time: its configured
    // horizon is valid when allowed for at least one of them (the resolved
    // duration is re-checked strictly against the final strategy in tick()).
    const allowedDurations = marginMode
      ? site.marginDurations.filter((sec) => sec > 0)
      : strategy === 'auto'
        ? Array.from(
            new Set([
              ...site.positionDurations,
              ...site.marginDurations.filter((sec) => sec > 0),
            ]),
          )
        : site.positionDurations;
    if (allowedDurations.length > 0 && !allowedDurations.includes(horizonSec)) {
      return {
        ok: false,
        error: 'Cette durée n’est plus autorisée par l’administrateur.',
        displayCode,
      };
    }
  }

  const stakeValue = parseBotStake(rawStake);
  if (!Number.isFinite(stakeValue) || stakeValue <= 0) {
    return { ok: false, error: minimumErrorText(minInfo), displayCode };
  }

  if (!quotes || !minInfo.ready) {
    if (stakeValue + 1e-9 < minInfo.minStakeDisplay) {
      return { ok: false, error: minimumErrorText(minInfo), displayCode };
    }
    return {
      ok: false,
      error: 'Cours indisponible, réessayez dans un instant.',
      displayCode,
    };
  }

  if (stakeValue + 1e-9 < minInfo.minStakeDisplay) {
    return { ok: false, error: minimumErrorText(minInfo), displayCode };
  }

  const sideRates = getOrderRates(quotes, base, quote, side);
  const entryPrice = sideRates ? sideRates.rateMicro / 1_000_000 : 0;
  if (!sideRates || !(entryPrice > 0)) {
    return {
      ok: false,
      error: 'Cours indisponible, réessayez dans un instant.',
      displayCode,
    };
  }

  const displayRate = botDisplayToQuoteRate(quotes, displayCode, quote);
  const stakeQuote = stakeValue * displayRate;
  if (!(displayRate > 0) || !(stakeQuote > 0)) {
    return {
      ok: false,
      error: 'Conversion de mise impossible pour cette paire.',
      displayCode,
    };
  }

  // In Margin the stake is the margin, so the exposure is leverage x margin.
  const baseAmount = marginMode
    ? (stakeQuote * leverageFactor) / entryPrice
    : stakeQuote / entryPrice;
  const baseMicro = toOrderBaseMicro(baseAmount, base);
  const orderStrategy: OrderStrategy = marginMode ? 'margin' : 'spot';
  const minimumParams = {
    quotes,
    base,
    quote,
    side,
    strategy: orderStrategy,
    leverage: leverageFactor,
    minTotalMga: minInfo.minTotalMga,
    minBaseMicro: minInfo.minBaseMicro,
  };
  if (!orderPassesMinimum(baseMicro, sideRates, minimumParams)) {
    return { ok: false, error: minimumErrorText(minInfo), displayCode };
  }

  const legs = orderLegsForBaseMicro(
    baseMicro,
    sideRates,
    quote,
    side,
    orderStrategy,
    leverageFactor,
  );
  const estimatedMga = Math.ceil(
    marginMode ? legs.rawMarginMga ?? 0 : legs.rawTotalMga,
  );

  return {
    ok: true,
    stakeValue,
    baseAmount,
    estimatedMga,
    displayCode,
  };
}

/**
 * Floor a stake expressed in micro display-units to the readable precision
 * used by the bot input (whole Ariary, cents for >=1, etc.).
 */
function floorStakeUnits(
  units: number,
  code: AnyCurrency,
): { value: number; text: string } {
  if (code === 'MGA') {
    const value = Math.max(0, Math.floor(units + 1e-9));
    return { value, text: String(value) };
  }
  const decimals = units >= 10_000 ? (units >= 1_000_000 ? 2 : 4) : 6;
  const tick = 10 ** (6 - decimals);
  const flooredUnits = Math.max(0, Math.floor(units / tick) * tick);
  const value = flooredUnits / 1_000_000;
  return { value, text: value.toFixed(decimals) };
}

/**
 * Compute the executable bot order from the user's configured starting stake
 * and the spendable quote-currency capacity derived from live balances.
 * If the configured stake exceeds capacity, it is reduced to the largest
 * amount the balance can fund — never below the pair minimum.
 */
export function planBotStakeWithBalance(input: {
  rawStake: string;
  site: SiteSettings | null;
  quotes: Record<AssetCode, PairQuote> | null;
  base: AnyCurrency;
  quote: AnyCurrency;
  walletCurrency: AnyCurrency;
  horizonSec?: number;
  strategy: BotStrategy;
  leverage?: number;
  side?: 'buy' | 'sell';
  /** Spendable quote-currency amount in micro-units (server balance capacity). */
  spendableQuoteMicro: bigint;
}): BotStakePlan {
  const side = input.side ?? 'buy';
  const marginMode = input.strategy === 'margin';
  const leverage = input.leverage ?? DEFAULT_BOT_LEVERAGE;
  const maxLeverage = Math.max(1, Math.floor(input.site?.maxLeverage ?? 1));
  const leverageFactor = marginMode
    ? Math.min(Math.max(2, maxLeverage), Math.max(2, Math.floor(leverage) || 2))
    : 1;
  const minInfo = computeBotMinimum(
    input.site,
    input.quotes,
    input.base,
    input.quote,
    input.walletCurrency,
    input.strategy,
    leverage,
  );
  const displayCode = minInfo.displayCode;
  const spendable =
    input.spendableQuoteMicro > BigInt(0) ? input.spendableQuoteMicro : BigInt(0);
  const spendableQuote = Number(spendable) / 1_000_000;
  const displayRate = botDisplayToQuoteRate(input.quotes, displayCode, input.quote);
  // Convert the fundable quote capacity back to the display currency for a
  // clear "available balance" message. A tiny tolerance offsets quote-micro
  // flooring so an exact balance is not shown 1 unit short.
  const rawAvailableUnits =
    displayRate > 0
      ? (spendableQuote / displayRate) * (displayCode === 'MGA' ? 1 : 1_000_000)
      : 0;
  const availableStakeDisplay = floorStakeUnits(
    Math.max(0, rawAvailableUnits + 0.01),
    displayCode,
  ).value;

  const invalid = (error: string, maxStakeDisplay = 0): BotStakePlan => ({
    ok: false,
    reason: 'invalid',
    error,
    displayCode,
    spendableQuote,
    availableStakeDisplay,
    maxStakeDisplay,
    minimumStakeDisplay: minInfo.minStakeDisplay,
  });

  if (!marginMode && side === 'sell') {
    return invalid('Vente Spot non prise en charge par le bot.');
  }

  const baseValidation = validateBotStake(
    input.rawStake,
    input.site,
    input.quotes,
    input.base,
    input.quote,
    input.walletCurrency,
    input.horizonSec,
    input.strategy,
    leverage,
    side,
  );
  if (!baseValidation.ok) return invalid(baseValidation.error);

  const rates = getOrderRates(input.quotes, input.base, input.quote, side);
  if (!rates || !(rates.rateMicro > 0) || !(displayRate > 0) || !minInfo.ready) {
    return invalid('Cours indisponible, réessayez dans un instant.');
  }
  const entryPrice = rates.rateMicro / 1_000_000;
  const orderStrategy: OrderStrategy = marginMode ? 'margin' : 'spot';
  const microFactor = displayCode === 'MGA' ? 1 : 1_000_000;

  const costFor = (
    stakeValue: number,
  ): { baseAmount: number; neededMicro: bigint } | null => {
    if (!Number.isFinite(stakeValue) || stakeValue <= 0) return null;
    const stakeQuote = stakeValue * displayRate;
    const baseAmount = marginMode
      ? (stakeQuote * leverageFactor) / entryPrice
      : stakeQuote / entryPrice;
    const baseMicro = toOrderBaseMicro(baseAmount, input.base);
    if (baseMicro <= BigInt(0)) return null;
    const legs = orderLegsForBaseMicro(
      baseMicro,
      rates,
      input.quote,
      side,
      orderStrategy,
      leverageFactor,
    );
    const neededMicro = marginMode
      ? legs.marginMicro ?? BigInt(0)
      : legs.quoteMicro;
    return { baseAmount, neededMicro };
  };

  const requested = baseValidation.stakeValue;
  const requestedCost = costFor(requested);
  if (requestedCost && requestedCost.neededMicro <= spendable) {
    return {
      ok: true,
      adapted: false,
      stakeValue: requested,
      baseAmount: baseValidation.baseAmount,
      estimatedMga: baseValidation.estimatedMga,
      neededQuote: Number(requestedCost.neededMicro) / 1_000_000,
      spendableQuote,
      availableStakeDisplay,
      maxStakeDisplay: requested,
      minimumStakeDisplay: minInfo.minStakeDisplay,
      displayCode,
    };
  }

  // Configured stake exceeds the balance: find the largest affordable stake
  // in display-currency micro-units (monotonic quote cost), then floor it to
  // the readable precision used by the bot input.
  const requestedUnits = Math.ceil(requested * microFactor);
  let lo = 0;
  let hi = Math.max(1, requestedUnits);
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const stakeValue = displayCode === 'MGA' ? mid : mid / 1_000_000;
    const cost = costFor(stakeValue);
    if (cost && cost.neededMicro <= spendable) lo = mid;
    else hi = mid;
  }
  const floored = floorStakeUnits(lo, displayCode);
  const affordableValue = floored.value;
  const belowMinimum = (): BotStakePlan => ({
    ok: false,
    reason: 'below_minimum',
    error: minimumErrorText(minInfo),
    displayCode,
    spendableQuote,
    availableStakeDisplay,
    maxStakeDisplay: affordableValue,
    minimumStakeDisplay: minInfo.minStakeDisplay,
  });
  if (affordableValue <= 0 || affordableValue + 1e-9 < minInfo.minStakeDisplay) {
    return belowMinimum();
  }

  const effectiveValidation = validateBotStake(
    floored.text,
    input.site,
    input.quotes,
    input.base,
    input.quote,
    input.walletCurrency,
    input.horizonSec,
    input.strategy,
    leverage,
    side,
  );
  if (!effectiveValidation.ok) {
    if (affordableValue + 1e-9 < minInfo.minStakeDisplay) return belowMinimum();
    return invalid(effectiveValidation.error, affordableValue);
  }
  const effectiveCost = costFor(effectiveValidation.stakeValue);
  if (!effectiveCost || effectiveCost.neededMicro > spendable) {
    return belowMinimum();
  }
  return {
    ok: true,
    adapted: true,
    stakeValue: effectiveValidation.stakeValue,
    baseAmount: effectiveValidation.baseAmount,
    estimatedMga: effectiveValidation.estimatedMga,
    neededQuote: Number(effectiveCost.neededMicro) / 1_000_000,
    spendableQuote,
    availableStakeDisplay,
    maxStakeDisplay: affordableValue,
    minimumStakeDisplay: minInfo.minStakeDisplay,
    displayCode,
  };
}
