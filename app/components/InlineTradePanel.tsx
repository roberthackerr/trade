'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import { useNotifications } from '../contexts/NotificationContext';
import { API_BASE_PATH, formatNumber, type AssetCode, type PairQuote } from '../lib/fx';
import { fromMga, mgaRateOf, pairDecimals, pairRate, type AnyCurrency } from '../lib/pairs';
import {
  minimumOrderBaseMicro,
  toOrderBaseMicro,
  type OrderStrategy,
} from '../lib/order-math';
import {
  DEFAULT_MARGIN_DURATIONS,
  DEFAULT_MIN_BASE_MICRO,
  durationShortLabel,
  isPairDisabled,
  marginLeverageOptions,
  minTotalMgaForPair,
  type SiteSettings,
  type TradeStrategy,
} from '../lib/site-shared';

interface Holding {
  currency: AnyCurrency;
  amountMicro: number;
  amount: number;
  avgRateMga: number | null;
}

interface TradeView {
  id: string;
  base: AnyCurrency;
  quote: AnyCurrency;
  strategy?: TradeStrategy;
  side: 'buy' | 'sell';
  amount: number;
  quoteAmount: number;
  rate: number;
  totalMga: number;
  createdAt: number;
  expiresAt: number | null;
  expiryStatus: 'open' | 'closed' | 'cancelled' | null;
  closedAt: number | null;
  closeRate: number | null;
}

interface LeveragePositionView {
  id: string;
  base: AnyCurrency;
  quote: AnyCurrency;
  strategy?: TradeStrategy;
  side?: 'long' | 'short';
  amount: number;
  entryRate: number;
  notionalQuote: number;
  marginQuote: number;
  leverage: number;
  totalMga: number;
  openedAt: number;
  expiresAt: number | null;
  status: 'open' | 'closed' | 'liquidated' | 'cancelled';
  closedAt: number | null;
  closeRate: number | null;
  closeReason: string | null;
}

interface PortfolioPayload {
  balances?: Record<string, number>;
  holdings?: Holding[];
  trades?: TradeView[];
  leveragePositions?: LeveragePositionView[];
  demo?: boolean;
  site?: SiteSettings;
  durations?: number[];
  marginDurations?: number[];
}

export interface InlineTradePanelProps {
  base: AnyCurrency;
  quote: AnyCurrency;
  quotes: Record<AssetCode, PairQuote> | null;
  signedIn: boolean | null;
  liveMid?: number;
  liveBid?: number;
  liveAsk?: number;
  liveDir?: 'up' | 'down' | 'flat';
}

const FALLBACK_DURATIONS = [15, 60, 300, 900, 3_600, 86_400, 604_800, 2_592_000];
const FALLBACK_MARGIN_DURATIONS = [...DEFAULT_MARGIN_DURATIONS];
const AI_QUICK_HORIZONS = [
  15, 60, 300, 900, 3_600, 14_400, 43_200, 86_400, 259_200, 604_800,
] as const;

/**
 * Snap a requested duration to the closest admin-allowed one instead of
 * silently dropping it (0 = open-ended, Spot only; Margin always > 0).
 * Returns null only when no duration is allowed at all.
 */
function snapDurationSec(sec: number, allowed: readonly number[], isMargin: boolean): number | null {
  if (!isMargin && sec === 0) return 0;
  const positives = allowed.filter((s) => s > 0);
  if (positives.length === 0) return null;
  if (!Number.isFinite(sec) || sec <= 0) return positives[0];
  let best = positives[0];
  let bestDiff = Infinity;
  for (const d of positives) {
    const diff = Math.abs(d - sec);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = d;
    }
  }
  return best;
}

async function readJson<T>(response: Response): Promise<T> {
  const raw = await response.text();
  let data: (T & { error?: string }) | null = null;
  try {
    data = JSON.parse(raw) as T & { error?: string };
  } catch {
    data = null;
  }
  if (!data) throw new Error(`Réponse serveur invalide (${response.status}).`);
  if (!response.ok) throw new Error(data.error ?? `Erreur HTTP ${response.status}`);
  return data;
}

