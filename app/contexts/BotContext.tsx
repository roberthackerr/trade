'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLanguage } from './LanguageContext';
import { useMarket } from './MarketContext';
import { useNotifications } from './NotificationContext';
import { API_BASE_PATH, type AssetCode, type PairQuote } from '../lib/fx';
import {
  ALL_CATALOG_PAIRS,
  fromMga,
  isAnyCurrency,
  mgaRateOf,
  pairRate,
  type AnyCurrency,
} from '../lib/pairs';
import {
  getOrderRates,
  minimumOrderBaseMicro,
  orderLegsForBaseMicro,
  orderPassesMinimum,
  toOrderBaseMicro,
  type OrderQuotes,
  type OrderSide,
  type OrderStrategy,
} from '../lib/order-math';
import {
  DEFAULT_MIN_BASE_MICRO,
  DEFAULT_POSITION_DURATIONS,
  durationShortLabel,
  isPairDisabled,
  minTotalMgaForPair,
  pairKey,
  type SiteSettings,
  type TradeStrategy,
} from '../lib/site-shared';

export type BotStrategy = 'auto' | TradeStrategy;

export type BotLogKind = 'trade' | 'info' | 'error';
export type BotLog = { id: string; at: number; kind: BotLogKind; text: string };
export type BotLastSignal = {
  at: number;
  direction: 'up' | 'down' | 'neutral';
  confidence: number;
  action: 'buy' | 'sell' | 'wait';
  predictedChangePct: number;
  price: number;
  strategy?: TradeStrategy;
  leverage?: number | null;
  durationSec?: number | null;
};
export type BotState = {
  active: boolean;
  base: AnyCurrency;
  quote: AnyCurrency;
  horizonSec: number;
  /** 'auto' lets the AI pick Spot or Margin (Long/Short); otherwise forces it. */
  strategy: BotStrategy;
  /** Margin leverage chosen in the bot settings (2..maxLeverage); unused in Spot. */
  leverage: number;
  stake: string;
  threshold: number;
  maxTrades: number;
  tradesCount: number;
  logs: BotLog[];
  lastSignal: BotLastSignal | null;
  status: string;
  lastRunAt: number | null;
};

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

type BotPatch = Partial<
  Pick<
    BotState,
    'base' | 'quote' | 'horizonSec' | 'strategy' | 'leverage' | 'stake' | 'threshold' | 'maxTrades'
  >
>;

type BotContextValue = {
  bot: BotState;
  hydrated: boolean;
  site: SiteSettings | null;
  siteLoaded: boolean;
  analyzing: boolean;
  nextRunAt: number | null;
  minInfo: BotMinimumInfo;
  stakeValidation: BotStakeValidation;
  /** Effective Margin leverage for the bot (clamped to the admin maximum). */
  botLeverage: number;
  refreshSite: () => Promise<SiteSettings | null>;
  updateConfig: (patch: BotPatch) => void;
  start: () => Promise<boolean>;
  stop: () => void;
  runNow: () => void;
  resetSession: () => void;
  clearLogs: () => void;
};

/** Pairs configured on the site; anything else is treated as non-existent. */
const CATALOG_PAIR_KEYS = new Set(
  ALL_CATALOG_PAIRS.map((pr) => pairKey(pr.base, pr.quote)),
);

const STORAGE_KEY = 'nrbtrade-bot-v1';
const BOT_INTERVAL_MS = 30_000;
const THRESHOLDS = [50, 60, 70, 80, 90, 95];
const MAX_TRADES = [1, 3, 5, 10, 20, 50];
/** Default Margin leverage for bot orders; AI never chooses leverage. */
const DEFAULT_BOT_LEVERAGE = 2;

