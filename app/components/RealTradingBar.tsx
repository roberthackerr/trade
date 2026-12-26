'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import { API_BASE_PATH, formatNumber, type AssetCode, type PairQuote } from '../lib/fx';
import { fromMga, mgaRateOf, pairDecimals, pairRate, type AnyCurrency } from '../lib/pairs';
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

interface RealTradingBarProps {
  /** Asset being bought/sold, e.g. USD. */
  base: AnyCurrency;
  /** Currency used to pay / received, e.g. EUR or MGA. */
  quote: AnyCurrency;
  quotes: Record<AssetCode, PairQuote> | null;
  /** Live WebSocket overrides so SELL/BUY & Current Trade update tick by tick. */
  liveMid?: number;
  liveBid?: number;
  liveAsk?: number;
  liveDir?: 'up' | 'down' | 'flat';
  /** 'fixed' = floating bar (chart page); 'static' = in-flow panel (/trade). */
  variant?: 'fixed' | 'static';
}

const FALLBACK_DURATIONS = [15, 60, 300, 900, 3_600, 86_400, 604_800, 2_592_000];
const FALLBACK_MARGIN_DURATIONS = [...DEFAULT_MARGIN_DURATIONS];

const SELL_SPARKLES = [
  { left: '6%', top: '62%', dx: -12, dy: -18, color: '#fbbf24', delay: 0 },
  { left: '18%', top: '28%', dx: -8, dy: -22, color: '#34d399', delay: 40 },
  { left: '34%', top: '74%', dx: 4, dy: -20, color: '#fb7185', delay: 20 },
  { left: '52%', top: '22%', dx: 10, dy: -18, color: '#fbbf24', delay: 60 },
  { left: '70%', top: '68%', dx: 12, dy: -22, color: '#34d399', delay: 10 },
  { left: '86%', top: '36%', dx: 14, dy: -16, color: '#fb7185', delay: 50 },
];