function formatCountdown(totalSec: number, language: 'mg' | 'fr' | 'en'): string {
  if (totalSec <= 0) return '00:00';
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3_600);
  const minutes = Math.floor((totalSec % 3_600) / 60);
  const seconds = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    const dayUnit = language === 'en' ? 'd' : language === 'mg' ? 'and' : 'j';
    return `${days}${dayUnit} ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

function trimAmount(value: number, code: AnyCurrency): string {
  if (!(value > 0)) return '';
  if (code === 'MGA') return String(Math.floor(value));
  return String(Math.floor(value * 1_000_000) / 1_000_000);
}

/** Round an amount upward so a minimum-sized order is never rejected. */
function ceilAmount(value: number, code: AnyCurrency): string {
  if (!(value > 0) || !Number.isFinite(value)) return '';
  if (code === 'MGA') return String(Math.ceil(value - 1e-9));
  const factor = value >= 1 ? 100 : value >= 0.01 ? 10_000 : 1_000_000;
  return String(Math.ceil(value * factor - 1e-9) / factor);
}

/** Move an already rounded amount text to the next display step. */
function bumpAmountText(text: string, code: AnyCurrency): string {
  const value = Number(text.replace(',', '.').replace(/\s+/g, ''));
  if (!Number.isFinite(value) || value <= 0) return text;
  if (code === 'MGA') return String(Math.ceil(value - 1e-9) + 1);
  const factor = value >= 1 ? 100 : value >= 0.01 ? 10_000 : 1_000_000;
  return String(Math.ceil(value * factor - 1e-9 + 0.5) / factor);
}

/**
 * Modern Pocket-Option-inspired inline trading deck for /chart.
 * Zero popups/modals: configure duration, amount, and leverage right away,
 * see live profit/loss, and execute BUY or SELL in one tap.
 */
export default function InlineTradePanel({
  base,
  quote,
  quotes,
  signedIn,
  liveMid,
  liveBid,
  liveAsk,
  liveDir = 'flat',
}: InlineTradePanelProps) {
  const { t, language } = useLanguage();
  const { walletCurrency } = useMarket();
  const { pushToast } = useNotifications();

  const [balances, setBalances] = useState<Record<string, number>>({});
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [trades, setTrades] = useState<TradeView[]>([]);
  const [leveragePositions, setLeveragePositions] = useState<LeveragePositionView[]>([]);
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [durations, setDurations] = useState<number[]>(FALLBACK_DURATIONS);
  const [marginDurations, setMarginDurations] = useState<number[]>(FALLBACK_MARGIN_DURATIONS);
  const [strategy, setStrategy] = useState<TradeStrategy>('margin');
  const [demo, setDemo] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [busySide, setBusySide] = useState<'buy' | 'sell' | null>(null);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'err' } | null>(null);
  const [sellOpen, setSellOpen] = useState(false);
  const [sellInput, setSellInput] = useState('');
  const [sellUnit, setSellUnit] = useState<'base' | 'quote'>('base');
  const [sellError, setSellError] = useState('');

  const [amountInput, setAmountInput] = useState('');
  // 'quote' lets the user type e.g. 10 USD for BTC/USD; 'base' lets them type exact BTC.
  const [inputUnit, setInputUnit] = useState<'base' | 'quote'>('quote');
  const [durationSec, setDurationSec] = useState(15);
  const [leverage, setLeverage] = useState(100);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [aiQuickBusy, setAiQuickBusy] = useState(false);
  const [aiGlow, setAiGlow] = useState<'buy' | 'sell' | null>(null);
  const [aiQuickSignal, setAiQuickSignal] = useState<{
    action: 'buy' | 'sell';
    confidence: number;
  } | null>(null);

  const toastTimer = useRef<number | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiGlowTimerRef = useRef<number | null>(null);

  const activeDurations = strategy === 'margin' ? marginDurations : durations;

  // Keep the selected validity within the admin-configured list for the mode.
  // Margin never allows open-ended holding (0): fall back to 15 s when allowed.
  useEffect(() => {
    if (strategy === 'margin') {
      const positive = activeDurations.filter((sec) => sec > 0);
      if (!(durationSec > 0 && positive.includes(durationSec))) {
        setDurationSec(positive.includes(15) ? 15 : positive[0] ?? 15);
      }
    } else if (durationSec > 0 && !activeDurations.includes(durationSec)) {
      setDurationSec(activeDurations[0] ?? 0);
    }
  }, [activeDurations, durationSec, strategy]);

  const hasLoadedRef = useRef(false);
  const loadSeqRef = useRef(0);
  const amountTouchedRef = useRef(false);
  const seedKeyRef = useRef<string | null>(null);

  const notify = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    setToast({ text, kind });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 6500);
  }, []);

  const loadPortfolio = useCallback(async () => {
    if (!signedIn) return;
    const seq = ++loadSeqRef.current;
    try {
      const response = await fetch(`${API_BASE_PATH}/api/trade`, { cache: 'no-store' });
      if (!response.ok) return;
      const data = await readJson<PortfolioPayload>(response);
      if (seq !== loadSeqRef.current) return;
      hasLoadedRef.current = true;
      setDemo(data.demo === true);
      setBalances(data.balances ?? {});
      setHoldings(data.holdings ?? []);
      if (data.trades) setTrades(data.trades);
      if (data.leveragePositions) setLeveragePositions(data.leveragePositions);
      if (data.site) {
        setSite(data.site);
        const maxLev = Math.max(1, data.site.maxLeverage ?? 1);
        setLeverage((prev) =>
          maxLev >= 2 ? Math.min(Math.max(2, prev), maxLev) : 1,
        );
        if (maxLev < 2) setStrategy('spot');
      }
      if (Array.isArray(data.durations) && data.durations.length > 0) {
        setDurations(data.durations);
      }
      if (
        Array.isArray(data.marginDurations) &&
        data.marginDurations.length > 0
      ) {
        setMarginDurations(data.marginDurations);
      } else if (
        data.site &&
        Array.isArray(data.site.marginDurations) &&
        data.site.marginDurations.length > 0
      ) {
        setMarginDurations(data.site.marginDurations);
      }
      setLoaded(true);
    } catch {
      // Keep last known snapshot on transient failures.
    }
  }, [signedIn]);

  // Public site settings for guests too (so leverage/durations match admin).
  useEffect(() => {
    if (signedIn) return;
    let active = true;
    const loadSite = () => {
      fetch(`${API_BASE_PATH}/api/site`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((raw) => {
          const data = raw as { site?: SiteSettings } | null;
          if (active && data?.site) {
            setSite(data.site);
            if (Array.isArray(data.site.positionDurations) && data.site.positionDurations.length > 0) {
              setDurations(data.site.positionDurations);
            }
            if (Array.isArray(data.site.marginDurations) && data.site.marginDurations.length > 0) {
              setMarginDurations(data.site.marginDurations);
            }
            if (Math.max(1, data.site.maxLeverage ?? 1) < 2) {
              setStrategy('spot');
            }
          }
        })
        .catch(() => {});
    };
    loadSite();
    window.addEventListener('arx-site-changed', loadSite);
    return () => {
      active = false;
      window.removeEventListener('arx-site-changed', loadSite);
    };
  }, [signedIn]);

  const openLeverage = useMemo(
    () => leveragePositions.filter((pos) => pos.status === 'open'),
    [leveragePositions],
  );
  const openTimed = useMemo(
    () =>
      trades.filter(
        (trade) =>
          trade.side === 'buy' &&
          trade.expiryStatus === 'open' &&
          !!trade.expiresAt &&
          (balances[trade.base] ?? 0) > 0,
      ),
    [trades, balances],
  );
  const hasOpenAny = openLeverage.length > 0 || openTimed.length > 0;

  useEffect(() => {
    if (!signedIn) return;
    void loadPortfolio();
    const onFocus = () => void loadPortfolio();
    const onDemo = () => void loadPortfolio();
    const onSite = () => void loadPortfolio();
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadPortfolio();
    }, hasOpenAny ? 4000 : 12000);
    window.addEventListener('focus', onFocus);
    window.addEventListener('arx-demo-mode-changed', onDemo);
    window.addEventListener('arx-site-changed', onSite);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('arx-demo-mode-changed', onDemo);
      window.removeEventListener('arx-site-changed', onSite);
    };
  }, [signedIn, loadPortfolio, hasOpenAny]);

  useEffect(() => {
    if (!hasOpenAny) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const id = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [hasOpenAny]);

  // Reset default amount when switching pair
  useEffect(() => {
    amountTouchedRef.current = false;
    seedKeyRef.current = null;
  }, [base, quote]);

  // Pair pricing
  const pair = pairRate(quotes, base, quote);
  const mid = liveMid && liveMid > 0 ? liveMid : pair?.mid ?? 0;
  const bid = liveBid && liveBid > 0 ? liveBid : pair?.bid ?? mid;
  const ask = liveAsk && liveAsk > 0 ? liveAsk : pair?.ask ?? mid;
  const priceDecimals = pairDecimals(mid || ask || bid);

  const displayCode: AnyCurrency =
    walletCurrency === 'MGA' || mgaRateOf(quotes, walletCurrency) > 0
      ? walletCurrency
      : 'MGA';
  // Avoid duplicating the toggle button when displayCode === base (e.g. USD/MGA with USD wallet).
  const userUnitCode: AnyCurrency = displayCode !== base ? displayCode : quote;

  const rateMgaOf = (code: AnyCurrency, side: 'bid' | 'ask' = 'bid'): number => {
    if (code === 'MGA') return 1;
    const q = quotes?.[code as AssetCode];
    if (!q) return 0;
    return (side === 'bid' ? q.bidMga : q.askMga) ?? q.rateMga ?? 0;
  };

  const baseBalance = balances[base] ?? 0;
  const quoteBalance = balances[quote] ?? 0;
  const mgaBalance = balances.MGA ?? 0;
  const walletCashBalance = balances[displayCode] ?? 0;
  const quoteAskMga = rateMgaOf(quote, 'ask');
  const quoteMidMga = quote === 'MGA' ? 1 : quotes?.[quote as AssetCode]?.rateMga ?? quoteAskMga;

  // Effective quote buying power (mirrors server auto-funding)
  let effectiveQuoteBalance = quoteBalance;
  if (displayCode !== 'MGA' && displayCode !== quote && walletCashBalance > 0) {
    const rateToQuote = pairRate(quotes, displayCode, quote)?.bid ?? 0;
    if (rateToQuote > 0) effectiveQuoteBalance += walletCashBalance * rateToQuote * 0.995;
  }
  if (quote !== 'MGA' && quoteAskMga > 0) {
    effectiveQuoteBalance += (mgaBalance * 0.995) / quoteAskMga;
  }
  const cashAvailableMga =
    mgaBalance +
    (displayCode === 'MGA' ? 0 : walletCashBalance * (rateMgaOf(displayCode, 'bid') || mgaRateOf(quotes, displayCode)));

  const tradingEnabled = site?.tradingEnabled !== false;
  const pairDisabled = isPairDisabled(site, base, quote);
  const maxLeverage = Math.max(1, site?.maxLeverage ?? 1);
  const marginAvailable = maxLeverage >= 2;
  const allowedLeverages = useMemo(
    () => marginLeverageOptions(maxLeverage),
    [maxLeverage],
  );
  const isMarginMode = strategy === 'margin' && marginAvailable;
  const activeLeverage = isMarginMode
    ? Math.min(Math.max(2, leverage), maxLeverage)
    : 1;
  const orderStrategy: OrderStrategy = isMarginMode ? 'margin' : 'spot';

  const pairMinMga = minTotalMgaForPair(site, base, quote);
  const isPairMinOverride =
    typeof site?.pairMinMga?.[`${base.toUpperCase()}/${quote.toUpperCase()}`] === 'number';
  const minBaseMicroSetting = site?.minBaseMicro ?? DEFAULT_MIN_BASE_MICRO;
  const quoteMgaValue = quote === 'MGA' ? 1 : quoteMidMga || quoteAskMga || 0;

  const rawInputAmount = useMemo(() => {
    const clean = amountInput.replace(',', '.').trim();
    const n = Number(clean);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [amountInput]);

  // Convert the typed amount (in userUnitCode or base) into base units for the order API.
  const userToQuoteAsk =
    userUnitCode === quote ? 1 : pairRate(quotes, userUnitCode, quote)?.bid ?? 0;
  const userToQuoteBid =
    userUnitCode === quote ? 1 : pairRate(quotes, userUnitCode, quote)?.ask ?? 0;

  const parsedAmount = useMemo(() => {
    if (rawInputAmount <= 0) return 0;
    if (inputUnit === 'base') return rawInputAmount;
    const rate = ask > 0 ? ask : mid > 0 ? mid : 0;
    const inQuote = userUnitCode === quote ? rawInputAmount : rawInputAmount * userToQuoteAsk;
    // Quote-mode amount is the MARGIN spent (same semantics as /trade):
    // exposure = margin x leverage, so 50 000 Ar at 100x opens 5 000 000 Ar
    // of notional, not 50 000 Ar with only 500 Ar blocked.
    return rate > 0 ? (inQuote * activeLeverage) / rate : 0;
  }, [rawInputAmount, inputUnit, ask, mid, userUnitCode, quote, userToQuoteAsk, activeLeverage]);

  const parsedSellAmount = useMemo(() => {
    if (rawInputAmount <= 0) return 0;
    if (inputUnit === 'base') return rawInputAmount;
    const rate = bid > 0 ? bid : mid > 0 ? mid : 0;
    const inQuote = userUnitCode === quote ? rawInputAmount : rawInputAmount * userToQuoteBid;
    return rate > 0 ? inQuote / rate : 0;
  }, [rawInputAmount, inputUnit, bid, mid, userUnitCode, quote, userToQuoteBid]);

  // Margin Short: the typed amount is the margin spent, and exposure = margin x leverage.
  const parsedShortAmount = useMemo(() => {
    if (rawInputAmount <= 0) return 0;
    if (inputUnit === 'base') return rawInputAmount;
    const rate = bid > 0 ? bid : mid > 0 ? mid : 0;
    const inQuote = userUnitCode === quote ? rawInputAmount : rawInputAmount * userToQuoteAsk;
    return rate > 0 ? (inQuote * activeLeverage) / rate : 0;
  }, [rawInputAmount, inputUnit, bid, mid, userUnitCode, quote, userToQuoteAsk, activeLeverage]);

  const maxBuyBase = ask > 0 ? (effectiveQuoteBalance * activeLeverage) / ask : 0;

  // Exact server-side minimum base quantity for each executable order path
  // (mirrors /api/trade baseMicro, notional/margin and rounding checks).
  const buyMinimum = useMemo(
    () =>
      minimumOrderBaseMicro({
        quotes,
        base,
        quote,
        side: 'buy',
        strategy: orderStrategy,
        leverage: activeLeverage,
        minTotalMga: pairMinMga,
        minBaseMicro: minBaseMicroSetting,
      }),
    [quotes, base, quote, orderStrategy, activeLeverage, pairMinMga, minBaseMicroSetting],
  );
  const marginShortMinimum = useMemo(
    () =>
      isMarginMode
        ? minimumOrderBaseMicro({
            quotes,
            base,
            quote,
            side: 'sell',
            strategy: 'margin',
            leverage: activeLeverage,
            minTotalMga: pairMinMga,
            minBaseMicro: minBaseMicroSetting,
          })
        : null,
    [isMarginMode, quotes, base, quote, activeLeverage, pairMinMga, minBaseMicroSetting],
  );
  const spotSellMinimum = useMemo(
    () =>
      minimumOrderBaseMicro({
        quotes,
        base,
        quote,
        side: 'sell',
        strategy: 'spot',
        leverage: 1,
        minTotalMga: pairMinMga,
        minBaseMicro: minBaseMicroSetting,
      }),
    [quotes, base, quote, pairMinMga, minBaseMicroSetting],
  );
  const requiredBuyBaseMicro = buyMinimum?.baseMicro ?? null;
  const requiredShortBaseMicro = marginShortMinimum?.baseMicro ?? null;
  const requiredSpotSellBaseMicro = spotSellMinimum?.baseMicro ?? null;
  const minBuyBaseAmount =
    requiredBuyBaseMicro !== null ? Number(requiredBuyBaseMicro) / 1_000_000 : 0;
  const minShortBaseAmount =
    requiredShortBaseMicro !== null ? Number(requiredShortBaseMicro) / 1_000_000 : minBuyBaseAmount;
  const minSpotSellBaseAmount =
    requiredSpotSellBaseMicro !== null
      ? Number(requiredSpotSellBaseMicro) / 1_000_000
      : minBuyBaseAmount;
  const minBaseAmount = minBuyBaseAmount;

  // Seed the amount to the exact accepted minimum for this pair, strategy and
  // wallet display currency (never below the server's rounded baseMicro floor).
  const seedAmountText = useMemo(() => {
    if (!signedIn || !loaded) return '';
    if (inputUnit === 'base') {
      let required = requiredBuyBaseMicro;
      if (
        isMarginMode &&
        requiredShortBaseMicro !== null &&
        (required === null || requiredShortBaseMicro > required)
      ) {
        required = requiredShortBaseMicro;
      }
      if (required === null) return '';
      let candidate = ceilAmount(Number(required) / 1_000_000, base);
      for (let i = 0; i < 12; i += 1) {
        const value = Number(candidate.replace(',', '.'));
        if (toOrderBaseMicro(value, base) >= required) break;
        candidate = bumpAmountText(candidate, base);
      }
      return candidate;
    }
    const userRate = userUnitCode === quote ? 1 : userToQuoteAsk;
    if (!(userRate > 0)) return '';
    const buyPrice = ask > 0 ? ask : mid;
    let requiredInput = 0;
    if (requiredBuyBaseMicro !== null && buyPrice > 0) {
      const quoteNeed =
        ((Number(requiredBuyBaseMicro) / 1_000_000) * buyPrice) /
        (isMarginMode ? activeLeverage : 1);
      requiredInput = Math.max(requiredInput, quoteNeed / userRate);
    }
    if (isMarginMode && requiredShortBaseMicro !== null) {
      const shortPrice = bid > 0 ? bid : mid;
      if (shortPrice > 0) {
        const quoteNeed =
          ((Number(requiredShortBaseMicro) / 1_000_000) * shortPrice) / activeLeverage;
        requiredInput = Math.max(requiredInput, quoteNeed / userRate);
      }
    }
    if (!(requiredInput > 0)) return '';
    let candidate = ceilAmount(requiredInput, userUnitCode);
    for (let i = 0; i < 12; i += 1) {
      const value = Number(candidate.replace(',', '.'));
      const inQuote = userUnitCode === quote ? value : value * userToQuoteAsk;
      const buyBase =
        buyPrice > 0 ? (inQuote * (isMarginMode ? activeLeverage : 1)) / buyPrice : 0;
      const buyMicro = toOrderBaseMicro(buyBase, base);
      const buyOk =
        requiredBuyBaseMicro === null || buyMicro >= requiredBuyBaseMicro;
      let shortOk = true;
      if (isMarginMode && requiredShortBaseMicro !== null) {
        const shortPrice = bid > 0 ? bid : mid;
        const shortBase = shortPrice > 0 ? (inQuote * activeLeverage) / shortPrice : 0;
        shortOk = toOrderBaseMicro(shortBase, base) >= requiredShortBaseMicro;
      }
      if (buyOk && shortOk) break;
      candidate = bumpAmountText(candidate, userUnitCode);
    }
    return candidate;
  }, [
    signedIn,
    loaded,
    inputUnit,
    requiredBuyBaseMicro,
    requiredShortBaseMicro,
    isMarginMode,
    activeLeverage,
    base,
    quote,
    userUnitCode,
    userToQuoteAsk,
    ask,
    bid,
    mid,
  ]);

  const seedKey = `${base}/${quote}|${isMarginMode ? 'margin' : 'spot'}|${activeLeverage}|${inputUnit}|${userUnitCode}|${pairMinMga}|${minBaseMicroSetting}|${loaded ? 1 : 0}|${signedIn ? 1 : 0}`;
  const seededOrderMicroValid =
    requiredBuyBaseMicro !== null &&
    toOrderBaseMicro(parsedAmount, base) >= requiredBuyBaseMicro &&
    (!isMarginMode ||
      (requiredShortBaseMicro !== null &&
        toOrderBaseMicro(parsedShortAmount, base) >= requiredShortBaseMicro));

  // Keep the untouched default field at the exact accepted minimum whenever
  // pair, strategy, leverage, display currency or unit changes. If rates drift
  // so the untouched default no longer clears the minimum, bump it again.
  useEffect(() => {
    if (!seedAmountText) return;
    const keyChanged = seedKeyRef.current !== seedKey;
    if (amountTouchedRef.current) {
      seedKeyRef.current = seedKey;
      return;
    }
    if (keyChanged || !seededOrderMicroValid) {
      seedKeyRef.current = seedKey;
      setAmountInput(seedAmountText);
    }
  }, [seedAmountText, seedKey, seededOrderMicroValid]);

  const buyBaseMicro = toOrderBaseMicro(parsedAmount, base);
  const buyMeetsMinimum =
    requiredBuyBaseMicro !== null && buyBaseMicro >= requiredBuyBaseMicro;
  const buyNotional = parsedAmount * ask;
  const buyMargin = activeLeverage > 1 ? buyNotional / activeLeverage : buyNotional;
  const buyMarginMga = buyMargin * quoteMgaValue;
  const belowBuyMinimum = parsedAmount > 0 && !buyMeetsMinimum;
  const shortBaseMicro = toOrderBaseMicro(parsedShortAmount, base);
  const shortMeetsMinimum =
    requiredShortBaseMicro !== null && shortBaseMicro >= requiredShortBaseMicro;
  const shortNotional = parsedShortAmount * bid;
  const shortMargin = activeLeverage > 1 ? shortNotional / activeLeverage : shortNotional;
  const shortMarginMga = shortMargin * quoteMgaValue;
  const belowShortMinimum =
    isMarginMode && parsedShortAmount > 0 && !shortMeetsMinimum;
  const sellReceive = parsedSellAmount * bid;
  // Liquidation preview: Longs die when price falls ~90%/leverage below entry,
  // Shorts when it rises the same fraction above entry.
  const liqPrice =
    activeLeverage > 1 && ask > 0
      ? aiQuickSignal?.action === 'sell'
        ? ask * (1 + 0.9 / activeLeverage)
        : ask * (1 - 0.9 / activeLeverage)
      : 0;
  const marginDurationValid =
    durationSec > 0 && marginDurations.includes(durationSec);

  const canBuy =
    !!signedIn &&
    tradingEnabled &&
    !pairDisabled &&
    ask > 0 &&
    buyMeetsMinimum &&
    buyMargin <= effectiveQuoteBalance + 1e-9 &&
    (!isMarginMode || marginDurationValid);

  const canSell =
    !!signedIn &&
    tradingEnabled &&
    !pairDisabled &&
    bid > 0 &&
    (isMarginMode
      ? marginDurationValid &&
        shortMeetsMinimum &&
        shortMargin <= effectiveQuoteBalance + 1e-9
      : requiredSpotSellBaseMicro !== null &&
        toOrderBaseMicro(parsedSellAmount, base) >= requiredSpotSellBaseMicro &&
        parsedSellAmount <= baseBalance + 1e-9);

  const durationOptions = useMemo(
    () =>
      strategy === 'margin'
        ? activeDurations.filter((sec) => sec > 0)
        : [0, ...activeDurations.filter((sec) => sec > 0)],
    [strategy, activeDurations],
  );

  const fmtAmt = (code: AnyCurrency, value: number) => {
    if (code === 'MGA') return formatNumber(value, 0, language);
    return formatNumber(value, Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 1 ? 2 : 6, language);
  };
  const fmtDisplayMga = (mga: number) => {
    const v = fromMga(mga, quotes, displayCode);
    const dec = displayCode === 'MGA' ? 0 : Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 1 ? 2 : 6;
    return formatNumber(v, dec, language);
  };

  // Money amounts are always shown in the user's wallet currency, never
  // forced into the pair's quote currency (e.g. USD on BTC/USD).
  const fmtQuoteMoney = (code: AnyCurrency, amountQuote: number): string => {
    if (code === displayCode) return `${fmtAmt(code, amountQuote)} ${code}`;
    const rateMga = code === 'MGA' ? 1 : rateMgaOf(code);
    if (!(rateMga > 0)) return `${fmtAmt(code, amountQuote)} ${code}`;
    return `${fmtDisplayMga(amountQuote * rateMga)} ${displayCode}`;
  };

  // Total live unrealized P&L across open spot timed + leveraged positions
  const livePnlSummary = useMemo(() => {
    let totalPnlMga = 0;
    let totalInvestedMga = 0;
    for (const pos of openLeverage) {
      const positionSide = pos.side === 'short' ? 'short' : 'long';
      const livePair =
        pos.base === base && pos.quote === quote
          ? bid > 0 && ask > 0
            ? { bid, ask }
            : null
          : pairRate(quotes, pos.base, pos.quote);
      const exitRate =
        (positionSide === 'short' ? livePair?.ask : livePair?.bid) ?? pos.entryRate;
      const exitQuote = pos.amount * exitRate;
      const pnlQuote =
        positionSide === 'short'
          ? pos.notionalQuote - exitQuote
          : exitQuote - pos.notionalQuote;
      const quoteRateMga =
        pos.quote === 'MGA' ? 1 : quotes?.[pos.quote as AssetCode]?.rateMga ?? 0;
      totalPnlMga += pnlQuote * quoteRateMga;
      totalInvestedMga += pos.marginQuote * quoteRateMga;
    }
    for (const trade of openTimed) {
      const baseQ = quotes?.[trade.base as AssetCode];
      const baseBidMga =
        trade.base === base && trade.quote === quote && bid > 0
          ? bid * (trade.quote === 'MGA' ? 1 : quotes?.[trade.quote as AssetCode]?.rateMga ?? 0)
          : baseQ?.bidMga ?? baseQ?.rateMga ?? 0;
      const valMga = trade.amount * baseBidMga;
      totalPnlMga += valMga - trade.totalMga;
      totalInvestedMga += trade.totalMga;
    }
    const pct = totalInvestedMga > 0 ? (totalPnlMga / totalInvestedMga) * 100 : 0;
    return { totalPnlMga, totalInvestedMga, pct, count: openLeverage.length + openTimed.length };
  }, [openLeverage, openTimed, quotes, base, quote, bid]);

  // Existing holding unrealized P&L for the active pair's base asset
  const activeHolding = holdings.find((h) => h.currency === base);
  const holdingPnl = useMemo(() => {
    if (!activeHolding || !(baseBalance > 0) || !(activeHolding.avgRateMga && activeHolding.avgRateMga > 0)) {
      return null;
    }
    const baseBidMga =
      bid > 0 ? bid * (quote === 'MGA' ? 1 : quotes?.[quote as AssetCode]?.rateMga ?? 0) : 0;
    if (!(baseBidMga > 0)) return null;
    const costMga = baseBalance * activeHolding.avgRateMga;
    const valMga = baseBalance * baseBidMga;
    const diffMga = valMga - costMga;
    return { diffMga, pct: costMga > 0 ? (diffMga / costMga) * 100 : 0 };
  }, [activeHolding, baseBalance, bid, quote, quotes]);

  function switchInputUnit(next: 'base' | 'quote') {
    if (next === inputUnit) return;
    const rate = mid > 0 ? mid : ask > 0 ? ask : bid;
    if (rawInputAmount > 0 && rate > 0 && userToQuoteAsk > 0) {
      if (next === 'quote') {
        // Base -> margin amount in the user's unit (notional / leverage).
        setAmountInput(
          trimAmount((rawInputAmount * rate) / (activeLeverage * userToQuoteAsk), userUnitCode),
        );
      } else {
        // Margin amount -> base units (exposure = margin x leverage).
        setAmountInput(
          trimAmount((rawInputAmount * userToQuoteAsk * activeLeverage) / rate, base),
        );
      }
    }
    setInputUnit(next);
    setError('');
  }

  function stepAmount(direction: -1 | 1) {
    amountTouchedRef.current = true;
    const unitCode = inputUnit === 'quote' ? userUnitCode : base;
    const defaultStep =
      unitCode === 'MGA' ? 1000 : inputUnit === 'quote' ? 1 : Math.max(minBaseAmount, 0.01);
    const step =
      rawInputAmount > 0
        ? Math.max(
            unitCode === 'MGA' ? 1 : 0.000001,
            Math.pow(10, Math.floor(Math.log10(rawInputAmount)) - (inputUnit === 'quote' ? 0 : 1)),
          )
        : defaultStep;
    const next = Math.max(0, rawInputAmount + direction * step);
    setAmountInput(trimAmount(next, unitCode));
    setError('');
  }

  const sellRawInput = useMemo(() => {
    const clean = sellInput.replace(',', '.').trim();
    const n = Number(clean);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [sellInput]);

  const sellBaseFromModal = useMemo(() => {
    if (sellRawInput <= 0) return 0;
    if (sellUnit === 'base') return sellRawInput;
    const rate = bid > 0 ? bid : mid > 0 ? mid : 0;
    const inQuote = userUnitCode === quote ? sellRawInput : sellRawInput * userToQuoteBid;
    return rate > 0 ? inQuote / rate : 0;
  }, [sellRawInput, sellUnit, bid, mid, userUnitCode, quote, userToQuoteBid]);

  const sellSliderPct =
    baseBalance > 0 ? Math.min(100, Math.max(0, (sellBaseFromModal / baseBalance) * 100)) : 0;

  function openSellModal() {
    if (!signedIn) {
      window.location.href = '/login?next=%2Fchart';
      return;
    }
    setSellError('');
    setError('');
    const initialUnit = inputUnit;
    setSellUnit(initialUnit);
    if (baseBalance > 0) {
      if (initialUnit === 'quote' && bid > 0 && userToQuoteBid > 0) {
        setSellInput(trimAmount((baseBalance * bid) / userToQuoteBid, userUnitCode));
      } else {
        setSellInput(trimAmount(baseBalance, base));
      }
    } else {
      setSellInput('');
    }
    setSellOpen(true);
  }

  function applySellPct(pct: number) {
    if (baseBalance <= 0) {
      setSellInput('');
      return;
    }
    const desiredBase = Math.min(baseBalance, Math.max(0, baseBalance * pct));
    if (sellUnit === 'quote' && bid > 0 && userToQuoteBid > 0) {
      setSellInput(trimAmount((desiredBase * bid) / userToQuoteBid, userUnitCode));
    } else {
      setSellInput(trimAmount(desiredBase, base));
    }
    setSellError('');
  }

  function switchSellUnit(next: 'base' | 'quote') {
    if (next === sellUnit) return;
    const rate = bid > 0 ? bid : mid > 0 ? mid : 0;
    if (sellRawInput > 0 && rate > 0 && userToQuoteBid > 0) {
      setSellInput(
        next === 'quote'
          ? trimAmount((sellRawInput * rate) / userToQuoteBid, userUnitCode)
          : trimAmount((sellRawInput * userToQuoteBid) / rate, base),
      );
    }
    setSellUnit(next);
    setSellError('');
  }

  async function executeOrder(side: 'buy' | 'sell', overrideBaseAmount?: number) {
    if (!signedIn) {
      window.location.href = '/login?next=%2Fchart';
      return;
    }
    if (busySide) return;
    clearAiGlow();
    const marginOrder = isMarginMode;
    const orderBaseAmount =
      typeof overrideBaseAmount === 'number'
        ? overrideBaseAmount
        : side === 'sell'
          ? marginOrder
            ? parsedShortAmount
            : parsedSellAmount
          : parsedAmount;
    const setActiveError = side === 'sell' && sellOpen ? setSellError : setError;
    if (side === 'buy' && !canBuy) {
      const buyBelowMin =
        requiredBuyBaseMicro === null ||
        toOrderBaseMicro(orderBaseAmount, base) < requiredBuyBaseMicro;
      setActiveError(
        !tradingEnabled
          ? t('tradingSuspended')
          : pairDisabled
            ? t('pairDisabled')
            : marginOrder && !marginDurationValid
              ? 'Durée Margin obligatoire : choisissez une durée fixe autorisée.'
              : buyBelowMin
                ? `Min : ${fmtAmt(base, minBuyBaseAmount)} ${base}`
                : t('insufficientBalance'),
      );
      return;
    }
    if (side === 'sell') {
      if (marginOrder) {
        const orderShortNotional = orderBaseAmount * bid;
        const orderShortMargin =
          activeLeverage > 1 ? orderShortNotional / activeLeverage : orderShortNotional;
        const shortBelowMin =
          requiredShortBaseMicro === null ||
          toOrderBaseMicro(orderBaseAmount, base) < requiredShortBaseMicro;
        const validShort =
          tradingEnabled &&
          !pairDisabled &&
          bid > 0 &&
          marginDurationValid &&
          !shortBelowMin &&
          orderShortMargin <= effectiveQuoteBalance + 1e-9;
        if (!validShort) {
          setActiveError(
            !tradingEnabled
              ? t('tradingSuspended')
              : pairDisabled
                ? t('pairDisabled')
                : !(bid > 0)
                  ? 'Cours indisponible, réessayez dans un instant.'
                  : !marginDurationValid
                    ? 'Durée Margin obligatoire : choisissez une durée fixe autorisée.'
                    : shortBelowMin
                      ? `Min : ${fmtAmt(base, minShortBaseAmount)} ${base}`
                      : t('insufficientBalance'),
          );
          return;
        }
      } else {
        const sellBelowMin =
          requiredSpotSellBaseMicro === null ||
          toOrderBaseMicro(orderBaseAmount, base) < requiredSpotSellBaseMicro;
        const validSell =
          tradingEnabled &&
          !pairDisabled &&
          bid > 0 &&
          !sellBelowMin &&
          orderBaseAmount <= baseBalance + 1e-9;
        if (!validSell) {
          setActiveError(
            !tradingEnabled
              ? t('tradingSuspended')
              : pairDisabled
                ? t('pairDisabled')
                : baseBalance <= 0
                  ? t('noHoldingsToSell').replace('{base}', base)
                  : sellBelowMin
                    ? `Min : ${fmtAmt(base, minSpotSellBaseAmount)} ${base}`
                    : t('insufficientForeign'),
          );
          return;
        }
      }
    }

    setBusySide(side);
    setActiveError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base,
          quote,
          side,
          strategy: marginOrder ? 'margin' : 'spot',
          amount: orderBaseAmount,
          durationSec:
            side === 'buy' || marginOrder ? durationSec : 0,
          ...(marginOrder ? { leverage: activeLeverage } : {}),
          ...(side === 'sell' && !marginOrder
            ? { convertToCurrency: displayCode }
            : {}),
        }),
      });
      const data = await readJson<{
        trade: TradeView;
        balances: Record<string, number>;
        holdings?: Holding[];
        leveragePositions?: LeveragePositionView[];
        leveraged?: boolean;
        demo?: boolean;
      }>(response);
      setBalances(data.balances ?? balances);
      if (data.holdings) setHoldings(data.holdings);
      if (data.leveragePositions) setLeveragePositions(data.leveragePositions);
      if (typeof data.demo === 'boolean') setDemo(data.demo);
      if (data.trade && !data.leveraged) {
        setTrades((prev) => [data.trade, ...prev.filter((item) => item.id !== data.trade.id)].slice(0, 50));
      }
      setNowSec(Math.floor(Date.now() / 1000));
      if (side === 'sell' && !marginOrder) setSellOpen(false);
      const levTag =
        marginOrder && data.leveraged && activeLeverage > 1 ? ` · ${activeLeverage}x` : '';
      const strategyTag = marginOrder
        ? ` · ${t('strategyMargin')} ${side === 'sell' ? t('positionShort') : t('positionLong')}`
        : side === 'buy'
          ? ` · ${t('strategySpot')}`
          : '';
      const durTag =
        side === 'buy' || marginOrder
          ? durationSec > 0
            ? ` · ${durationShortLabel(durationSec, language)}`
            : ` · ${t('durationNone')}`
          : '';
      notify(
        `${side === 'buy' ? t('buyTrade') : t('sellTrade')} ${fmtAmt(base, data.trade.amount)} ${base}${strategyTag}${levTag}${durTag}`,
        'ok',
      );
      // Surface any resulting gain/loss notification toast immediately.
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : 'Ordre impossible.';
      setActiveError(msg);
      notify(msg, 'err');
    } finally {
      setBusySide(null);
    }
  }

  async function closeLeverage(positionId: string) {
    if (closingId) return;
    setClosingId(positionId);
    setError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close_leverage', positionId }),
      });
      const data = await readJson<{
        trade: { liquidated?: boolean; base: string; quote: string; quoteAmount: number };
        converted?: boolean;
        convertedCurrency?: string | null;
        convertedAmount?: number;
        conversionError?: string | null;
        balances?: Record<string, number>;
        holdings?: Holding[];
        leveragePositions?: LeveragePositionView[];
      }>(response);
      if (data.balances) setBalances(data.balances);
      if (data.holdings) setHoldings(data.holdings);
      if (data.leveragePositions) setLeveragePositions(data.leveragePositions);
      const settled = data.convertedAmount && data.convertedCurrency
        ? `${fmtAmt(data.convertedCurrency as AnyCurrency, data.convertedAmount)} ${data.convertedCurrency}`
        : fmtQuoteMoney(data.trade.quote as AnyCurrency, data.trade.quoteAmount);
      notify(
        data.trade.liquidated
          ? `Liquidée · ${data.trade.base}/${data.trade.quote}`
          : `Clôturée · ${settled}`,
        data.trade.liquidated ? 'err' : 'ok',
      );
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Clôture impossible.');
    } finally {
      setClosingId(null);
    }
  }

  async function cancelTimedTrade(tradeId: string) {
    if (closingId) return;
    setClosingId(tradeId);
    setError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close_trade', positionId: tradeId }),
      });
      const data = await readJson<{
        trade: { base: string; quote: string; quoteAmount: number };
        converted?: boolean;
        convertedCurrency?: string | null;
        convertedAmount?: number;
        conversionError?: string | null;
        balances?: Record<string, number>;
        holdings?: Holding[];
        trades?: TradeView[];
        leveragePositions?: LeveragePositionView[];
      }>(response);
      if (data.balances) setBalances(data.balances);
      if (data.holdings) setHoldings(data.holdings);
      if (data.trades) setTrades(data.trades);
      if (data.leveragePositions) setLeveragePositions(data.leveragePositions);
      setNowSec(Math.floor(Date.now() / 1000));
      const settled = data.convertedAmount && data.convertedCurrency
        ? `${fmtAmt(data.convertedCurrency as AnyCurrency, data.convertedAmount)} ${data.convertedCurrency}`
        : fmtQuoteMoney(data.trade.quote as AnyCurrency, data.trade.quoteAmount);
      notify(`Clôturée · ${settled}`, 'ok');
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : 'Annulation impossible.';
      setError(msg);
      notify(msg, 'err');
    } finally {
      setClosingId(null);
    }
  }

  function clearAiGlow(clearSignal = true) {
    if (aiGlowTimerRef.current !== null) {
      window.clearTimeout(aiGlowTimerRef.current);
      aiGlowTimerRef.current = null;
    }
    setAiGlow(null);
    if (clearSignal) setAiQuickSignal(null);
  }

  function cancelQuickAi() {
    const controller = aiAbortRef.current;
    aiAbortRef.current = null;
    controller?.abort();
    setAiQuickBusy(false);
    clearAiGlow();
  }

  // Abort any in-flight quick analysis when the pair changes or on unmount.
  useEffect(() => {
    const controller = aiAbortRef.current;
    aiAbortRef.current = null;
    controller?.abort();
    setAiQuickBusy(false);
    clearAiGlow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, quote]);

  useEffect(
    () => () => {
      const controller = aiAbortRef.current;
      aiAbortRef.current = null;
      controller?.abort();
      if (aiGlowTimerRef.current !== null) {
        window.clearTimeout(aiGlowTimerRef.current);
        aiGlowTimerRef.current = null;
      }
    },
    [],
  );

  async function runQuickAi() {
    if (aiAbortRef.current) return;
    if (!signedIn) {
      window.location.href = '/login?next=%2Fchart';
      return;
    }
    const controller = new AbortController();
    aiAbortRef.current = controller;
    setAiQuickBusy(true);
    clearAiGlow();
    const horizon = durationSec > 0 && (AI_QUICK_HORIZONS as readonly number[]).includes(durationSec)
      ? durationSec
      : strategy === 'margin'
        ? 3_600
        : 60;
    try {
      const response = await fetch(`${API_BASE_PATH}/api/ai/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base, quote, horizonSec: horizon, language }),
        cache: 'no-store',
        signal: controller.signal,
      });
      if (aiAbortRef.current !== controller) return;
      const raw = await response.text();
      if (aiAbortRef.current !== controller) return;
      type QuickAiPayload = {
        prediction?: {
          action?: 'buy' | 'sell' | 'wait';
          confidence?: number;
          horizonSec?: number;
          strategy?: 'spot' | 'margin';
          recommendedDurationSec?: number | null;
          recommendedLeverage?: number | null;
        };
        error?: string;
      };
      let data: QuickAiPayload | null = null;
      try {
        data = JSON.parse(raw) as QuickAiPayload;
      } catch {
        data = null;
      }
      if (!response.ok || !data?.prediction) {
        notify(data?.error ?? `Erreur HTTP ${response.status}`, 'err');
        return;
      }
      const prediction = data.prediction;
      const action = prediction.action;
      const confidence = Math.round(Number(prediction.confidence) || 0);
      if (action === 'buy' || action === 'sell') {
        clearAiGlow();
        setAiGlow(action);
        setAiQuickSignal({ action, confidence });
        window.dispatchEvent(new CustomEvent('arx-ai-chart-direction', {
          detail: {
            action,
            confidence,
            base,
            quote,
            horizonSec: prediction.horizonSec,
            strategy: prediction.strategy,
            recommendedDurationSec: prediction.recommendedDurationSec,
            recommendedLeverage: prediction.recommendedLeverage,
          },
        }));
        const suggestedStrategy: TradeStrategy =
          prediction.strategy === 'margin'
            ? 'margin'
            : prediction.strategy === 'spot'
              ? 'spot'
              : strategy;
        const nextStrategy: TradeStrategy =
          suggestedStrategy === 'margin' && !marginAvailable
            ? 'spot'
            : suggestedStrategy;
        setStrategy(nextStrategy);
        if (nextStrategy === 'margin') {
          const suggestedLeverage = Number(prediction.recommendedLeverage);
          setLeverage(
            Number.isFinite(suggestedLeverage) && suggestedLeverage >= 2
              ? Math.min(Math.max(2, Math.round(suggestedLeverage)), maxLeverage)
              : 2,
          );
        }
        const allowed = nextStrategy === 'margin' ? marginDurations : durations;
        const recDuration =
          typeof prediction.recommendedDurationSec === 'number' &&
          Number.isFinite(prediction.recommendedDurationSec)
            ? prediction.recommendedDurationSec
            : Number(prediction.horizonSec);
        const snappedDuration = snapDurationSec(
          recDuration,
          allowed,
          nextStrategy === 'margin',
        );
        if (snappedDuration !== null) setDurationSec(snappedDuration);
        // The glow follows the signal horizon and turns off automatically.
        const suggested = Number(prediction.horizonSec);
        const glowSec = Math.max(
          5,
          Number.isFinite(suggested) && suggested > 0 ? suggested : horizon,
        );
        aiGlowTimerRef.current = window.setTimeout(() => {
          aiGlowTimerRef.current = null;
          setAiGlow(null);
          setAiQuickSignal(null);
        }, glowSec * 1000);
        window.requestAnimationFrame(() => {
          asideRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      } else {
        // Neutral signal: no animation, no alert.
        clearAiGlow();
      }
    } catch (cause) {
      if (controller.signal.aborted || aiAbortRef.current !== controller) return;
      notify(cause instanceof Error ? cause.message : 'Analyse IA impossible.', 'err');
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
        setAiQuickBusy(false);
      }
    }
  }

  // Apply a signal coming from the AI panel: pre-select the suggested duration
  // and focus the relevant buy/sell flow.
  useEffect(() => {
    const onApplySignal = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          base?: string;
          quote?: string;
          side?: 'buy' | 'sell';
          durationSec?: number;
          horizonSec?: number;
          confidence?: number;
          strategy?: 'spot' | 'margin';
          leverage?: number | null;
        }>
      ).detail;
      if (!detail) return;
      if (detail.base && detail.base !== base) return;
      if (detail.quote && detail.quote !== quote) return;
      const requestedStrategy: TradeStrategy =
        detail.strategy === 'margin'
          ? 'margin'
          : detail.strategy === 'spot'
            ? 'spot'
            : strategy;
      const nextStrategy: TradeStrategy =
        requestedStrategy === 'margin' && !marginAvailable
          ? 'spot'
          : requestedStrategy;
      setStrategy(nextStrategy);
      let appliedLeverage: number | null = null;
      if (nextStrategy === 'margin') {
        const requestedLeverage = Number(detail.leverage);
        appliedLeverage =
          Number.isFinite(requestedLeverage) && requestedLeverage >= 2
            ? Math.min(Math.max(2, Math.round(requestedLeverage)), maxLeverage)
            : 2;
        setLeverage(appliedLeverage);
      }
      const allowed = nextStrategy === 'margin' ? marginDurations : durations;
      const wantedSec =
        typeof detail.durationSec === 'number' && Number.isFinite(detail.durationSec)
          ? detail.durationSec
          : typeof detail.horizonSec === 'number' && Number.isFinite(detail.horizonSec)
            ? detail.horizonSec
            : Number.NaN;
      const snappedSec = snapDurationSec(wantedSec, allowed, nextStrategy === 'margin');
      const sec = snappedSec ?? Number.NaN;
      if (snappedSec !== null) setDurationSec(snappedSec);
      // Visible confirmation (same feedback as the quick-AI button): glow the
      // matching order button, show the signal chip, and arrow the chart.
      const appliedSide: 'buy' | 'sell' = detail.side === 'sell' ? 'sell' : 'buy';
      const appliedConfidence = Math.round(Number(detail.confidence) || 0);
      clearAiGlow();
      setAiGlow(appliedSide);
      setAiQuickSignal({ action: appliedSide, confidence: appliedConfidence });
      const glowSec = Math.min(
        300,
        Math.max(
          5,
          typeof detail.horizonSec === 'number' &&
            Number.isFinite(detail.horizonSec) &&
            detail.horizonSec > 0
            ? detail.horizonSec
            : 30,
        ),
      );
      aiGlowTimerRef.current = window.setTimeout(() => {
        aiGlowTimerRef.current = null;
        setAiGlow(null);
        setAiQuickSignal(null);
      }, glowSec * 1000);
      window.dispatchEvent(
        new CustomEvent('arx-ai-chart-direction', {
          detail: {
            action: appliedSide,
            confidence: appliedConfidence,
            base,
            quote,
            horizonSec: detail.horizonSec,
            strategy: nextStrategy,
            recommendedDurationSec: snappedSec,
            recommendedLeverage: appliedLeverage,
          },
        }),
      );
      window.requestAnimationFrame(() => {
        asideRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      if (detail.side === 'sell') {
        if (!signedIn) {
          window.location.href = '/login?next=%2Fchart';
          return;
        }
        if (nextStrategy === 'margin') {
          // Margin Sell is a Short: no base holding is required; the prefilled
          // strategy/duration/leverage are ready for the Vendre button.
          notify(
            `${t('aiAppliedTitle')} · ${t('sellTrade')} ${t('positionShort')} · ${
              t('strategyMargin')
            }${appliedLeverage ? ` ${appliedLeverage}x` : ''}${
              Number.isFinite(sec) && sec > 0
                ? ` · ${durationShortLabel(sec, language)}`
                : ''
            }`,
            'ok',
          );
          return;
        }
        if (baseBalance > 0) {
          openSellModal();
        } else {
          const noHoldingsText = t('noHoldingsToSell').replace('{base}', base);
          notify(noHoldingsText, 'err');
          // Global toast too: the in-panel toast can sit below the fold on mobile.
          pushToast({ variant: 'error', title: t('aiAppliedTitle'), body: noHoldingsText });
        }
        return;
      }
      notify(
        `${t('aiAppliedTitle')} · ${t('buyTrade')} · ${
          nextStrategy === 'margin' ? t('strategyMargin') : t('strategySpot')
        }${appliedLeverage ? ` ${appliedLeverage}x` : ''}${
          Number.isFinite(sec) && sec > 0
            ? ` · ${durationShortLabel(sec, language)}`
            : ` · ${t('durationNone')}`
        }`,
        'ok',
      );
    };
    window.addEventListener('arx-ai-apply-signal', onApplySignal);
    return () => window.removeEventListener('arx-ai-apply-signal', onApplySignal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    base,
    quote,
    durations,
    marginDurations,
    strategy,
    maxLeverage,
    marginAvailable,
    signedIn,
    baseBalance,
    notify,
    t,
    language,
  ]);

  const pnlPositive = livePnlSummary.totalPnlMga >= 0;
  const dirColor =
    liveDir === 'up'
      ? 'var(--positive)'
      : liveDir === 'down'
        ? 'var(--negative)'
        : 'var(--text-primary)';

  return (
    <aside
      ref={asideRef}
      aria-label="Panneau de trading"
      className="flex shrink-0 flex-col gap-2.5 border-t border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-3 lg:h-full lg:w-[336px] lg:overflow-y-auto lg:border-l lg:border-t-0 lg:p-4"
    >
      {/* Balance + live P&L headline */}
      <div className="flex flex-col gap-1.5 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-3 py-2">
        <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
            {demo && (
              <span className="rounded bg-amber-500/20 px-1 py-0.5 font-mono text-[9px] font-black text-amber-400">
                DEMO
              </span>
            )}
            <span>{signedIn ? t('wBalance') : t('navWallet')}</span>
          </p>
          <p className="num truncate font-mono text-[15px] font-extrabold text-[color:var(--text-primary)]">
            {signedIn ? `${fmtDisplayMga(cashAvailableMga)} ${displayCode}` : '—'}
          </p>
        </div>

        {/* Live P&L pill */}
        {signedIn && livePnlSummary.count > 0 ? (
          <div
            className="flex shrink-0 flex-col items-end rounded-xl border px-2.5 py-1"
            style={{
              borderColor: pnlPositive
                ? 'color-mix(in srgb, var(--positive) 40%, transparent)'
                : 'color-mix(in srgb, var(--negative) 40%, transparent)',
              background: pnlPositive
                ? 'color-mix(in srgb, var(--positive) 12%, transparent)'
                : 'color-mix(in srgb, var(--negative) 12%, transparent)',
            }}
          >
            <span className="text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
              P&amp;L ({livePnlSummary.count})
            </span>
            <span
              className="num font-mono text-[13px] font-black leading-tight"
              style={{ color: pnlPositive ? 'var(--positive)' : 'var(--negative)' }}
            >
              {pnlPositive ? '+' : '−'}
              {fmtDisplayMga(Math.abs(livePnlSummary.totalPnlMga))} {displayCode}
            </span>
          </div>
        ) : holdingPnl ? (
          <div
            className="flex shrink-0 flex-col items-end rounded-xl border px-2.5 py-1"
            style={{
              borderColor:
                holdingPnl.diffMga >= 0
                  ? 'color-mix(in srgb, var(--positive) 35%, transparent)'
                  : 'color-mix(in srgb, var(--negative) 35%, transparent)',
              background:
                holdingPnl.diffMga >= 0
                  ? 'color-mix(in srgb, var(--positive) 10%, transparent)'
                  : 'color-mix(in srgb, var(--negative) 10%, transparent)',
            }}
          >
            <span className="text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
              {base} P&amp;L
            </span>
            <span
              className="num font-mono text-[12px] font-black leading-tight"
              style={{ color: holdingPnl.diffMga >= 0 ? 'var(--positive)' : 'var(--negative)' }}
            >
              {holdingPnl.diffMga >= 0 ? '+' : '−'}
              {fmtDisplayMga(Math.abs(holdingPnl.diffMga))} {displayCode}
            </span>
          </div>
        ) : (
          <a
            href={signedIn ? '/wallet' : '/login?next=%2Fchart'}
            className="shrink-0 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-semibold text-[color:var(--accent)] no-underline hover:bg-[color:var(--bg-hover)]"
          >
            {signedIn ? t('navWallet') : t('wLoginCta')}
          </a>
        )}
        </div>

        {/* Position chronos (the gain total is already in the P&L pill above) */}
        {signedIn && livePnlSummary.count > 0 && (
          <div className="flex flex-wrap gap-1">
            {openLeverage.map((pos) => {
              const rem = pos.expiresAt ? Math.max(0, pos.expiresAt - nowSec) : null;
              return (
                <span
                  key={pos.id}
                  className="flex items-center gap-1 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[color:var(--text-secondary)]"
                >
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-black uppercase ${
                      pos.side === 'short'
                        ? 'bg-[color:var(--negative)]/15 text-[color:var(--negative)]'
                        : 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                    }`}
                  >
                    {pos.side === 'short' ? t('positionShort') : t('positionLong')} {pos.leverage}x
                  </span>
                  {pos.base}/{pos.quote}
                  {rem !== null && (
                    <span style={{ color: rem <= 10 ? 'var(--negative)' : 'var(--text-primary)' }}>
                      ⏱ {formatCountdown(rem, language)}
                    </span>
                  )}
                  {pos.expiresAt === null && (
                    <button
                      type="button"
                      disabled={closingId !== null}
                      onClick={() => void closeLeverage(pos.id)}
                      aria-label="Clôturer"
                      className="grid h-4 w-4 place-items-center rounded-full bg-[color:var(--negative)]/15 text-[10px] font-bold text-[color:var(--negative)] disabled:opacity-40"
                    >
                      ✕
                    </button>
                  )}
                </span>
              );
            })}
            {openTimed.map((tr) => {
              const rem = tr.expiresAt ? Math.max(0, tr.expiresAt - nowSec) : null;
              return (
                <span
                  key={tr.id}
                  className="flex items-center gap-1 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[color:var(--text-secondary)]"
                >
                  {tr.strategy === 'margin' && (
                    <span className="rounded bg-[color:var(--accent-soft)] px-1 font-mono text-[8px] font-black uppercase text-[color:var(--accent)]">
                      {t('strategyMargin')}
                    </span>
                  )}
                  {tr.base}/{tr.quote}
                  {rem !== null && (
                    <span style={{ color: rem <= 10 ? 'var(--negative)' : 'var(--text-primary)' }}>
                      ⏱ {formatCountdown(rem, language)}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={closingId !== null}
                    onClick={() => void cancelTimedTrade(tr.id)}
                    aria-label={t('cancelTimedNow')}
                    title={t('cancelTimedNow')}
                    className="inline-flex h-5 items-center gap-0.5 rounded-full bg-[color:var(--negative)]/15 px-1.5 text-[9px] font-black uppercase tracking-wide text-[color:var(--negative)] transition hover:bg-[color:var(--negative)]/25 disabled:opacity-40"
                  >
                    ✕ {closingId === tr.id ? t('cancelling') : t('cancelPosition')}
                  </button>
                </span>
              );
            })}
          </div>
        )}
      </div>

      {/* Strategy selector: Spot (1x cash, no leverage) or Margin (leveraged 2x+) */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          {t('strategyLabel')}
        </span>
        <div
          role="group"
          aria-label={t('strategyLabel')}
          className="flex overflow-hidden rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-0.5"
        >
          {(['margin', 'spot'] as const).map((option) => {
            const active = strategy === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={active}
                disabled={option === 'margin' && !marginAvailable}
                onClick={() => {
                  setStrategy(option);
                  if (option === 'margin') {
                    setLeverage((prev) =>
                      Math.min(Math.max(2, prev), maxLeverage),
                    );
                    const positive = marginDurations.filter((sec) => sec > 0);
                    if (!(durationSec > 0 && positive.includes(durationSec))) {
                      setDurationSec(positive.includes(15) ? 15 : positive[0] ?? 15);
                    }
                  }
                }}
                className={`rounded-md px-2.5 py-1 font-mono text-[10px] font-black uppercase tracking-wider transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  active
                    ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                    : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                }`}
              >
                {option === 'margin' ? t('strategyMargin') : t('strategySpot')}
              </button>
            );
          })}
        </div>
      </div>
      {/* Inline controls grid: Temps + Montant (Pocket Option inspired) */}
      <div className="grid grid-cols-2 gap-2">
        {/* Temps / Durée */}
        <label className="flex flex-col gap-1">
          <span className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
            <span>{t('positionDuration')}</span>
            <span>⏱</span>
          </span>
          <select
            value={durationSec}
            onChange={(e) => setDurationSec(Number(e.target.value))}
            aria-label={t('positionDuration')}
            className="num h-10 w-full rounded-xl border border-[color:var(--border-strong)] bg-[color:var(--bg-canvas)] px-2.5 font-mono text-[13px] font-bold text-[color:var(--text-primary)] outline-none focus:border-[color:var(--accent)]"
          >
            {durationOptions.map((sec) => (
              <option key={sec} value={sec}>
                {sec === 0 ? t('durationNone') : durationShortLabel(sec, language)}
              </option>
            ))}
          </select>
        </label>

        {/* Montant / Fond with 2-choice unit toggle (user currency | BASE, e.g. MGA | BTC) */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
            <span>{t('amountShort')}</span>
            <div className="flex overflow-hidden rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-0.5">
              {(['quote', 'base'] as const).map((unit) => {
                const code = unit === 'quote' ? userUnitCode : base;
                const active = inputUnit === unit;
                return (
                  <button
                    key={unit}
                    type="button"
                    aria-pressed={active}
                    onClick={() => switchInputUnit(unit)}
                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-black transition ${
                      active
                        ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                        : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                    }`}
                  >
                    {code}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex h-10 items-center overflow-hidden rounded-xl border border-[color:var(--border-strong)] bg-[color:var(--bg-canvas)] focus-within:border-[color:var(--accent)]">
            <button
              type="button"
              onClick={() => stepAmount(-1)}
              aria-label="Diminuer"
              className="grid h-full w-8 shrink-0 place-items-center text-[15px] font-bold text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]"
            >
              −
            </button>
            <input
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => {
                amountTouchedRef.current = true;
                setAmountInput(e.target.value);
                setError('');
              }}
              placeholder={inputUnit === 'quote' ? (userUnitCode === 'MGA' ? '5000' : '10') : '0'}
              aria-label={`${t('amountShort')} ${inputUnit === 'quote' ? userUnitCode : base}`}
              className="num h-full w-full min-w-0 bg-transparent text-center font-mono text-[13px] font-bold text-[color:var(--text-primary)] outline-none"
            />
            <button
              type="button"
              onClick={() => stepAmount(1)}
              aria-label="Augmenter"
              className="grid h-full w-8 shrink-0 place-items-center text-[15px] font-bold text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]"
            >
              +
            </button>
          </div>
        </div>
      </div>

      {/* Live equivalent readout for the selected unit */}
      {rawInputAmount > 0 && mid > 0 && (
        <p className="num -mt-1 flex items-center justify-between px-0.5 font-mono text-[10px] font-semibold text-[color:var(--text-muted)]">
          <span>
            {inputUnit === 'quote'
              ? `≈ ${fmtAmt(base, parsedAmount)} ${base}`
              : userUnitCode !== quote && userToQuoteAsk > 0
                ? `≈ ${fmtAmt(userUnitCode, buyMargin / userToQuoteAsk)} ${userUnitCode} marge`
                : `≈ ${fmtAmt(quote, buyMargin)} ${quote} marge`}
          </span>
          <span>
            {signedIn ? `${base} : ${fmtAmt(base, baseBalance)}` : ''}
          </span>
        </p>
      )}

      {/* Active minimum order requirement (global or per-pair override) */}
      <p
        className={`num -mt-1 flex items-center justify-between px-0.5 text-[10px] font-semibold ${
          belowBuyMinimum || (isMarginMode && belowShortMinimum)
            ? 'text-[color:var(--negative)]'
            : 'text-[color:var(--text-muted)]'
        }`}
      >
        <span>
          {isPairMinOverride ? `Min ${base}/${quote}` : t('minOrderLabel')}
        </span>
        <span className="font-mono">
          {fmtDisplayMga(pairMinMga)} {displayCode}
          {displayCode !== 'MGA' ? ` (≈ ${formatNumber(pairMinMga, 0, language)} Ar)` : ''}
        </span>
      </p>

      {/* Inline Leverage selector (Margin only, when admin enables maxLeverage >= 2) */}
      {marginAvailable && strategy === 'margin' && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
            <span>Effet de levier</span>
            <span className="num font-mono text-[color:var(--accent)]">
              {activeLeverage}x · marge isolée (max {maxLeverage}x)
            </span>
          </div>
          <div className="no-scrollbar flex items-center gap-1 overflow-x-auto pb-0.5">
            {allowedLeverages.map((opt) => {
              const active = activeLeverage === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setLeverage(opt)}
                  className={`num h-7 shrink-0 rounded-lg border px-2.5 font-mono text-[11px] font-bold transition ${
                    active
                      ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                      : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:border-[color:var(--accent)]'
                  }`}
                >
                  {opt}x
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Live order summary strip (Marge / Exposition / Liquidation / Profit preview) */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-3 py-1.5 text-[11px]">
        <div className="min-w-0">
          <p className="text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
            {activeLeverage > 1 ? 'Marge bloquée' : 'Coût estimé'}
          </p>
          <p className="num truncate font-mono font-bold text-[color:var(--text-primary)]">
            {parsedAmount > 0 && ask > 0 ? fmtQuoteMoney(quote, buyMargin) : '—'}
          </p>
        </div>
        <div className="text-center">
          <p className="text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
            Cours
          </p>
          <p className="num font-mono font-extrabold" style={{ color: dirColor }}>
            {mid > 0 ? formatNumber(mid, priceDecimals, language) : '—'}
          </p>
        </div>
        <div className="min-w-0 text-right">
          <p className="text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
            {activeLeverage > 1 ? 'Liq. estimée' : 'Revente'}
          </p>
          <p
            className="num truncate font-mono font-bold"
            style={{ color: activeLeverage > 1 ? 'var(--warning)' : 'var(--positive)' }}
          >
            {activeLeverage > 1
              ? liqPrice > 0
                ? `${formatNumber(liqPrice, priceDecimals, language)}`
                : '—'
              : parsedAmount > 0 && bid > 0
                ? fmtQuoteMoney(quote, sellReceive)
                : '—'}
          </p>
        </div>
      </div>

      {/* Quick AI analysis + live signal chip */}
      <div className="flex min-h-[28px] items-center justify-between gap-2">
        <div className="min-w-0">
          {aiQuickSignal && (
            <span
              className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider"
              style={{
                borderColor:
                  aiQuickSignal.action === 'buy'
                    ? 'color-mix(in srgb, var(--positive) 40%, transparent)'
                    : 'color-mix(in srgb, var(--negative) 40%, transparent)',
                background:
                  aiQuickSignal.action === 'buy'
                    ? 'color-mix(in srgb, var(--positive) 12%, transparent)'
                    : 'color-mix(in srgb, var(--negative) 12%, transparent)',
                color: aiQuickSignal.action === 'buy' ? 'var(--positive)' : 'var(--negative)',
              }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-current pulse-dot" aria-hidden />
              {aiQuickSignal.action === 'buy' ? t('aiActionBuy') : t('aiActionSell')}{' '}
              {aiQuickSignal.confidence}%
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            if (aiQuickBusy || aiAbortRef.current) cancelQuickAi();
            else void runQuickAi();
          }}
          aria-label={aiQuickBusy ? t('aiCancel') : t('aiQuickAnalyze')}
          className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[10.5px] font-black uppercase tracking-wider transition ${
            aiQuickBusy
              ? 'border-rose-400/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
              : 'border-emerald-300/35 bg-emerald-400/10 text-emerald-300 hover:bg-emerald-400/20'
          }`}
        >
          {aiQuickBusy ? (
            <>
              <span className="h-3 w-3 animate-spin rounded-full border-2 border-rose-300/30 border-t-rose-300" />
              {t('aiCancel')}
            </>
          ) : (
            <>
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 3l1.9 4.8L19 9.5l-5.1 1.7L12 16l-1.9-4.8L5 9.5l5.1-1.7L12 3Z" />
              </svg>
              {t('aiQuickAnalyze')}
            </>
          )}
        </button>
      </div>

      {/* Direct one-tap ACHAT / VENTE buttons */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={busySide !== null}
          onClick={() => void executeOrder('buy')}
          className={`flex h-[54px] flex-col items-center justify-center rounded-2xl border border-emerald-300/35 text-white shadow-lg transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50 ${
            aiGlow === 'buy' ? 'ai-glow-buy' : ''
          }`}
          style={{
            background: 'linear-gradient(180deg,#10b981 0%,#059669 60%,#047857 100%)',
            boxShadow: '0 8px 22px -8px rgba(16,185,129,0.65), 0 1px 0 rgba(255,255,255,0.22) inset',
          }}
        >
          <span className="flex items-center gap-1.5 text-[14px] font-black uppercase tracking-wider leading-none">
            <span>↗</span>
            {busySide === 'buy' ? '…' : t('buyTrade')}
          </span>
          <span className="num mt-1 font-mono text-[11px] font-bold opacity-95">
            {ask > 0 ? formatNumber(ask, priceDecimals, language) : '—'}
          </span>
        </button>

        <button
          type="button"
          disabled={busySide !== null}
          onClick={() => {
            if (isMarginMode) void executeOrder('sell');
            else openSellModal();
          }}
          className={`flex h-[54px] flex-col items-center justify-center rounded-2xl border border-rose-400/35 text-white shadow-lg transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50 ${
            aiGlow === 'sell' ? 'ai-glow-sell' : ''
          }`}
          style={{
            background: 'linear-gradient(180deg,#f43f5e 0%,#e11d48 60%,#be123c 100%)',
            boxShadow: '0 8px 22px -8px rgba(225,29,72,0.65), 0 1px 0 rgba(255,255,255,0.22) inset',
          }}
        >
          <span className="flex items-center gap-1.5 text-[14px] font-black uppercase tracking-wider leading-none">
            <span>↘</span>
            {busySide === 'sell' ? '…' : t('sellTrade')}
          </span>
          <span className="num mt-1 font-mono text-[11px] font-bold opacity-95">
            {bid > 0 ? formatNumber(bid, priceDecimals, language) : '—'}
          </span>
        </button>
      </div>

      {/* Inline feedback */}
      {error && (
        <p role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-rose-300">
          {error}
        </p>
      )}
      {toast && (
        <p
          role="status"
          className="rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold"
          style={{
            borderColor:
              toast.kind === 'ok'
                ? 'color-mix(in srgb, var(--positive) 40%, transparent)'
                : 'color-mix(in srgb, var(--negative) 40%, transparent)',
            background:
              toast.kind === 'ok'
                ? 'color-mix(in srgb, var(--positive) 12%, transparent)'
                : 'color-mix(in srgb, var(--negative) 12%, transparent)',
            color: 'var(--text-primary)',
          }}
        >
          {toast.kind === 'ok' ? '✓ ' : '⚠ '}
          {toast.text}
        </p>
      )}

      {/* Sell popup modal: choose exact amount or percentage to sell */}
      {sellOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label={`${t('sellTrade')} ${base}`}
        >
          <button
            type="button"
            aria-label="Close"
            onClick={() => setSellOpen(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
          />
          <div className="rise relative w-full max-w-sm rounded-t-3xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] p-5 shadow-2xl sm:rounded-3xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-bold text-[color:var(--text-primary)]">
                  {t('sellTrade')} {base}
                </h3>
                <p className="num mt-0.5 font-mono text-[11px] text-[color:var(--text-muted)]">
                  Disponible : {fmtAmt(base, baseBalance)} {base} · 1 {base} ={' '}
                  {bid > 0 ? formatNumber(bid, priceDecimals, language) : '—'} {quote}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSellOpen(false)}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                {t('amountShort')}
              </span>
              <div className="flex overflow-hidden rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-0.5">
                {(['quote', 'base'] as const).map((unit) => {
                  const code = unit === 'quote' ? userUnitCode : base;
                  const active = sellUnit === unit;
                  return (
                    <button
                      key={unit}
                      type="button"
                      aria-pressed={active}
                      onClick={() => switchSellUnit(unit)}
                      className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-black transition ${
                        active
                          ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                          : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                      }`}
                    >
                      {code}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="relative mt-1.5">
              <input
                autoFocus
                inputMode="decimal"
                value={sellInput}
                onChange={(e) => {
                  setSellInput(e.target.value);
                  setSellError('');
                }}
                placeholder="0"
                className="field num pr-16 font-mono text-[20px] font-bold"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[12px] font-bold uppercase text-[color:var(--text-muted)]">
                {sellUnit === 'quote' ? userUnitCode : base}
              </span>
            </div>

            {/* Percentage quick chips */}
            <div className="mt-2.5 grid grid-cols-4 gap-1.5">
              {[0.25, 0.5, 0.75, 1].map((pct) => {
                const active = Math.abs(sellSliderPct - pct * 100) < 1;
                return (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => applySellPct(pct)}
                    className={`num h-8 rounded-lg border font-mono text-[11px] font-bold transition ${
                      active
                        ? 'border-transparent bg-rose-500 text-white'
                        : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:border-rose-400'
                    }`}
                  >
                    {Math.round(pct * 100)}%
                  </button>
                );
              })}
            </div>

            {/* Percentage slider */}
            <div className="mt-3">
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(sellSliderPct)}
                aria-label="Pourcentage à vendre"
                onChange={(e) => applySellPct(Number(e.target.value) / 100)}
                className="w-full accent-rose-500"
              />
              <div className="num flex justify-between font-mono text-[10px] font-semibold text-[color:var(--text-muted)]">
                <span>0%</span>
                <span className="text-rose-400">{Math.round(sellSliderPct)}%</span>
                <span>100%</span>
              </div>
            </div>

            {/* Receive summary */}
            <div className="mt-3 flex items-center justify-between rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-3 py-2 text-[12px]">
              <span className="text-[color:var(--text-muted)]">{t('youReceive')}</span>
              <span className="num font-mono font-bold text-[color:var(--positive)]">
                {sellBaseFromModal > 0 && bid > 0
                  ? fmtQuoteMoney(quote, sellBaseFromModal * bid)
                  : '—'}
              </span>
            </div>

            {sellError && (
              <p role="alert" className="mt-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11px] font-semibold text-rose-300">
                {sellError}
              </p>
            )}

            <button
              type="button"
              disabled={busySide === 'sell' || sellBaseFromModal <= 0 || baseBalance <= 0}
              onClick={() => void executeOrder('sell', sellBaseFromModal)}
              className="mt-4 flex h-12 w-full items-center justify-center rounded-2xl text-[15px] font-black uppercase tracking-wider text-white shadow-lg transition hover:brightness-110 active:scale-[0.98] disabled:opacity-45"
              style={{
                background: 'linear-gradient(180deg,#f43f5e 0%,#e11d48 60%,#be123c 100%)',
              }}
            >
              {busySide === 'sell'
                ? '…'
                : sellBaseFromModal > 0
                  ? `${t('sellTrade')} ${fmtAmt(base, sellBaseFromModal)} ${base}`
                  : `${t('sellTrade')} ${base}`}
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