/** Clamp a bot leverage setting to [2, maxLeverage]; 2 when Margin is disabled. */
function clampBotLeverage(raw: unknown, maxLeverage: number): number {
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
      error: 'Conversion de la mise impossible pour cette paire.',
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
 * Pick the duration used for the trade: honor the user's configured horizon
 * when it is allowed for the resolved strategy, otherwise fall back to the
 * AI recommendation (if allowed) or the first admin-approved duration.
 */
function pickBotDuration(
  preferred: number,
  allowed: number[],
  recommended: number | null,
  strategy: TradeStrategy,
): number {
  if (strategy === 'margin') {
    const positive = allowed.filter((sec) => sec > 0);
    if (positive.length === 0) return 0;
    if (preferred > 0 && positive.includes(preferred)) return preferred;
    if (recommended !== null && recommended > 0 && positive.includes(recommended)) {
      return recommended;
    }
    return positive[0];
  }
  if (allowed.length === 0) return preferred;
  if (preferred > 0 && allowed.includes(preferred)) return preferred;
  if (preferred === 0) return 0;
  if (recommended === 0) return 0;
  if (recommended !== null && recommended > 0 && allowed.includes(recommended)) {
    return recommended;
  }
  return allowed[0] ?? preferred;
}

const BotContext = createContext<BotContextValue | null>(null);

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function makeLog(kind: BotLogKind, text: string): BotLog {
  return { id: newId(), at: Date.now(), kind, text };
}

function appendLog(logs: BotLog[], entry: BotLog): BotLog[] {
  return [entry, ...logs].slice(0, 30);
}

export function BotProvider({ children }: { children: ReactNode }) {
  const { t, tf, language } = useLanguage();
  const { quotes, walletCurrency, pairBase, pairQuote } = useMarket();
  const { pushToast } = useNotifications();

  const [hydrated, setHydrated] = useState(false);
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [siteLoaded, setSiteLoaded] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [nextRunAt, setNextRunAt] = useState<number | null>(null);
  const [bot, setBot] = useState<BotState>(() => ({
    active: false,
    base: pairBase,
    quote: pairQuote,
    horizonSec: DEFAULT_POSITION_DURATIONS[0],
    strategy: 'auto',
    leverage: DEFAULT_BOT_LEVERAGE,
    stake: '',
    threshold: 70,
    maxTrades: 20,
    tradesCount: 0,
    logs: [],
    lastSignal: null,
    status: '',
    lastRunAt: null,
  }));

  const refreshSite = useCallback(async (): Promise<SiteSettings | null> => {
    try {
      const response = await fetch(`${API_BASE_PATH}/api/site`, { cache: 'no-store' });
      if (!response.ok) return null;
      const data = (await response.json()) as { site?: SiteSettings };
      if (data.site && typeof data.site === 'object') {
        setSite(data.site);
        setSiteLoaded(true);
        return data.site;
      }
    } catch {
      // Keep last known settings on transient network error.
    } finally {
      setSiteLoaded(true);
    }
    return null;
  }, []);

  useEffect(() => {
    void refreshSite();
    const onSiteChanged = () => void refreshSite();
    const onFocus = () => void refreshSite();
    window.addEventListener('arx-site-changed', onSiteChanged);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('arx-site-changed', onSiteChanged);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshSite]);

  useEffect(() => {
    let loaded: Partial<BotState> | null = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) loaded = JSON.parse(raw) as Partial<BotState>;
    } catch {
      loaded = null;
    }
    if (loaded && typeof loaded === 'object') {
      setBot((prev) => {
        const nextBase = isAnyCurrency(loaded?.base) ? (loaded!.base as AnyCurrency) : prev.base;
        let nextQuote = isAnyCurrency(loaded?.quote) ? (loaded!.quote as AnyCurrency) : prev.quote;
        if (nextBase === nextQuote) {
          nextQuote = nextBase === 'USD' ? 'MGA' : 'USD';
        }
        return {
          ...prev,
          active: loaded?.active === true,
          base: nextBase,
          quote: nextQuote,
          horizonSec:
            typeof loaded?.horizonSec === 'number' &&
            Number.isSafeInteger(loaded.horizonSec) &&
            loaded.horizonSec > 0
              ? loaded.horizonSec
              : prev.horizonSec,
          strategy:
            loaded?.strategy === 'auto' ||
            loaded?.strategy === 'spot' ||
            loaded?.strategy === 'margin'
              ? loaded.strategy
              : prev.strategy,
          leverage:
            typeof loaded?.leverage === 'number' &&
            Number.isFinite(loaded.leverage) &&
            loaded.leverage >= 2
              ? Math.round(loaded.leverage)
              : prev.leverage,
          stake: typeof loaded?.stake === 'string' ? loaded.stake : prev.stake,
          threshold: THRESHOLDS.includes(Number(loaded?.threshold))
            ? Number(loaded?.threshold)
            : prev.threshold,
          maxTrades: MAX_TRADES.includes(Number(loaded?.maxTrades))
            ? Number(loaded?.maxTrades)
            : prev.maxTrades,
          tradesCount:
            typeof loaded?.tradesCount === 'number' && Number.isFinite(loaded.tradesCount)
              ? Math.max(0, Math.floor(loaded.tradesCount))
              : 0,
          logs: Array.isArray(loaded?.logs)
            ? (loaded!.logs as BotLog[])
                .filter(
                  (log) =>
                    log &&
                    typeof log === 'object' &&
                    typeof log.text === 'string' &&
                    typeof log.at === 'number' &&
                    (log.kind === 'trade' || log.kind === 'info' || log.kind === 'error'),
                )
                .slice(0, 30)
            : [],
          lastSignal:
            loaded?.lastSignal && typeof loaded.lastSignal === 'object'
              ? (loaded.lastSignal as BotLastSignal)
              : null,
          status: typeof loaded?.status === 'string' ? loaded.status : '',
          lastRunAt: typeof loaded?.lastRunAt === 'number' ? loaded.lastRunAt : null,
        };
      });
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...bot, logs: bot.logs.slice(0, 20) }),
      );
    } catch {
      // Persistence is best-effort.
    }
  }, [bot, hydrated]);

  const maxLeverage = Math.max(1, Math.floor(site?.maxLeverage ?? 1));
  const marginAvailable = maxLeverage >= 2;
  const botLeverage = marginAvailable
    ? clampBotLeverage(bot.leverage, maxLeverage)
    : DEFAULT_BOT_LEVERAGE;

  const minInfo = useMemo(
    () =>
      computeBotMinimum(
        site,
        quotes,
        bot.base,
        bot.quote,
        walletCurrency,
        bot.strategy,
        botLeverage,
      ),
    [site, quotes, bot.base, bot.quote, walletCurrency, bot.strategy, botLeverage],
  );

  const stakeValidation = useMemo(
    () =>
      validateBotStake(
        bot.stake,
        site,
        quotes,
        bot.base,
        bot.quote,
        walletCurrency,
        bot.horizonSec,
        bot.strategy,
        botLeverage,
      ),
    [
      bot.stake,
      site,
      quotes,
      bot.base,
      bot.quote,
      walletCurrency,
      bot.horizonSec,
      bot.strategy,
      botLeverage,
    ],
  );

  const ctxRef = useRef({ bot, quotes, walletCurrency, language, site });
  ctxRef.current = { bot, quotes, walletCurrency, language, site };

  const updateConfig = useCallback((patch: BotPatch) => {
    setBot((prev) => {
      const next = { ...prev, ...patch };
      if (next.base === next.quote) {
        if (patch.base !== undefined && patch.quote === undefined) {
          next.quote = prev.base;
        } else if (patch.quote !== undefined && patch.base === undefined) {
          next.base = prev.quote;
        } else {
          next.quote = next.base === 'USD' ? 'MGA' : 'USD';
        }
      }
      return next;
    });
  }, []);

  // Default the stake to the pair's accepted minimum: on first load when the
  // saved value is missing/below minimum, and whenever the pair, strategy or
  // display currency changes (while stopped).
  const autoStakeKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hydrated || !siteLoaded || !minInfo.ready) return;
    const key = `${bot.base}/${bot.quote}|${bot.strategy}|${bot.strategy === 'margin' ? botLeverage : 1}|${minInfo.displayCode}`;
    const previousKey = autoStakeKeyRef.current;
    autoStakeKeyRef.current = key;
    if (bot.active) return;
    const parsed = parseBotStake(bot.stake);
    const belowMin = !Number.isFinite(parsed) || parsed + 1e-9 < minInfo.minStakeDisplay;
    const empty = bot.stake.trim() === '';
    if (previousKey === null) {
      if (!empty && !belowMin) return;
    } else if (previousKey === key) {
      return;
    }
    const nextStake =
      minInfo.displayCode === 'MGA'
        ? String(Math.ceil(minInfo.minStakeDisplay))
        : minInfo.minStakeDisplay.toFixed(stakeDecimalsFor(minInfo.displayCode, minInfo.minStakeDisplay));
    updateConfig({ stake: nextStake });
  }, [
    hydrated,
    siteLoaded,
    minInfo,
    bot.base,
    bot.quote,
    bot.strategy,
    botLeverage,
    bot.stake,
    bot.active,
    updateConfig,
  ]);

  const start = useCallback(async (): Promise<boolean> => {
    const current = ctxRef.current.bot;
    if (current.active) return true;

    const freshSite = (await refreshSite()) ?? ctxRef.current.site;
    if (!freshSite) {
      const message = 'Impossible de vérifier le prix minimum administrateur. Réessayez.';
      setBot((prev) => ({
        ...prev,
        logs: appendLog(prev.logs, makeLog('error', message)),
      }));
      return false;
    }

    const latest = ctxRef.current.bot;
    const validation = validateBotStake(
      latest.stake,
      freshSite,
      ctxRef.current.quotes,
      latest.base,
      latest.quote,
      ctxRef.current.walletCurrency,
      latest.horizonSec,
      latest.strategy,
      clampBotLeverage(latest.leverage, Math.max(1, Math.floor(freshSite.maxLeverage))),
    );
    if (!validation.ok) {
      setBot((prev) => ({
        ...prev,
        logs: appendLog(prev.logs, makeLog('error', validation.error)),
      }));
      return false;
    }

    const strategyLabel =
      latest.strategy === 'margin'
        ? `${t('strategyMargin')} ${t('positionLong')}/${t('positionShort')}`
        : latest.strategy === 'spot'
          ? t('strategySpot')
          : t('strategyAuto');
    setBot((prev) => ({
      ...prev,
      active: true,
      tradesCount: prev.tradesCount >= prev.maxTrades ? 0 : prev.tradesCount,
      status: t('botStatusAnalyzing'),
      lastRunAt: null,
      logs: appendLog(
        prev.logs,
        makeLog(
          'info',
          tf('botLogStarted', {
            pair: `${prev.base}/${prev.quote}`,
            strategy: strategyLabel,
            duration: durationShortLabel(prev.horizonSec, ctxRef.current.language),
            threshold: prev.threshold,
          }),
        ),
      ),
    }));
    return true;
  }, [refreshSite, t, tf]);

  const stop = useCallback(() => {
    if (!ctxRef.current.bot.active) return;
    setBot((prev) => ({
      ...prev,
      active: false,
      status: '',
      logs: appendLog(prev.logs, makeLog('info', t('botLogStopped'))),
    }));
  }, [t]);

  const resetSession = useCallback(() => {
    setBot((prev) => ({
      ...prev,
      active: false,
      tradesCount: 0,
      logs: [],
      lastSignal: null,
      status: '',
      lastRunAt: null,
    }));
  }, []);

  const clearLogs = useCallback(() => {
    setBot((prev) => ({ ...prev, logs: [] }));
  }, []);

  const busyRef = useRef(false);

  const tick = useCallback(async () => {
    if (busyRef.current) return;
    const { bot: cfg, quotes: liveQuotes, walletCurrency: walletCode, language: lang } =
      ctxRef.current;
    if (!cfg.active) return;
    busyRef.current = true;
    setAnalyzing(true);
    setNextRunAt(Date.now() + BOT_INTERVAL_MS);
    setBot((prev) => (prev.active ? { ...prev, status: t('botStatusAnalyzing') } : prev));
    let transientFailure = false;
    try {
      // Strictly re-check the latest admin minimums before analyzing.
      const preSite = (await refreshSite()) ?? ctxRef.current.site;
      if (!ctxRef.current.bot.active) return;
      if (!preSite) {
        transientFailure = true;
        throw new Error('Impossible de vérifier le prix minimum administrateur.');
      }
      const preLeverage = clampBotLeverage(cfg.leverage, preSite.maxLeverage);
      const preCheck = validateBotStake(
        cfg.stake,
        preSite,
        liveQuotes,
        cfg.base,
        cfg.quote,
        walletCode,
        cfg.horizonSec,
        cfg.strategy,
        preLeverage,
      );
      if (!preCheck.ok) {
        throw new Error(preCheck.error);
      }

      let response: Response;
      try {
        response = await fetch(`${API_BASE_PATH}/api/ai/predict`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            base: cfg.base,
            quote: cfg.quote,
            horizonSec: cfg.horizonSec,
            strategy: cfg.strategy === 'auto' ? undefined : cfg.strategy,
            language: lang,
          }),
          cache: 'no-store',
        });
      } catch (networkError) {
        transientFailure = true;
        throw networkError instanceof Error
          ? new Error(`Réseau IA indisponible : ${networkError.message}`)
          : new Error('Réseau IA indisponible.');
      }
      const raw = await response.text();
      type PredictionPayload = {
        prediction?: {
          direction: 'up' | 'down' | 'neutral';
          confidence: number;
          action: 'buy' | 'sell' | 'wait';
          predictedChangePct: number;
          price: number;
          strategy?: 'spot' | 'margin';
          recommendedDurationSec?: number | null;
        };
        error?: string;
      };
      let data: PredictionPayload | null = null;
      try {
        data = JSON.parse(raw) as PredictionPayload;
      } catch {
        data = null;
      }

      if (response.status === 402) {
        setBot((prev) => ({
          ...prev,
          active: false,
          status: '',
          logs: appendLog(prev.logs, makeLog('error', t('botLogNoAccess'))),
        }));
        return;
      }
      if (response.status === 429) {
        setBot((prev) => ({ ...prev, status: t('botLogRateLimited') }));
        return;
      }
      if (!response.ok || !data?.prediction) {
        if (response.status >= 500 || response.status === 408) transientFailure = true;
        throw new Error(data?.error ?? `HTTP ${response.status}`);
      }
      if (!ctxRef.current.bot.active) return;
      const pred = data.prediction;

      // Resolve the trade plan: Spot or Margin (Long on buy, Short on sell).
      const maxLeverage = Math.max(1, Math.floor(preSite.maxLeverage));
      let resolvedStrategy: TradeStrategy =
        cfg.strategy === 'margin'
          ? 'margin'
          : cfg.strategy === 'spot'
            ? 'spot'
            : pred.strategy === 'margin'
              ? 'margin'
              : 'spot';
      if (resolvedStrategy === 'margin' && maxLeverage < 2) {
        if (cfg.strategy === 'margin') {
          throw new Error(t('botMarginDisabled'));
        }
        resolvedStrategy = 'spot';
      }
      // Auto mode: the bot cannot execute a Spot sell, so promote an
      // actionable bearish signal to a Margin Short when leverage is available.
      if (
        cfg.strategy === 'auto' &&
        resolvedStrategy === 'spot' &&
        pred.action === 'sell' &&
        maxLeverage >= 2
      ) {
        resolvedStrategy = 'margin';
      }
      const tradeSide: 'buy' | 'sell' = pred.action === 'sell' ? 'sell' : 'buy';
      const resolvedLeverage =
        resolvedStrategy === 'margin' ? preLeverage : null;
      const allowedDurations =
        resolvedStrategy === 'margin'
          ? preSite.marginDurations.filter((sec) => sec > 0)
          : preSite.positionDurations;
      const recommendedDuration =
        typeof pred.recommendedDurationSec === 'number' &&
        Number.isFinite(pred.recommendedDurationSec)
          ? Math.round(pred.recommendedDurationSec)
          : null;
      const resolvedDuration = pickBotDuration(
        cfg.horizonSec,
        allowedDurations,
        recommendedDuration,
        resolvedStrategy,
      );
      if (resolvedStrategy === 'margin' && resolvedDuration <= 0) {
        throw new Error(t('botNoMarginDuration'));
      }

      const actionable =
        (pred.action === 'buy' || pred.action === 'sell') &&
        pred.confidence >= cfg.threshold &&
        // Spot can only buy: a bearish Spot signal is skipped (no shorting in Spot).
        (resolvedStrategy === 'margin' || pred.action === 'buy');
      const lastSignal: BotLastSignal = {
        at: Date.now(),
        direction: pred.direction,
        confidence: pred.confidence,
        action: pred.action,
        predictedChangePct: pred.predictedChangePct,
        price: pred.price,
        strategy: resolvedStrategy,
        leverage: resolvedLeverage,
        durationSec: resolvedDuration,
      };
      setBot((prev) => ({ ...prev, lastSignal, lastRunAt: Date.now() }));

      if (!actionable) {
        const directionLabel =
          pred.direction === 'up'
            ? t('aiDirectionUp')
            : pred.direction === 'down'
              ? t('aiDirectionDown')
              : t('aiDirectionNeutral');
        setBot((prev) => ({
          ...prev,
          status: tf('botStatusWaitingSignal', {
            direction: directionLabel,
            confidence: pred.confidence,
          }),
        }));
        return;
      }

      // Re-fetch site settings right before placing the trade so even an admin
      // change made during AI analysis is strictly respected.
      const tradeSite = (await refreshSite()) ?? preSite;
      const latestQuotes = ctxRef.current.quotes;
      const latestWallet = ctxRef.current.walletCurrency;
      const latestCfg = ctxRef.current.bot;
      if (!latestCfg.active) return;

      // Re-resolve strategy constraints if the admin changed leverage/settings mid-analysis.
      if (resolvedStrategy === 'margin' && Math.max(1, Math.floor(tradeSite.maxLeverage)) < 2) {
        throw new Error(t('botMarginDisabled'));
      }
      const finalLeverage =
        resolvedStrategy === 'margin'
          ? clampBotLeverage(latestCfg.leverage, tradeSite.maxLeverage)
          : 1;
      const finalAllowedDurations =
        resolvedStrategy === 'margin'
          ? tradeSite.marginDurations.filter((sec) => sec > 0)
          : tradeSite.positionDurations;
      let finalDuration = resolvedDuration;
      if (finalDuration > 0 && finalAllowedDurations.length > 0 && !finalAllowedDurations.includes(finalDuration)) {
        finalDuration = finalAllowedDurations[0] ?? 0;
      }
      if (resolvedStrategy === 'margin' && finalDuration <= 0) {
        throw new Error(t('botNoMarginDuration'));
      }

      const finalCheck = validateBotStake(
        latestCfg.stake,
        tradeSite,
        latestQuotes,
        latestCfg.base,
        latestCfg.quote,
        latestWallet,
        finalDuration,
        resolvedStrategy,
        finalLeverage,
        tradeSide,
      );
      if (!finalCheck.ok) {
        throw new Error(finalCheck.error);
      }

      const tradeResponse = await fetch(`${API_BASE_PATH}/api/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base: latestCfg.base,
          quote: latestCfg.quote,
          side: tradeSide,
          strategy: resolvedStrategy,
          amount: finalCheck.baseAmount,
          durationSec: finalDuration,
          ...(resolvedStrategy === 'margin' ? { leverage: finalLeverage } : {}),
        }),
        cache: 'no-store',
      });
      const tradeRaw = await tradeResponse.text();
      let tradeData: { error?: string } | null = null;
      try {
        tradeData = JSON.parse(tradeRaw) as { error?: string };
      } catch {
        tradeData = null;
      }
      if (!tradeResponse.ok) {
        throw new Error(tradeData?.error ?? `HTTP ${tradeResponse.status}`);
      }

      const sideLabel = tradeSide === 'sell' ? t('aiActionSell') : t('aiActionBuy');
      const strategyLabel =
        resolvedStrategy === 'margin'
          ? `${t('strategyMargin')} ${tradeSide === 'sell' ? t('positionShort') : t('positionLong')}`
          : t('strategySpot');
      const leverageLabel = resolvedStrategy === 'margin' ? ` ${finalLeverage}x` : '';
      const durationLabel =
        finalDuration > 0 ? durationShortLabel(finalDuration, lang) : t('durationNone');
      const tradeText = tf('botLogTrade', {
        pair: `${latestCfg.base}/${latestCfg.quote}`,
        side: sideLabel,
        strategy: strategyLabel,
        leverage: leverageLabel,
        stake: finalCheck.stakeValue,
        currency: finalCheck.displayCode,
        duration: durationLabel,
        confidence: pred.confidence,
      });
      const nextCount = ctxRef.current.bot.tradesCount + 1;
      const reachedMax = nextCount >= latestCfg.maxTrades;
      setBot((prev) => ({
        ...prev,
        lastSignal: {
          ...lastSignal,
          leverage: resolvedStrategy === 'margin' ? finalLeverage : null,
        },
        lastRunAt: Date.now(),
        tradesCount: nextCount,
        active: reachedMax ? false : prev.active,
        status: reachedMax ? '' : t('botStatusWaiting'),
        logs: appendLog(
          reachedMax
            ? appendLog(prev.logs, makeLog('trade', tradeText))
            : prev.logs,
          reachedMax
            ? makeLog('info', tf('botLogMaxTrades', { max: latestCfg.maxTrades }))
            : makeLog('trade', tradeText),
        ),
      }));
      pushToast({
        variant: 'success',
        title: t('botTitle'),
        body: tradeText,
      });
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Erreur';
      const transient =
        transientFailure || cause instanceof TypeError || /^HTTP 5\d\d/.test(message);
      if (transient && ctxRef.current.bot.active) {
        // Temporary outage: keep the bot armed and retry on the next cycle
        // instead of stopping it silently until the user comes back.
        setBot((prev) => ({
          ...prev,
          status: t('botStatusRetrying'),
          logs: appendLog(
            prev.logs,
            makeLog('error', tf('botLogRetry', { message })),
          ),
        }));
        return;
      }
      setBot((prev) => ({
        ...prev,
        active: false,
        status: '',
        logs: appendLog(prev.logs, makeLog('error', tf('botLogError', { message }))),
      }));
      pushToast({
        variant: 'error',
        title: t('botTitle'),
        body: message,
      });
    } finally {
      busyRef.current = false;
      setAnalyzing(false);
    }
  }, [pushToast, refreshSite, t, tf]);

  const tickRef = useRef(tick);
  tickRef.current = tick;

  const runNow = useCallback(() => {
    if (!ctxRef.current.bot.active) return;
    setNextRunAt(Date.now() + BOT_INTERVAL_MS);
    void tickRef.current();
  }, []);

  useEffect(() => {
    if (!hydrated || !bot.active) {
      setNextRunAt(null);
      return;
    }
    setNextRunAt(Date.now() + BOT_INTERVAL_MS);
    void tickRef.current();
    const id = window.setInterval(() => {
      setNextRunAt(Date.now() + BOT_INTERVAL_MS);
      void tickRef.current();
    }, BOT_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [hydrated, bot.active]);

  // If the admin disables trading, disables the pair, or raises the minimum
  // while the bot is active, stop it immediately and inform the user.
  useEffect(() => {
    if (!hydrated || !siteLoaded || !site || !bot.active) return;
    if (minInfo.tradingDisabled || minInfo.pairDisabled || !stakeValidation.ok) {
      const reason = stakeValidation.ok
        ? minInfo.tradingDisabled
          ? 'Le trading est temporairement suspendu par l’administrateur.'
          : `La paire ${bot.base}/${bot.quote} est désactivée par l’administrateur.`
        : stakeValidation.error;
      setBot((prev) => ({
        ...prev,
        active: false,
        status: '',
        logs: appendLog(prev.logs, makeLog('error', `Bot arrêté : ${reason}`)),
      }));
      pushToast({
        variant: 'error',
        title: t('botTitle'),
        body: reason,
      });
    }
  }, [
    hydrated,
    siteLoaded,
    site,
    bot.active,
    bot.base,
    bot.quote,
    minInfo.tradingDisabled,
    minInfo.pairDisabled,
    stakeValidation,
    pushToast,
    t,
  ]);

  return (
    <BotContext.Provider
      value={{
        bot,
        hydrated,
        site,
        siteLoaded,
        analyzing,
        nextRunAt,
        minInfo,
        stakeValidation,
        botLeverage,
        refreshSite,
        updateConfig,
        start,
        stop,
        runNow,
        resetSession,
        clearLogs,
      }}
    >
      {children}
    </BotContext.Provider>
  );
}

export function useBot() {
  const ctx = useContext(BotContext);
  if (!ctx) throw new Error('useBot must be used within BotProvider');
  return ctx;
}