function durationLabel(sec: number, language: 'mg' | 'fr' | 'en'): string {
  return durationShortLabel(sec, language);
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

type LivePositionItem =
  | { kind: 'timed'; trade: TradeView }
  | { kind: 'leverage'; position: LeveragePositionView };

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

function trimAmount(value: number, code: AnyCurrency): string {
  if (!(value > 0)) return '';
  if (code === 'MGA') return String(Math.floor(value));
  return String(Math.floor(value * 1_000_000) / 1_000_000);
}

/**
 * Real-money trading bar for any pair: buys/sells `base` against `quote`
 * via POST /api/trade (server-side bid/ask execution). MGA balances and
 * every foreign-currency balance live in the same wallet.
 */
export default function RealTradingBar({
  base,
  quote,
  quotes,
  liveMid,
  liveBid,
  liveAsk,
  liveDir = 'flat',
  variant = 'fixed',
}: RealTradingBarProps) {
  const { t, tf, language } = useLanguage();
  const { walletCurrency } = useMarket();
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [trades, setTrades] = useState<TradeView[]>([]);
  const [leveragePositions, setLeveragePositions] = useState<LeveragePositionView[]>([]);
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [durations, setDurations] = useState<number[]>(FALLBACK_DURATIONS);
  const [marginDurations, setMarginDurations] = useState<number[]>(FALLBACK_MARGIN_DURATIONS);
  const [strategy, setStrategy] = useState<TradeStrategy>('margin');
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [demo, setDemo] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [sheet, setSheet] = useState<'buy' | 'sell' | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [inputMode, setInputMode] = useState<'base' | 'quote'>('base');
  const [defaultPct, setDefaultPct] = useState<number>(0.25);
  const [durationSec, setDurationSec] = useState(15);
  const [leverage, setLeverage] = useState(100);
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [sellStage, setSellStage] = useState<'idle' | 'suspense' | 'reveal'>('idle');
  const [suspenseStep, setSuspenseStep] = useState(0);
  const toastTimer = useRef<number | null>(null);
  const sellStageTimer = useRef<number | null>(null);
  const suspenseTimer = useRef<number | null>(null);
  const hasLoadedRef = useRef(false);
  const loadSeqRef = useRef(0);
  const expiryTriggeredRef = useRef<Set<string>>(new Set());

  const activeDurations = strategy === 'margin' ? marginDurations : durations;

  // Keep the selected validity when the admin-configured durations change.
  // Margin is fixed-expiry only (no 0 / open-ended holding); default 15 s.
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

  const loadPortfolio = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setRefreshing(true);
    try {
      const response = await fetch(`${API_BASE_PATH}/api/trade`, { cache: 'no-store' });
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
      if (Array.isArray(data.site?.marginDurations) && data.site.marginDurations.length > 0) {
        setMarginDurations(data.site.marginDurations);
      } else if (Array.isArray(data.marginDurations) && data.marginDurations.length > 0) {
        setMarginDurations(data.marginDurations);
      }
      setLoadError('');
      setLoaded(true);
    } catch (cause) {
      if (seq !== loadSeqRef.current) return;
      // Keep the last known balance on a transient refresh failure; only
      // surface an error when nothing could be loaded yet.
      if (!hasLoadedRef.current) {
        setLoadError(cause instanceof Error ? cause.message : 'Balance unavailable');
      }
    } finally {
      if (seq === loadSeqRef.current) setRefreshing(false);
    }
  }, []);

  const hasOpenTimed = trades.some(
    (trade) => trade.side === 'buy' && trade.expiryStatus === 'open' && !!trade.expiresAt,
  );
  const hasOpenLeverage = leveragePositions.some((pos) => pos.status === 'open');
  const hasActivePositions = hasOpenTimed || hasOpenLeverage;

  useEffect(() => {
    void loadPortfolio();
    const onFocus = () => void loadPortfolio();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadPortfolio();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void loadPortfolio();
    };
    const onDemoChange = () => void loadPortfolio();
    const onSiteChange = () => void loadPortfolio();
    // Live balance refresh: poll while visible so /chart balances track
    // trades made elsewhere (other tab/page) without a manual reload.
    // Timed positions poll faster so the auto-close after expiry is seen fast.
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadPortfolio();
    }, hasActivePositions ? 4000 : 10000);
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('arx-demo-mode-changed', onDemoChange);
    window.addEventListener('arx-site-changed', onSiteChange);
    return () => {
      window.clearInterval(poll);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('arx-demo-mode-changed', onDemoChange);
      window.removeEventListener('arx-site-changed', onSiteChange);
    };
  }, [loadPortfolio, hasActivePositions]);

  // 1-second tick for position countdowns and live PnL only while needed.
  useEffect(() => {
    if (!hasActivePositions) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const id = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [hasActivePositions]);

  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheet(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sheet]);

  // Auto-retry when the first portfolio load failed (transient network).
  useEffect(() => {
    if (!loadError || loaded) return;
    const id = window.setTimeout(() => void loadPortfolio(), 4000);
    return () => window.clearTimeout(id);
  }, [loadError, loaded, loadPortfolio]);

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    if (sellStageTimer.current) window.clearTimeout(sellStageTimer.current);
    if (suspenseTimer.current) window.clearTimeout(suspenseTimer.current);
  }, []);

  const rate = pairRate(quotes, base, quote);
  const mid = liveMid && liveMid > 0 ? liveMid : rate?.mid ?? 0;
  const ask = liveAsk && liveAsk > 0 ? liveAsk : rate?.ask ?? mid;
  const bid = liveBid && liveBid > 0 ? liveBid : rate?.bid ?? mid;
  const spreadAbs = ask > bid && bid > 0 ? ask - bid : 0;
  const spreadPct = mid > 0 && spreadAbs > 0 ? (spreadAbs / mid) * 100 : 0;
  const priceDecimals = pairDecimals(mid || 1);

  const baseBalance = balances[base] ?? 0;
  const quoteBalance = balances[quote] ?? 0;
  const tradingEnabled = site?.tradingEnabled !== false;
  const pairDisabled = isPairDisabled(site, base, quote);
  const displayCode: AnyCurrency =
    walletCurrency === 'MGA' || mgaRateOf(quotes, walletCurrency) > 0 ? walletCurrency : 'MGA';

  const fmtAmt = (code: AnyCurrency, value: number) => {
    const decimals = code === 'MGA' ? 0 : Math.abs(value) >= 100 ? 2 : Math.abs(value) >= 1 ? 4 : 6;
    return formatNumber(value, decimals, language);
  };
  const fmtDisplayMga = (vMga: number): string => {
    const v = fromMga(vMga, quotes, displayCode);
    const decimals =
      displayCode === 'MGA' ? 0 : Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 1 ? 2 : 6;
    return formatNumber(v, decimals, language);
  };

  const rateMgaOf = (code: AnyCurrency, kind: 'bid' | 'mid' | 'ask' = 'bid'): number => {
    if (code === 'MGA') return 1;
    const q = quotes?.[code as AssetCode];
    if (!q) return 0;
    return kind === 'ask' ? q.askMga : kind === 'bid' ? q.bidMga : q.rateMga;
  };
  const fmtQuoteAmount = (amount: number): string => {
    if (quote === displayCode) return `${fmtAmt(quote, amount)} ${quote}`;
    const rate = quote === 'MGA' ? 1 : rateMgaOf(quote, 'mid') || rateMgaOf(quote, 'bid');
    return `${fmtDisplayMga(amount * rate)} ${displayCode}`;
  };
  const fmtQuoteBoth = (amount: number): string =>
    quote === displayCode
      ? `${fmtAmt(quote, amount)} ${quote}`
      : `${fmtAmt(quote, amount)} ${quote} ≈ ${fmtQuoteAmount(amount)}`;
  const quoteBidMga = rateMgaOf(quote, 'bid');
  const quoteMidMga = rateMgaOf(quote, 'mid');
  // Live MGA value of 1 base unit using the current pair's live bid when
  // available (real-time PnL after a buy), otherwise the quote snapshot.
  // The quote leg is converted at mid so the corridor spread is not charged
  // a second time inside the PnL of a non-MGA cross (BTC/USD, XAU/USD...).
  const liveBaseBidMga =
    bid > 0
      ? bid * (quote === 'MGA' ? 1 : quoteMidMga || quoteBidMga || 0)
      : 0;

  const portfolio = useMemo(() => {
    let holdingsValue = 0;
    let costBasis = 0;
    for (const h of holdings) {
      const qty = balances[h.currency] ?? h.amount;
      const q = quotes?.[h.currency as AssetCode];
      const bidMga =
        h.currency === base && liveBaseBidMga > 0
          ? liveBaseBidMga
          : q?.bidMga ?? q?.rateMga ?? h.avgRateMga ?? 0;
      holdingsValue += qty * bidMga;
      if (h.avgRateMga) costBasis += qty * h.avgRateMga;
    }
    const pnlMga = costBasis > 0 ? holdingsValue - costBasis : null;
    const pnlPct = costBasis > 0 ? ((holdingsValue - costBasis) / costBasis) * 100 : null;
    return { holdingsValue, costBasis, pnlMga, pnlPct };
  }, [balances, holdings, quotes, base, liveBaseBidMga]);

  const secondaryCodes = Array.from(
    new Set<AnyCurrency>([
      base,
      ...(quote !== 'MGA' ? [quote] : []),
      ...Object.entries(balances)
        .filter(([code, value]) => code !== 'MGA' && value > 0)
        .map(([code]) => code as AnyCurrency),
    ]),
  ).filter((code) => code !== displayCode && (code !== 'MGA' || base === 'MGA'));
  const totalApproxMga = (balances.MGA ?? 0) + portfolio.holdingsValue;

  // Open timed positions (most relevant to the current pair first).
  const openTimed = useMemo(
    () =>
      trades
        .filter(
          (trade) =>
            trade.side === 'buy' &&
            trade.expiryStatus === 'open' &&
            !!trade.expiresAt &&
            (balances[trade.base] ?? 0) > 0,
        )
        .sort((a, b) => {
          const aCurrent = a.base === base && a.quote === quote ? 0 : 1;
          const bCurrent = b.base === base && b.quote === quote ? 0 : 1;
          if (aCurrent !== bCurrent) return aCurrent - bCurrent;
          return (a.expiresAt ?? 0) - (b.expiresAt ?? 0);
        }),
    [trades, balances, base, quote],
  );

  // Open leveraged positions (most relevant to the current pair first).
  const openLeverage = useMemo(
    () =>
      leveragePositions
        .filter((pos) => pos.status === 'open')
        .sort((a, b) => {
          const aCurrent = a.base === base && a.quote === quote ? 0 : 1;
          const bCurrent = b.base === base && b.quote === quote ? 0 : 1;
          if (aCurrent !== bCurrent) return aCurrent - bCurrent;
          return (
            (a.expiresAt ?? Number.MAX_SAFE_INTEGER) -
            (b.expiresAt ?? Number.MAX_SAFE_INTEGER)
          );
        }),
    [leveragePositions, base, quote],
  );

  // Live position popup: timed spot positions + open leveraged positions.
  const livePositions = useMemo<LivePositionItem[]>(
    () => {
      const items: LivePositionItem[] = [
        ...openTimed.map((trade) => ({ kind: 'timed' as const, trade })),
        ...openLeverage.map((position) => ({ kind: 'leverage' as const, position })),
      ];
      return items.sort((a, b) => {
        const aPos = a.kind === 'timed' ? a.trade : a.position;
        const bPos = b.kind === 'timed' ? b.trade : b.position;
        const aCurrent = aPos.base === base && aPos.quote === quote ? 0 : 1;
        const bCurrent = bPos.base === base && bPos.quote === quote ? 0 : 1;
        if (aCurrent !== bCurrent) return aCurrent - bCurrent;
        const aExp = aPos.expiresAt ?? Number.MAX_SAFE_INTEGER;
        const bExp = bPos.expiresAt ?? Number.MAX_SAFE_INTEGER;
        return aExp - bExp;
      });
    },
    [openTimed, openLeverage, base, quote],
  );

  // When the countdown reaches zero, trigger the lazy server-side close and
  // refresh the portfolio so the user sees the money come back.
  useEffect(() => {
    if (!openTimed.length && !openLeverage.length) return;
    let scheduled = false;
    for (const position of [...openTimed, ...openLeverage]) {
      if (
        position.expiresAt &&
        nowSec >= position.expiresAt &&
        !expiryTriggeredRef.current.has(position.id)
      ) {
        expiryTriggeredRef.current.add(position.id);
        scheduled = true;
      }
    }
    if (!scheduled) return;
    const id = window.setTimeout(() => void loadPortfolio(), 700);
    return () => window.clearTimeout(id);
  }, [openTimed, openLeverage, nowSec, loadPortfolio]);

  const baseHolding = holdings.find((h) => h.currency === base);
  const holdingBidMga =
    liveBaseBidMga > 0 ? liveBaseBidMga : rateMgaOf(base, 'bid') || baseHolding?.avgRateMga || 0;
  const holdingValueMga = baseBalance * holdingBidMga;
  const holdingCostMga = baseHolding?.avgRateMga ? baseBalance * baseHolding.avgRateMga : null;
  const holdingPnlMga = holdingCostMga !== null ? holdingValueMga - holdingCostMga : null;
  const holdingPnlPct =
    holdingCostMga && holdingCostMga > 0 && holdingPnlMga !== null
      ? (holdingPnlMga / holdingCostMga) * 100
      : null;
  // The compact P&L shown next to the balance follows the active position
  // (the base asset of the current pair) tick-by-tick. Once the position is
  // closed (flat on this pair) it returns to 0 — leftover quote-currency
  // dust (e.g. USD funding remainder) must not leave a permanent negative
  // offset after a timed position expires.
  const displayedPnlPct =
    baseBalance > 0 && holdingPnlPct !== null ? holdingPnlPct : 0;

  const durationOptions = useMemo(
    () =>
      strategy === 'margin'
        ? activeDurations.filter((sec) => sec > 0)
        : [0, ...activeDurations.filter((sec) => sec > 0)],
    [strategy, activeDurations],
  );

  // Apply an AI recommendation coming from the AI panel: choose the strategy
  // and validity, then open the matching order sheet.
  useEffect(() => {
    const onApplySignal = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          base?: string;
          quote?: string;
          side?: 'buy' | 'sell';
          durationSec?: number;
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
        requestedStrategy === 'margin' &&
        Math.max(1, site?.maxLeverage ?? 1) < 2
          ? 'spot'
          : requestedStrategy;
      setStrategy(nextStrategy);
      if (nextStrategy === 'margin') {
        const maxLev = Math.max(2, site?.maxLeverage ?? 2);
        const requestedLeverage = Number(detail.leverage);
        setLeverage(
          Number.isFinite(requestedLeverage) && requestedLeverage >= 2
            ? Math.min(Math.max(2, Math.round(requestedLeverage)), maxLev)
            : 2,
        );
      }
      const allowed = nextStrategy === 'margin' ? marginDurations : durations;
      const positives = allowed.filter((d) => d > 0);
      const rawSec =
        typeof detail.durationSec === 'number' ? detail.durationSec : Number.NaN;
      if (nextStrategy === 'spot' && rawSec === 0) {
        setDurationSec(0);
      } else if (positives.length > 0) {
        // Snap to the closest admin-allowed duration instead of dropping it.
        const target = Number.isFinite(rawSec) && rawSec > 0 ? rawSec : positives[0];
        let best = positives[0];
        let bestDiff = Infinity;
        for (const d of positives) {
          const diff = Math.abs(d - target);
          if (diff < bestDiff) {
            bestDiff = diff;
            best = d;
          }
        }
        setDurationSec(best);
      }
      if (detail.side === 'sell') setSheet('sell');
      else if (detail.side === 'buy') setSheet('buy');
    };
    window.addEventListener('arx-ai-apply-signal', onApplySignal);
    return () => window.removeEventListener('arx-ai-apply-signal', onApplySignal);
  }, [base, quote, durations, marginDurations, strategy, site]);

  function tradeLive(trade: TradeView) {
    const isCurrentPair = trade.base === base && trade.quote === quote;
    const tradeQuoteMid = rateMgaOf(trade.quote, 'mid');
    const baseBid =
      isCurrentPair && bid > 0
        ? bid * (trade.quote === 'MGA' ? 1 : tradeQuoteMid || 1)
        : rateMgaOf(trade.base, 'bid');
    const valueMga = trade.amount * baseBid;
    const currentPrice =
      isCurrentPair && bid > 0 ? bid : tradeQuoteMid > 0 ? baseBid / tradeQuoteMid : 0;
    const pnlMga = valueMga - trade.totalMga;
    const pnlPct = trade.totalMga > 0 ? (pnlMga / trade.totalMga) * 100 : 0;
    const remaining = trade.expiresAt ? Math.max(0, trade.expiresAt - nowSec) : 0;
    const totalSec = trade.expiresAt ? Math.max(1, trade.expiresAt - trade.createdAt) : 1;
    const progress = Math.max(0, Math.min(100, (remaining / totalSec) * 100));
    return { valueMga, currentPrice, pnlMga, pnlPct, remaining, progress };
  }

  function leverageLive(position: LeveragePositionView) {
    const isCurrentPair = position.base === base && position.quote === quote;
    const positionSide = position.side === 'short' ? 'short' : 'long';
    const quoteMid = position.quote === 'MGA' ? 1 : rateMgaOf(position.quote, 'mid') || 1;
    const livePrice = positionSide === 'short' ? ask : bid;
    const baseMga =
      isCurrentPair && livePrice > 0
        ? livePrice * quoteMid
        : rateMgaOf(position.base, positionSide === 'short' ? 'ask' : 'bid');
    const valueMga = position.amount * baseMga;
    const currentPrice =
      isCurrentPair && livePrice > 0
        ? livePrice
        : quoteMid > 0
          ? baseMga / quoteMid
          : position.entryRate;
    const pnlMga =
      positionSide === 'short'
        ? position.totalMga - valueMga
        : valueMga - position.totalMga;
    const marginMga =
      position.totalMga > 0
        ? position.totalMga / Math.max(1, position.leverage)
        : position.marginQuote * quoteMid;
    const pnlPct = marginMga > 0 ? (pnlMga / marginMga) * 100 : 0;
    const remaining = position.expiresAt
      ? Math.max(0, position.expiresAt - nowSec)
      : null;
    const totalSec = position.expiresAt
      ? Math.max(1, position.expiresAt - position.openedAt)
      : 1;
    const progress =
      position.expiresAt && remaining !== null
        ? Math.max(0, Math.min(100, (remaining / totalSec) * 100))
        : 0;
    return { valueMga, currentPrice, pnlMga, pnlPct, remaining, progress };
  }

  const rawInputValue = useMemo(() => {
    const v = Number(amountInput.replace(',', '.').replace(/[^\d.]/g, ''));
    return Number.isFinite(v) && v > 0 ? v : 0;
  }, [amountInput]);

  // Funding availability: the quote balance first, then the user's
  // wallet-currency cash converted at the live rate, then the MGA account
  // when the quote is foreign (server auto-funds the exact shortfall).
  const mgaBalance = balances.MGA ?? 0;
  const quoteAskMga =
    quote === 'MGA'
      ? 1
      : quotes?.[quote as AssetCode]?.askMga ?? quotes?.[quote as AssetCode]?.rateMga ?? 0;
  const walletCashBalance = displayCode === 'MGA' ? mgaBalance : balances[displayCode] ?? 0;
  let effectiveQuoteBalance = quoteBalance;
  if (displayCode !== 'MGA' && displayCode !== quote) {
    const rateToQuote = pairRate(quotes, displayCode, quote)?.bid ?? 0;
    if (rateToQuote > 0) effectiveQuoteBalance += walletCashBalance * rateToQuote * 0.995;
  }
  if (quote !== 'MGA' && quoteAskMga > 0) {
    effectiveQuoteBalance += (mgaBalance * 0.995) / quoteAskMga;
  }
  const cashAvailableMga =
    mgaBalance +
    (displayCode === 'MGA'
      ? 0
      : walletCashBalance * (rateMgaOf(displayCode, 'bid') || mgaRateOf(quotes, displayCode)));
  // Admin-configured minimums: global (or per-pair override) MGA order value
  // plus a global minimum base quantity in micro-units.
  const pairMinMga = minTotalMgaForPair(site, base, quote);
  const minBaseMicroSetting = site?.minBaseMicro ?? DEFAULT_MIN_BASE_MICRO;
  const quoteAskMgaValue =
    quote === 'MGA' ? 1 : quoteAskMga || quoteMidMga || 0;
  const quoteMidMgaValue = quote === 'MGA' ? 1 : quoteMidMga || quoteAskMga || 0;
  const baseAskMga = ask * quoteAskMgaValue;
  const baseBidMga = bid * quoteMidMgaValue;
  const minByMga =
    sheet === 'sell'
      ? baseBidMga > 0
        ? pairMinMga / baseBidMga
        : 0
      : baseAskMga > 0
        ? pairMinMga / baseAskMga
        : 0;
  const minBaseAmount = Math.max(minBaseMicroSetting / 1_000_000, minByMga);
  const minBaseLabel = formatNumber(
    minBaseAmount,
    base === 'MGA' ? 0 : minBaseAmount >= 1 ? 4 : 6,
    language,
  );

  const maxLeverage = Math.max(1, site?.maxLeverage ?? 1);
  const marginAvailable = maxLeverage >= 2;
  const allowedLeverages = useMemo(
    () => marginLeverageOptions(maxLeverage),
    [maxLeverage],
  );
  const isMarginMode = strategy === 'margin' && marginAvailable;
  const activeLeverage =
    isMarginMode && (sheet === 'buy' || sheet === 'sell')
      ? Math.min(Math.max(2, leverage), maxLeverage)
      : 1;
  const isMarginShort = sheet === 'sell' && isMarginMode;
  const marginDurationValid = durationSec > 0 && marginDurations.includes(durationSec);

  const activeInputMode: 'base' | 'quote' =
    (sheet === 'buy' || isMarginShort) && inputMode === 'quote' ? 'quote' : 'base';
  const entryPrice = sheet === 'sell' ? bid : ask;
  const parsedAmount = useMemo(() => {
    if (!(rawInputValue > 0)) return 0;
    if (activeInputMode === 'quote') {
      if (!(entryPrice > 0)) return 0;
      // Quote amount is the margin spent: exposure = spend x leverage.
      const baseUnits = (rawInputValue * activeLeverage) / entryPrice;
      const precision = base === 'MGA' ? 1 : 1_000_000;
      return Math.floor(baseUnits * precision) / precision;
    }
    return rawInputValue;
  }, [rawInputValue, activeInputMode, activeLeverage, entryPrice, base]);
  const inputCode: AnyCurrency =
    (sheet === 'buy' || isMarginShort) && activeInputMode === 'quote' ? quote : base;
  const marginEstimate =
    activeLeverage > 1 ? (parsedAmount * entryPrice) / activeLeverage : parsedAmount * entryPrice;
  const marginMgaEstimate = marginEstimate * quoteMidMgaValue;
  const belowMinimum =
    parsedAmount > 0 &&
    (parsedAmount + 1e-12 < minBaseAmount ||
      (isMarginMode &&
        quoteMidMgaValue > 0 &&
        marginMgaEstimate + 1e-6 < pairMinMga));

  const calc = useMemo(() => {
    if (sheet === 'buy') {
      const notional = parsedAmount * ask;
      const margin = activeLeverage > 1 ? notional / activeLeverage : notional;
      const marginMga = margin * quoteMidMgaValue;
      return {
        cost: margin,
        notional,
        margin,
        valid:
          tradingEnabled &&
          !pairDisabled &&
          (!isMarginMode || marginDurationValid) &&
          parsedAmount + 1e-12 >= minBaseAmount &&
          (quoteMidMgaValue <= 0 || marginMga + 1e-6 >= pairMinMga) &&
          ask > 0 &&
          margin <= effectiveQuoteBalance + 1e-9,
        otherCode: quote,
        otherAmount: margin,
      };
    }
    if (isMarginShort) {
      const notional = parsedAmount * bid;
      const margin = activeLeverage > 1 ? notional / activeLeverage : notional;
      const marginMga = margin * quoteMidMgaValue;
      return {
        cost: margin,
        notional,
        margin,
        valid:
          tradingEnabled &&
          !pairDisabled &&
          bid > 0 &&
          marginDurationValid &&
          parsedAmount + 1e-12 >= minBaseAmount &&
          (quoteMidMgaValue <= 0 || marginMga + 1e-6 >= pairMinMga) &&
          margin <= effectiveQuoteBalance + 1e-9,
        otherCode: quote,
        otherAmount: margin,
      };
    }
    const receive = parsedAmount * bid;
    return {
      cost: receive,
      notional: receive,
      margin: receive,
      valid:
        tradingEnabled &&
        !pairDisabled &&
        parsedAmount + 1e-12 >= minBaseAmount &&
        bid > 0 &&
        parsedAmount <= baseBalance + 1e-9,
      otherCode: quote,
      otherAmount: receive,
    };
  }, [sheet, isMarginShort, isMarginMode, marginDurationValid, parsedAmount, ask, bid, activeLeverage, effectiveQuoteBalance, baseBalance, quote, minBaseAmount, quoteMidMgaValue, pairMinMga, tradingEnabled, pairDisabled]);

  // Inline explanation so a disabled order button never looks broken.
  let sheetHint: string | null = null;
  let sheetHintIsNote = false;
  if (!tradingEnabled) {
    sheetHint = t('tradingSuspended');
  } else if (pairDisabled) {
    sheetHint = t('pairDisabled');
  } else if (sheet === 'buy') {
    if (isMarginMode && !marginDurationValid) {
      sheetHint = 'Durée Margin obligatoire : choisissez une durée fixe autorisée.';
    } else if (belowMinimum) {
      sheetHint = t('minAmountHint')
        .replace('{min}', minBaseLabel)
        .replace('{base}', base)
        .replace('{minValue}', fmtDisplayMga(pairMinMga))
        .replace('{currency}', displayCode);
    } else if (parsedAmount > 0 && calc.otherAmount > effectiveQuoteBalance + 1e-9) {
      sheetHint = t('insufficientBalance');
    } else if (parsedAmount > 0 && calc.otherAmount > quoteBalance + 1e-9) {
      sheetHint = t('autoFundNote')
        .replace('{quote}', quote)
        .replace('{currency}', displayCode)
        .replace('{base}', base);
      sheetHintIsNote = true;
    }
  } else if (sheet === 'sell') {
    if (isMarginShort) {
      if (!marginDurationValid) {
        sheetHint = 'Durée Margin obligatoire : choisissez une durée fixe autorisée.';
      } else if (belowMinimum) {
        sheetHint = t('minAmountHint')
          .replace('{min}', minBaseLabel)
          .replace('{base}', base)
          .replace('{minValue}', fmtDisplayMga(pairMinMga))
          .replace('{currency}', displayCode);
      } else if (parsedAmount > 0 && calc.otherAmount > effectiveQuoteBalance + 1e-9) {
        sheetHint = t('insufficientBalance');
      } else if (parsedAmount > 0 && calc.otherAmount > quoteBalance + 1e-9) {
        sheetHint = t('autoFundNote')
          .replace('{quote}', quote)
          .replace('{currency}', displayCode)
          .replace('{base}', base);
        sheetHintIsNote = true;
      }
    } else if (baseBalance <= 0) {
      sheetHint = t('noHoldingsToSell').replace('{base}', base);
    } else if (belowMinimum) {
      sheetHint = t('minAmountHint')
        .replace('{min}', minBaseLabel)
        .replace('{base}', base)
        .replace('{minValue}', fmtDisplayMga(pairMinMga))
        .replace('{currency}', displayCode);
    } else if (parsedAmount > baseBalance + 1e-9) {
      sheetHint = t('insufficientForeign');
    }
  }

  const maxBuyBase = ask > 0 ? (effectiveQuoteBalance * activeLeverage) / ask : 0;
  const maxShortBase = bid > 0 ? (effectiveQuoteBalance * activeLeverage) / bid : 0;
  const defaultBuyAmount = maxBuyBase * defaultPct;
  const defaultTradeValueQuote = defaultBuyAmount * ask;
  const defaultDisplayBase = defaultBuyAmount > 0 ? defaultBuyAmount : baseBalance * defaultPct;

  const sheetTotal =
    sheet === 'buy' ? maxBuyBase : isMarginShort ? maxShortBase : baseBalance;
  const sliderPct =
    sheetTotal > 0 ? Math.min(100, Math.max(0, (parsedAmount / sheetTotal) * 100)) : 0;
  const sellPourPct = Math.round(sliderPct);
  const balanceAfterParts: string[] = [];
  if (sheet === 'buy') {
    if (activeLeverage === 1) {
      balanceAfterParts.push(`${fmtAmt(base, baseBalance + parsedAmount)} ${base}`);
    }
    balanceAfterParts.push(
      fmtQuoteAmount(Math.max(effectiveQuoteBalance - calc.otherAmount, 0)),
    );
  } else if (sheet === 'sell') {
    if (isMarginShort) {
      balanceAfterParts.push(`${fmtAmt(base, baseBalance)} ${base}`);
      balanceAfterParts.push(
        fmtQuoteAmount(Math.max(effectiveQuoteBalance - calc.otherAmount, 0)),
      );
    } else {
      balanceAfterParts.push(
        `${fmtAmt(base, Math.max(baseBalance - parsedAmount, 0))} ${base}`,
      );
      balanceAfterParts.push(fmtQuoteAmount(quoteBalance + calc.otherAmount));
    }
  }
  const balanceAfterText = balanceAfterParts.join(' · ');

  // Percentage of a balance, bumped up to the minimum trade size when the
  // balance allows it (e.g. selling 25% of a small BTC position).
  function pctBaseAmount(total: number, pct: number): number {
    const desired = total * pct;
    return desired >= minBaseAmount ? desired : Math.min(total, minBaseAmount);
  }

  // Format a base-asset quantity in the unit currently selected in the sheet:
  // base units (e.g. BTC) or quote spend/margin (e.g. USD).
  function inputStringForBaseUnits(
    baseUnits: number,
    mode: 'base' | 'quote',
    leverageForMode: number = activeLeverage,
    price: number = sheet === 'sell' ? bid : ask,
  ): string {
    if (!(baseUnits > 0)) return '';
    if (mode === 'quote') {
      if (!(price > 0)) return '';
      return trimAmount(
        (baseUnits * price) / Math.max(1, leverageForMode),
        quote,
      );
    }
    return trimAmount(baseUnits, base);
  }

  function switchInputMode(mode: 'base' | 'quote') {
    if (mode === activeInputMode) return;
    if (mode === 'quote') {
      setAmountInput(
        parsedAmount > 0 ? inputStringForBaseUnits(parsedAmount, 'quote', activeLeverage) : '',
      );
    } else {
      setAmountInput(parsedAmount > 0 ? trimAmount(parsedAmount, base) : '');
    }
    setInputMode(mode);
  }

  function setInputForPct(pct: number) {
    if (!(sheetTotal > 0) || pct <= 0) {
      setAmountInput('');
      return;
    }
    const baseUnits = pctBaseAmount(sheetTotal, pct);
    setAmountInput(inputStringForBaseUnits(baseUnits, activeInputMode, activeLeverage));
  }

  function openSheet(side: 'buy' | 'sell') {
    setSheet(side);
    setSheetError('');
    setToast(null);
    setSellStage('idle');
    setSuspenseStep(0);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    if (sellStageTimer.current) window.clearTimeout(sellStageTimer.current);
    if (suspenseTimer.current) window.clearTimeout(suspenseTimer.current);
    if (side === 'buy') {
      const buyLeverage = isMarginMode
        ? Math.min(Math.max(2, leverage), maxLeverage)
        : 1;
      const maxBuyAtLeverage = ask > 0 ? (effectiveQuoteBalance * buyLeverage) / ask : 0;
      setAmountInput(
        inputStringForBaseUnits(
          pctBaseAmount(maxBuyAtLeverage, defaultPct),
          inputMode,
          buyLeverage,
          ask,
        ),
      );
    } else if (isMarginMode) {
      const shortLeverage = Math.min(Math.max(2, leverage), maxLeverage);
      const maxShortAtLeverage =
        bid > 0 ? (effectiveQuoteBalance * shortLeverage) / bid : 0;
      setAmountInput(
        inputStringForBaseUnits(
          pctBaseAmount(maxShortAtLeverage, defaultPct),
          inputMode,
          shortLeverage,
          bid,
        ),
      );
    } else {
      setAmountInput(inputStringForBaseUnits(pctBaseAmount(baseBalance, defaultPct), 'base'));
    }
  }

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 12000);
  }

  async function execute() {
    if (!sheet || !calc.valid || busy) return;
    const side = sheet;
    const isSell = side === 'sell';
    const marginOrder = isMarginMode;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    setBusy(true);
    setSheetError('');
    if (isSell) {
      setSellStage('suspense');
      setSuspenseStep(0);
      if (suspenseTimer.current) window.clearTimeout(suspenseTimer.current);
      suspenseTimer.current = window.setTimeout(() => setSuspenseStep(1), 420);
    }
    try {
      const response = await fetch(`${API_BASE_PATH}/api/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base,
          quote,
          side,
          strategy: marginOrder ? 'margin' : 'spot',
          amount: parsedAmount,
          durationSec: side === 'buy' || marginOrder ? durationSec : 0,
          ...(marginOrder ? { leverage: activeLeverage } : {}),
          ...(side === 'sell' && !marginOrder
            ? { convertToCurrency: displayCode }
            : {}),
        }),
      });
      const data = await readJson<{
        trade: {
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
          expiresAt?: number | null;
        };
        balances: Record<string, number>;
        holdings?: Holding[];
        leveragePosition?: LeveragePositionView;
        leveragePositions?: LeveragePositionView[];
        leveraged?: boolean;
        demo?: boolean;
        converted?: boolean;
        convertedCurrency?: string | null;
        convertedAmount?: number;
        convertedMga?: number;
        conversionError?: string | null;
      }>(response);
      if (isSell) {
        // Keep the suspense visible long enough to feel deliberate, unless
        // the user prefers reduced motion.
        const reduced =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const minSuspense = reduced ? 0 : 700;
        const elapsed =
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
        if (elapsed < minSuspense) {
          await new Promise<void>((resolve) =>
            window.setTimeout(resolve, minSuspense - elapsed),
          );
        }
      }
      setBalances(data.balances ?? balances);
      if (data.holdings) setHoldings(data.holdings);
      if (data.leveragePositions) setLeveragePositions(data.leveragePositions);
      if (typeof data.demo === 'boolean') setDemo(data.demo);
      const leveragedOpen = data.leveraged === true || !!data.leveragePosition;
      // Leveraged positions live in leveragePositions (not wallet_trades), so
      // only spot/timed trades belong in the spot trades list.
      if (!leveragedOpen) {
        const newTrade: TradeView = {
          id: data.trade.id,
          base: data.trade.base,
          quote: data.trade.quote,
          strategy: data.trade.strategy ?? strategy,
          side: data.trade.side,
          amount: data.trade.amount,
          quoteAmount: data.trade.quoteAmount,
          rate: data.trade.rate,
          totalMga: data.trade.totalMga,
          createdAt: data.trade.createdAt ?? Math.floor(Date.now() / 1000),
          expiresAt: data.trade.expiresAt ?? null,
          expiryStatus: data.trade.expiresAt ? 'open' : null,
          closedAt: null,
          closeRate: null,
        };
        setTrades((prev) => [newTrade, ...prev.filter((trade) => trade.id !== newTrade.id)].slice(0, 50));
      }
      setNowSec(Math.floor(Date.now() / 1000));
      hasLoadedRef.current = true;
      setLoaded(true);
      setLoadError('');
      setSheet(null);
      const timedSuffix =
        side === 'buy' || marginOrder
          ? data.trade.expiresAt
            ? ` · ⏱ ${durationLabel(durationSec, language)}`
            : ` · ${t('durationNone')}`
          : '';
      const strategySuffix =
        side === 'buy' || marginOrder
          ? ` · ${
              marginOrder
                ? `${t('strategyMargin')} ${
                    side === 'sell' ? t('positionShort') : t('positionLong')
                  }`
                : t('strategySpot')
            }`
          : '';
      const quoteSide = data.conversionError
        ? `${fmtAmt(data.trade.quote, data.trade.quoteAmount)} ${data.trade.quote}`
        : fmtQuoteAmount(data.trade.quoteAmount);
      const convertedSuffix =
        data.converted &&
        data.convertedAmount &&
        data.convertedCurrency &&
        data.convertedCurrency !== displayCode
          ? ` · +${fmtAmt(data.convertedCurrency as AnyCurrency, data.convertedAmount)} ${data.convertedCurrency}`
          : data.conversionError
            ? ` · ⚠ ${data.conversionError}`
            : '';
      const signBase = side === 'buy' ? '+' : '−';
      const signQuote = side === 'buy' || marginOrder ? '−' : '+';
      const openedLeverage =
        data.leveragePosition?.leverage ?? (leveragedOpen ? activeLeverage : 1);
      const levSuffix =
        leveragedOpen && openedLeverage > 1 ? ` · ${openedLeverage}x` : '';
      showToast(
        `${data.demo ? `${t('demoBadge')} · ` : ''}${isSell ? t('sellReveal') : t('tradeDone')} · ${signBase}${fmtAmt(data.trade.base, data.trade.amount)} ${data.trade.base} ↔ ${signQuote}${quoteSide}${convertedSuffix}${strategySuffix}${timedSuffix}${levSuffix}`,
      );
      // Surface any realized gain/loss notification right away as a toast.
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
      if (isSell) {
        if (suspenseTimer.current) window.clearTimeout(suspenseTimer.current);
        setSellStage('reveal');
        if (sellStageTimer.current) window.clearTimeout(sellStageTimer.current);
        sellStageTimer.current = window.setTimeout(() => setSellStage('idle'), 1800);
      }
    } catch (cause) {
      if (isSell) setSellStage('idle');
      setSheetError(cause instanceof Error ? cause.message : 'Ordre impossible.');
    } finally {
      if (suspenseTimer.current) window.clearTimeout(suspenseTimer.current);
      setBusy(false);
    }
  }

  const dirColor =
    liveDir === 'up'
      ? 'var(--positive)'
      : liveDir === 'down'
        ? 'var(--negative)'
        : 'var(--text-primary)';
  const displayPositions = livePositions.slice(0, 2);
  const extraPositions = Math.max(0, livePositions.length - displayPositions.length);

  const bar = (
    <>
      {/* Real-time money panel: big live PnL + position validity countdown */}
      {loaded && (displayPositions.length > 0 || (livePositions.length === 0 && baseBalance > 0)) && (
        <div className="pointer-events-auto overflow-hidden rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)]/94 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between gap-2 px-3 py-2 sm:px-4">
            <span
              className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider"
              style={{ color: 'var(--accent)' }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--accent)] pulse-dot" />
              {t('livePosition')}
            </span>
            <span className="flex items-center gap-1.5">
              {demo && (
                <span
                  className="rounded-md px-1.5 py-0.5 font-mono text-[9px] font-black uppercase tracking-wider"
                  style={{ background: 'color-mix(in srgb, #f59e0b 18%, transparent)', color: '#f59e0b' }}
                >
                  {t('demoBadge')}
                </span>
              )}
              <span className="rounded-md bg-[color:var(--accent-soft)] px-1.5 py-0.5 font-mono text-[9px] font-black uppercase tracking-wider text-[color:var(--accent)]">
                {t('realtime')}
              </span>
            </span>
          </div>

          {displayPositions.map((item) => {
            if (item.kind === 'timed') {
              const position = item.trade;
              const live = tradeLive(position);
              const pnlColor = live.pnlMga >= 0 ? 'var(--positive)' : 'var(--negative)';
              const dec = pairDecimals(live.currentPrice || position.rate || 1);
              const expired = live.remaining <= 0;
              const urgent = !expired && live.remaining <= 10;
              return (
                <div
                  key={position.id}
                  className="border-t border-[color:var(--border-subtle)] px-3 py-2.5 sm:px-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[color:var(--text-secondary)]">
                        <span>
                          {position.base}/{position.quote} · {fmtAmt(position.base, position.amount)} {position.base}
                        </span>
                        <span className="rounded bg-[color:var(--accent-soft)] px-1.5 py-0.5 font-mono text-[9px] font-black uppercase text-[color:var(--accent)]">
                          {position.strategy === 'margin' ? t('strategyMargin') : '1x'}
                        </span>
                      </p>
                      <p
                        className="num font-mono text-[26px] font-extrabold leading-tight tracking-tight sm:text-[30px]"
                        style={{ color: pnlColor }}
                      >
                        {live.pnlMga >= 0 ? '+' : '−'}
                        {fmtDisplayMga(Math.abs(live.pnlMga))} {displayCode}
                        <span className="ml-2 text-[15px] font-bold">
                          {live.pnlPct >= 0 ? '+' : ''}
                          {live.pnlPct.toFixed(2)}%
                        </span>
                      </p>
                      <p className="num font-mono text-[11px] text-[color:var(--text-muted)]">
                        {t('liveValue')} {fmtDisplayMga(live.valueMga)} {displayCode} · {t('entryPrice')}{' '}
                        {formatNumber(position.rate, pairDecimals(position.rate || 1), language)}{' '}
                        → {t('currentPrice')}{' '}
                        {live.currentPrice > 0
                          ? `${formatNumber(live.currentPrice, dec, language)} ${position.quote}`
                          : '—'}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                        {expired ? t('closingSoon') : t('expiresIn')}
                      </p>
                      <p
                        className="num font-mono text-[22px] font-black leading-tight tracking-tight sm:text-[24px]"
                        style={{ color: urgent ? 'var(--negative)' : 'var(--text-primary)' }}
                      >
                        {expired ? '…' : formatCountdown(live.remaining, language)}
                      </p>
                      <div className="mt-1 ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-[color:var(--bg-elevated)]">
                        <div
                          className="h-full rounded-full transition-all duration-1000 ease-linear"
                          style={{
                            width: `${live.progress}%`,
                            background: urgent ? 'var(--negative)' : 'var(--accent)',
                          }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );
            }

            const position = item.position;
            const positionSide = position.side === 'short' ? 'short' : 'long';
            const live = leverageLive(position);
            const pnlColor = live.pnlMga >= 0 ? 'var(--positive)' : 'var(--negative)';
            const dec = pairDecimals(live.currentPrice || position.entryRate || 1);
            const expired = live.remaining !== null && live.remaining <= 0;
            const urgent = !expired && live.remaining !== null && live.remaining <= 10;
            const liqPrice =
              positionSide === 'short'
                ? position.entryRate * (1 + 0.9 / Math.max(1, position.leverage))
                : position.entryRate * (1 - 0.9 / Math.max(1, position.leverage));
            return (
              <div
                key={position.id}
                className="border-t border-[color:var(--border-subtle)] px-3 py-2.5 sm:px-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[color:var(--text-secondary)]">
                      <span>
                        {position.base}/{position.quote} · {fmtAmt(position.base, position.amount)} {position.base}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-black uppercase ${
                          positionSide === 'short'
                            ? 'bg-[color:var(--negative)]/15 text-[color:var(--negative)]'
                            : 'bg-amber-400/15 text-amber-400'
                        }`}
                      >
                        ⚡ {positionSide === 'short' ? t('positionShort') : t('positionLong')}{' '}
                        {position.leverage}x
                      </span>
                    </p>
                    <p
                      className="num font-mono text-[26px] font-extrabold leading-tight tracking-tight sm:text-[30px]"
                      style={{ color: pnlColor }}
                    >
                      {live.pnlMga >= 0 ? '+' : '−'}
                      {fmtDisplayMga(Math.abs(live.pnlMga))} {displayCode}
                      <span className="ml-2 text-[15px] font-bold">
                        {live.pnlPct >= 0 ? '+' : ''}
                        {live.pnlPct.toFixed(2)}%
                      </span>
                    </p>
                    <p className="num font-mono text-[11px] text-[color:var(--text-muted)]">
                      {t('liveValue')} {fmtDisplayMga(live.valueMga)} {displayCode} · Marge{' '}
                      {fmtQuoteAmount(position.marginQuote)} · Exposition{' '}
                      {fmtQuoteAmount(position.notionalQuote)}
                    </p>
                    <p className="num mt-0.5 font-mono text-[10px] text-[color:var(--text-muted)]">
                      {t('entryPrice')}{' '}
                      {formatNumber(position.entryRate, pairDecimals(position.entryRate || 1), language)}{' '}
                      → {t('currentPrice')}{' '}
                      {live.currentPrice > 0
                        ? `${formatNumber(live.currentPrice, dec, language)} ${position.quote}`
                        : '—'}
                      {' · '}Liq ≈ {formatNumber(liqPrice, pairDecimals(liqPrice || 1), language)} {position.quote}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    {live.remaining !== null ? (
                      <>
                        <p className="font-mono text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {expired ? t('closingSoon') : t('expiresIn')}
                        </p>
                        <p
                          className="num font-mono text-[22px] font-black leading-tight tracking-tight sm:text-[24px]"
                          style={{ color: urgent ? 'var(--negative)' : 'var(--text-primary)' }}
                        >
                          {expired ? '…' : formatCountdown(live.remaining, language)}
                        </p>
                        <div className="mt-1 ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-[color:var(--bg-elevated)]">
                          <div
                            className="h-full rounded-full transition-all duration-1000 ease-linear"
                            style={{
                              width: `${live.progress}%`,
                              background: urgent ? 'var(--negative)' : 'var(--accent)',
                            }}
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="font-mono text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('positionDuration')}
                        </p>
                        <p className="num font-mono text-[15px] font-black leading-tight tracking-tight text-[color:var(--text-primary)]">
                          {t('durationNone')}
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {displayPositions.length === 0 && baseBalance > 0 && (
            <div className="border-t border-[color:var(--border-subtle)] px-3 py-2.5 sm:px-4">
              <p className="text-[11px] font-semibold text-[color:var(--text-secondary)]">
                {base}/{quote} · {fmtAmt(base, baseBalance)} {base} · {t('durationNone')}
              </p>
              <p
                className="num font-mono text-[26px] font-extrabold leading-tight tracking-tight sm:text-[30px]"
                style={{
                  color:
                    holdingPnlMga === null
                      ? 'var(--text-primary)'
                      : holdingPnlMga >= 0
                        ? 'var(--positive)'
                        : 'var(--negative)',
                }}
              >
                {fmtDisplayMga(holdingValueMga)} {displayCode}
                {holdingPnlMga !== null && (
                  <span className="ml-2 text-[15px] font-bold">
                    {holdingPnlMga >= 0 ? '+' : '−'}
                    {fmtDisplayMga(Math.abs(holdingPnlMga))} {displayCode}
                    {holdingPnlPct !== null
                      ? ` (${holdingPnlPct >= 0 ? '+' : ''}${holdingPnlPct.toFixed(2)}%)`
                      : ''}
                  </span>
                )}
              </p>
              <p className="num font-mono text-[11px] text-[color:var(--text-muted)]">
                {t('liveValue')} · {t('currentPrice')}{' '}
                {bid > 0 ? `${formatNumber(bid, priceDecimals, language)} ${quote}` : '—'}
              </p>
            </div>
          )}

          {extraPositions > 0 && (
            <p className="border-t border-[color:var(--border-subtle)] px-3 py-1.5 text-[11px] font-semibold text-[color:var(--text-muted)] sm:px-4">
              +{extraPositions} {t('livePosition')}
            </p>
          )}
        </div>
      )}

      {/* Prominent CURRENT TRADE value + default trade size strip */}
      {(!tradingEnabled || pairDisabled) && (
        <div
          role="alert"
          className="pointer-events-auto rounded-xl border px-3 py-2 text-[12px] font-semibold"
          style={{
            borderColor: 'color-mix(in srgb, var(--warning) 40%, transparent)',
            background: 'color-mix(in srgb, var(--warning) 10%, var(--bg-surface))',
            color: 'var(--text-primary)',
          }}
        >
          {pairDisabled ? t('pairDisabled') : t('tradingSuspended')}
        </div>
      )}
      <div className="pointer-events-auto overflow-hidden rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)]/92 shadow-2xl backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
          <div className="flex w-full min-w-0 items-center gap-2.5 sm:w-auto">
            <span className="flex h-7 items-center gap-1.5 rounded-lg bg-[color:var(--accent-soft)] px-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[color:var(--accent)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--accent)] pulse-dot" />
              {t('currentTrade')}
            </span>
            {demo && (
              <span
                className="rounded-md px-1.5 py-0.5 font-mono text-[9px] font-black uppercase tracking-wider"
                style={{
                  background: 'color-mix(in srgb, #f59e0b 18%, transparent)',
                  color: '#f59e0b',
                }}
                title={t('paperDemoNote')}
              >
                {t('demoBadge')}
              </span>
            )}
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span
                key={`${mid}`}
                className="price-flash num rounded px-1 font-mono text-[18px] font-extrabold tracking-tight sm:text-[22px]"
                style={{ color: dirColor }}
              >
                {liveDir === 'up' ? '▲ ' : liveDir === 'down' ? '▼ ' : ''}
                {mid > 0 ? formatNumber(mid, priceDecimals, language) : '—'}
              </span>
              <span className="text-[11px] font-bold text-[color:var(--text-muted)]">{quote}</span>
            </div>
            {spreadPct > 0 && (
              <span className="num hidden rounded-md bg-[color:var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[color:var(--text-muted)] md:inline">
                Spread {spreadPct.toFixed(3)}%
              </span>
            )}
          </div>

          {/* Prominent Default Trade Value selector */}
          <div className="flex w-full items-center justify-end gap-1.5 sm:w-auto">
            <div className="hidden flex-col items-end sm:flex">
              <span className="text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                {t('defaultTrade')}
              </span>
              <span className="num font-mono text-[12px] font-bold text-[color:var(--text-primary)]">
                {defaultDisplayBase > 0 ? `${fmtAmt(base, defaultDisplayBase)} ${base}` : `${Math.round(defaultPct * 100)}%`}
                {defaultTradeValueQuote > 0 && (
                  <span className="ml-1 text-[10px] font-normal text-[color:var(--text-muted)]">
                    ≈ {fmtQuoteAmount(defaultTradeValueQuote)}
                  </span>
                )}
              </span>
            </div>
            <div className="flex items-center gap-0.5 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-0.5">
              {[0.1, 0.25, 0.5, 1].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setDefaultPct(pct)}
                  aria-pressed={defaultPct === pct}
                  className={`num rounded-full px-2 py-1 font-mono text-[10px] font-bold transition ${
                    defaultPct === pct
                      ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                      : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  {Math.round(pct * 100)}%
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)]/45 px-3 py-1 text-[10px] sm:px-4">
          <span className="truncate text-[color:var(--text-secondary)]">
            {loadError && !loaded ? (
              <button
                type="button"
                onClick={() => void loadPortfolio()}
                disabled={refreshing}
                className="font-semibold text-[color:var(--negative)] underline disabled:opacity-60"
              >
                {refreshing ? t('balanceLoading') : `${t('balanceUnavailable')} · ${t('retry')}`}
              </button>
            ) : !loaded ? (
              <span className="text-[color:var(--text-muted)]">{t('balanceLoading')}</span>
            ) : (
              <>
                <span
                  className="mr-1.5 font-bold uppercase tracking-wide"
                  style={{ color: demo ? '#f59e0b' : 'var(--accent)' }}
                >
                  {demo ? t('paperPortfolio') : t('realPortfolio')} ·
                </span>
                <span className="num font-mono text-[16px] font-extrabold leading-none text-[color:var(--text-primary)] sm:text-[18px]">
                  {fmtDisplayMga(totalApproxMga)} {displayCode}
                </span>
                {secondaryCodes.length > 0 && (
                  <span className="num ml-2 font-mono text-[color:var(--text-muted)]">
                    {secondaryCodes.map((code, i) => (
                      <span key={code}>
                        {i > 0 ? ' · ' : ''}
                        {fmtAmt(code, balances[code] ?? 0)} {code}
                      </span>
                    ))}
                  </span>
                )}
              </>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {refreshing && loaded && (
              <span className="h-2.5 w-2.5 animate-spin rounded-full border border-[color:var(--text-muted)] border-t-transparent" aria-hidden />
            )}
            {defaultDisplayBase > 0 && (
              <span className="num font-mono font-semibold text-[color:var(--text-secondary)] sm:hidden">
                {fmtAmt(base, defaultDisplayBase)} {base}
              </span>
            )}
            {loaded && (
              <span
                className="num font-mono font-bold"
                style={{ color: displayedPnlPct >= 0 ? 'var(--positive)' : 'var(--negative)' }}
              >
                {displayedPnlPct >= 0 ? '+' : ''}
                {displayedPnlPct.toFixed(2)}%
              </span>
            )}
          </span>
        </div>
      </div>

      {/* Prominent SELL / BUY Execution Buttons */}
      <div className="pointer-events-auto grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => openSheet('sell')}
          disabled={!loaded || !!loadError || refreshing || !tradingEnabled || pairDisabled}
          className="group relative flex h-[60px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-rose-400/35 text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
          style={{
            background: 'linear-gradient(180deg,#f43f5e 0%,#e11d48 55%,#be123c 100%)',
            boxShadow: '0 10px 28px -8px rgba(225,29,72,0.65), 0 1px 0 rgba(255,255,255,0.22) inset',
          }}
        >
          <span className="flex items-center gap-1.5 text-[16px] font-black uppercase tracking-wider leading-none sm:text-[17px]">
            <span>▼</span>
            {t('sellForeign')} {base}
          </span>
          <span className="num mt-1 font-mono text-[12px] font-bold tracking-tight opacity-95">
            {bid > 0 ? `${formatNumber(bid, priceDecimals, language)} ${quote}` : '—'}
          </span>
        </button>
        <button
          type="button"
          onClick={() => openSheet('buy')}
          disabled={!loaded || !!loadError || refreshing || !tradingEnabled || pairDisabled}
          className="group relative flex h-[60px] flex-col items-center justify-center overflow-hidden rounded-2xl border border-emerald-300/35 text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
          style={{
            background: 'linear-gradient(180deg,#10b981 0%,#059669 55%,#047857 100%)',
            boxShadow: '0 10px 28px -8px rgba(16,185,129,0.65), 0 1px 0 rgba(255,255,255,0.22) inset',
          }}
        >
          <span className="flex items-center gap-1.5 text-[16px] font-black uppercase tracking-wider leading-none sm:text-[17px]">
            <span>▲</span>
            {t('buyForeign')} {base}
          </span>
          <span className="num mt-1 font-mono text-[12px] font-bold tracking-tight opacity-95">
            {ask > 0 ? `${formatNumber(ask, priceDecimals, language)} ${quote}` : '—'}
          </span>
        </button>
      </div>

      {toast && (
        <div
          role="status"
          className={`pointer-events-auto flex items-start justify-between gap-2 rounded-xl border px-3 py-2 text-[12px] font-semibold leading-relaxed shadow-lg ${
            sellStage === 'reveal' ? 'sell-pop relative overflow-hidden' : ''
          }`}
          style={{
            borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)',
            background: 'var(--accent-soft)',
            color: 'var(--text-primary)',
          }}
        >
          {sellStage === 'reveal' && (
            <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
              {SELL_SPARKLES.map((sparkle, index) => (
                <span
                  key={index}
                  className="sparkle absolute h-1.5 w-1.5 rounded-full"
                  style={
                    {
                      left: sparkle.left,
                      top: sparkle.top,
                      background: sparkle.color,
                      animationDelay: `${sparkle.delay}ms`,
                      '--dx': `${sparkle.dx}px`,
                      '--dy': `${sparkle.dy}px`,
                    } as CSSProperties
                  }
                />
              ))}
            </span>
          )}
          <span className="relative z-10">✓ {toast}</span>
          <button
            type="button"
            aria-label="Close"
            onClick={() => {
              setToast(null);
              if (toastTimer.current) window.clearTimeout(toastTimer.current);
            }}
            className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-secondary)]"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      )}
    </>
  );

  return (
    <>
      {variant === 'fixed' ? (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 space-y-1.5 sm:inset-x-4">
          {bar}
        </div>
      ) : (
        <div className="space-y-1.5">{bar}</div>
      )}

      {sheet && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={`${sheet === 'buy' ? t('buyForeign') : t('sellForeign')} ${base}`}>
          <button type="button" aria-label="Close" onClick={() => setSheet(null)} className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
          <div className="rise relative max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-5 sm:rounded-3xl">
            <div className="flex items-start justify-between gap-3">
              <span
                aria-hidden
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-white shadow-lg"
                style={{
                  background:
                    sheet === 'buy'
                      ? 'linear-gradient(180deg,#10b981,#047857)'
                      : 'linear-gradient(180deg,#f43f5e,#be123c)',
                }}
              >
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  {sheet === 'buy' ? <path d="M12 19V5m-6 6l6-6 6 6" /> : <path d="M12 5v14m6-6l-6 6-6-6" />}
                </svg>
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-[17px] font-bold text-[color:var(--text-primary)]">
                  {sheet === 'buy' ? t('buyForeign') : t('sellForeign')} {base}
                </h3>
                <p className="mt-0.5 text-[11px] text-[color:var(--text-muted)]">
                  {demo ? t('paperDemoNote') : t('realTradingNote')} · 1 {base} ={' '}
                  {formatNumber(sheet === 'buy' ? ask : bid, priceDecimals, language)} {quote}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSheet(null)}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="field-label mb-0">
                  {(sheet === 'buy' || isMarginShort) && activeInputMode === 'quote'
                    ? t('youPay')
                    : t('amountShort')}{' '}
                  ({inputCode})
                </span>
                {(sheet === 'buy' || isMarginShort) && (
                  <div
                    className="flex items-center gap-0.5 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-0.5"
                    role="group"
                    aria-label={t('amountShort')}
                  >
                    {(['base', 'quote'] as const).map((mode) => {
                      const modeCode = mode === 'base' ? base : quote;
                      const active = activeInputMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={active}
                          onClick={() => switchInputMode(mode)}
                          className={`rounded-full px-2.5 py-1 font-mono text-[10px] font-bold transition ${
                            active
                              ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                              : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                          }`}
                        >
                          {modeCode}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <label className="mt-1.5 block">
                <div className="relative">
                  <input
                    inputMode="decimal"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    className="field num pr-16 font-mono text-[20px] font-bold"
                    placeholder="0"
                  />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[12px] font-bold uppercase text-[color:var(--text-muted)]">
                    {inputCode}
                  </span>
                </div>
              </label>
              {(sheet === 'buy' || isMarginShort) && activeInputMode === 'quote' && parsedAmount > 0 && (
                <p className="num mt-1.5 font-mono text-[11px] text-[color:var(--text-muted)]">
                  {isMarginShort ? 'Exposition' : t('youReceive')} ≈ {fmtAmt(base, parsedAmount)} {base}
                  {activeLeverage > 1 ? ` · ${activeLeverage}x` : ''}
                </p>
              )}
            </div>

            <div className="mt-2 flex flex-wrap gap-1.5">
              {[0.25, 0.5, 0.75, 1].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setInputForPct(pct)}
                  className="num rounded-full border border-[color:var(--border-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--text-secondary)]"
                >
                  {Math.round(pct * 100)}%
                </button>
              ))}
            </div>

            <div className="mt-3 px-0.5">
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={Math.round(sliderPct)}
                aria-label={t('amountShort')}
                onChange={(e) => setInputForPct(Number(e.target.value) / 100)}
                className="w-full accent-[var(--accent)]"
              />
              <div className="num flex justify-between font-mono text-[10px] font-semibold text-[color:var(--text-muted)]">
                <span>0%</span>
                <span className="text-[color:var(--accent)]">{Math.round(sliderPct)}%</span>
                <span>100%</span>
              </div>
            </div>

            <div className="mt-4">
              <span className="field-label">{t('strategyLabel')}</span>
              <div
                className="mt-1.5 flex w-fit overflow-hidden rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-0.5"
                role="group"
                aria-label={t('strategyLabel')}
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
                            Math.min(Math.max(2, prev), Math.max(2, maxLeverage)),
                          );
                          const positive = marginDurations.filter((sec) => sec > 0);
                          setDurationSec((prev) =>
                            prev > 0 && positive.includes(prev)
                              ? prev
                              : positive.includes(15)
                                ? 15
                                : positive[0] ?? 15,
                          );
                        } else {
                          const allowed = durations;
                          setDurationSec((prev) =>
                            prev === 0 || allowed.includes(prev) ? prev : allowed[0] ?? 0,
                          );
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

            {(sheet === 'buy' || isMarginShort) && marginAvailable && strategy === 'margin' && (
              <div className="mt-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="field-label mb-0">Effet de levier</span>
                  <span className="num rounded-md bg-[color:var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[color:var(--accent)]">
                    {activeLeverage}x · max {maxLeverage}x
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Effet de levier">
                  {allowedLeverages.map((opt) => {
                    const active = activeLeverage === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setLeverage(opt)}
                        className={`num rounded-full border px-3 py-1 font-mono text-[11px] font-bold transition ${
                          active
                            ? 'chip-pop border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                            : 'border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]'
                        }`}
                      >
                        {opt}x
                      </button>
                    );
                  })}
                </div>
                {activeLeverage > 1 && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[color:var(--warning)]">
                    ⚠ Marge isolée {activeLeverage}x ·{' '}
                    {isMarginShort ? t('positionShort') : t('positionLong')} : liquidation automatique à −90% de la marge
                    {(isMarginShort ? bid > 0 : ask > 0)
                      ? ` (≈ ${formatNumber(
                          isMarginShort
                            ? bid * (1 + 0.9 / activeLeverage)
                            : ask * (1 - 0.9 / activeLeverage),
                          priceDecimals,
                          language,
                        )} ${quote})`
                      : ''}
                    .
                  </p>
                )}
              </div>
            )}

            {(sheet === 'buy' || isMarginShort) && (
              <div className="mt-4">
                <span className="field-label">{t('positionDuration')}</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label={t('positionDuration')}>
                  {durationOptions.map((sec) => {
                    const active = durationSec === sec;
                    return (
                      <button
                        key={sec}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setDurationSec(sec)}
                        className={`num rounded-full border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                          active
                            ? 'chip-pop border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                            : 'border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]'
                        }`}
                      >
                        {sec === 0 ? t('durationNone') : durationLabel(sec, language)}
                      </button>
                    );
                  })}
                </div>
                {durationSec > 0 && (
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                    ⏱ {t('durationHint')}
                  </p>
                )}
              </div>
            )}

            {sheet === 'sell' && !isMarginShort && quote !== displayCode && (
              <p className="mt-4 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)]/60 px-3 py-2.5 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                {tf('sellSettlesTo', { currency: displayCode })}
              </p>
            )}

            <div className="panel-inset mt-4 space-y-1.5 p-3 text-[12px]">
              <p className="flex justify-between gap-3">
                <span className="text-[color:var(--text-muted)]">{t('minOrderLabel')}</span>
                <span className="num text-right font-mono font-semibold text-[color:var(--text-primary)]">
                  {minBaseLabel} {base} · {fmtDisplayMga(pairMinMga)} {displayCode}
                </span>
              </p>
              <p className="flex justify-between">
                <span className="text-[color:var(--text-muted)]">{t('priceLabel')}</span>
                <span className="num font-mono text-[color:var(--text-primary)]">
                  1 {base} = {formatNumber(sheet === 'buy' ? ask : bid, priceDecimals, language)} {quote}
                </span>
              </p>
              <p className="flex justify-between">
                <span className="text-[color:var(--text-muted)]">
                  {sheet === 'buy' || isMarginShort
                    ? activeLeverage > 1
                      ? `Marge bloquée (${activeLeverage}x)`
                      : t('youPay')
                    : t('youReceive')}
                </span>
                <span className="num font-mono font-semibold text-[color:var(--text-primary)]">
                  {fmtQuoteBoth(calc.otherAmount)}
                </span>
              </p>
              {(sheet === 'buy' || isMarginShort) && activeLeverage > 1 && (
                <p className="flex justify-between">
                  <span className="text-[color:var(--text-muted)]">Exposition totale</span>
                  <span className="num font-mono font-semibold text-[color:var(--accent)]">
                    {fmtQuoteBoth(calc.notional)}
                  </span>
                </p>
              )}
              {(sheet === 'buy' || isMarginShort) && (
                <p className="flex justify-between">
                  <span className="text-[color:var(--text-muted)]">{t('positionDuration')}</span>
                  <span className="num font-mono font-semibold text-[color:var(--text-primary)]">
                    {durationSec > 0 ? `⏱ ${durationLabel(durationSec, language)}` : t('durationNone')}
                  </span>
                </p>
              )}
              {spreadPct > 0 && (
                <p className="flex justify-between">
                  <span className="text-[color:var(--text-muted)]">Spread</span>
                  <span className="num font-mono text-[color:var(--text-secondary)]">
                    {spreadPct.toFixed(3)}%
                  </span>
                </p>
              )}
              <p className="flex justify-between">
                <span className="text-[color:var(--text-muted)]">{t('wBalance')}</span>
                <span className="num font-mono text-[color:var(--text-secondary)]">
                  {sheet === 'buy' || isMarginShort
                    ? `${fmtDisplayMga(cashAvailableMga)} ${displayCode}`
                    : `${fmtAmt(base, baseBalance)} ${base}`}
                </span>
              </p>
              {(sheet === 'buy' || isMarginShort) && quote !== 'MGA' && quote !== displayCode && quoteBalance > 0 && (
                <p className="flex justify-between">
                  <span className="text-[color:var(--text-muted)]">{t('wBalance')} ({quote})</span>
                  <span className="num font-mono text-[color:var(--text-secondary)]">
                    {fmtAmt(quote, quoteBalance)} {quote}
                  </span>
                </p>
              )}
              {parsedAmount > 0 && balanceAfterText && (
                <p className="flex justify-between gap-3 border-t border-[color:var(--border-subtle)] pt-1.5">
                  <span className="shrink-0 text-[color:var(--text-muted)]">{t('balanceAfter')}</span>
                  <span className="num truncate font-mono font-semibold text-[color:var(--text-primary)]">
                    {balanceAfterText}
                  </span>
                </p>
              )}
            </div>

            {sheetHint && (
              <p
                role={sheetHintIsNote ? 'status' : 'alert'}
                className="mt-3 rounded-xl border px-3 py-2 text-[12px] leading-relaxed"
                style={{
                  borderColor: sheetHintIsNote
                    ? 'color-mix(in srgb, #f59e0b 40%, transparent)'
                    : 'color-mix(in srgb, var(--negative) 40%, transparent)',
                  background: sheetHintIsNote
                    ? 'color-mix(in srgb, #f59e0b 8%, transparent)'
                    : 'color-mix(in srgb, var(--negative) 8%, transparent)',
                  color: 'var(--text-primary)',
                }}
              >
                {sheetHint}
              </p>
            )}

            {sheetError && (
              <p role="alert" className="mt-3 rounded-xl border border-[color:var(--negative)]/40 bg-[color:var(--negative)]/10 px-3 py-2 text-[12px] text-[color:var(--negative)]">
                {sheetError}
              </p>
            )}

            {sheet === 'sell' && busy && (
              <div
                role="status"
                aria-live="polite"
                className="mt-3 overflow-hidden rounded-xl border border-rose-400/40 bg-rose-500/10 px-3 py-2"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[color:var(--text-primary)]">
                  <span>{t('sellSuspensePour').replace('{pct}', String(sellPourPct))}</span>
                  <span className="num font-mono text-[color:var(--accent)]">{sellPourPct}%</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[color:var(--bg-elevated)]">
                  <div
                    className="suspense-fill h-full rounded-full"
                    style={{ background: 'linear-gradient(90deg,#fb7185,#f43f5e)' }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={!calc.valid || busy}
              onClick={() => void execute()}
              className={`relative mt-4 flex h-14 w-full items-center justify-center overflow-hidden rounded-2xl text-[16px] font-bold text-white shadow-lg transition active:scale-[0.99] disabled:opacity-40 ${
                busy && sheet === 'sell' ? 'sell-scan sell-ring' : ''
              }`}
              style={{
                background: sheet === 'buy' ? 'linear-gradient(180deg,#0d9488,#0f766e)' : 'linear-gradient(180deg,#f0524f,#d92d20)',
              }}
            >
              {busy && sheet === 'sell' ? (
                <span className="relative z-10 flex items-center gap-2">
                  <span className="flex gap-1" aria-hidden>
                    {[0, 1, 2].map((dot) => (
                      <span
                        key={dot}
                        className="suspense-dot h-1.5 w-1.5 rounded-full bg-white"
                        style={{ animationDelay: `${dot * 0.15}s` }}
                      />
                    ))}
                  </span>
                  {suspenseStep === 0 ? t('sellSuspense') : t('sellSuspenseExec')}
                  <span className="num rounded-full bg-white/20 px-1.5 py-0.5 font-mono text-[11px] font-black">
                    {sellPourPct}%
                  </span>
                </span>
              ) : busy ? (
                '…'
              ) : parsedAmount > 0 ? (
                `${sheet === 'buy' ? t('buyTrade') : t('sellTrade')} ${fmtAmt(base, parsedAmount)} ${base}`
              ) : (
                `${sheet === 'buy' ? t('buyTrade') : t('sellTrade')} ${base}`
              )}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
