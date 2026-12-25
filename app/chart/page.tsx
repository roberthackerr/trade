'use client';

export const dynamic = 'force-dynamic';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import AssetSelectOptions from '../components/AssetSelectOptions';
import InlineTradePanel from '../components/InlineTradePanel';
import LiveChart, { type LiveChartRange } from '../components/LiveChart';
import NotificationBell from '../components/NotificationBell';
import AiPanel from '../components/AiPanel';
import TradingViewChart from '../components/TradingViewChart';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  API_BASE_PATH,
  CORRIDORS,
  CRYPTO_ASSETS,
  formatNumber,
  isCryptoCode,
  isMarketCode,
  marketMeta,
} from '../lib/fx';
import { useCryptoStream } from '../lib/useCryptoStream';
import {
  ALL_CATALOG_PAIRS,
  assetCategoryKey,
  currencyMeta,
  pairDecimals,
  pairRate,
  parsePairInput,
  tradingViewFiatSymbol,
  type AnyCurrency,
} from '../lib/pairs';
import { isPairDisabled, type SiteSettings } from '../lib/site-shared';

type ChartRange = LiveChartRange;

const RANGE_STORAGE_KEY = 'arx-mga-chart-range';

function formatPairRate(rate: number, decimals: number, language: 'mg' | 'fr' | 'en'): string {
  if (!Number.isFinite(rate) || rate <= 0) return '—';
  return formatNumber(rate, decimals, language);
}

type PairCategory = 'fiat' | 'crypto' | 'commodities' | 'stocks' | 'indices';
const FAV_PAIRS_KEY = 'arx-fav-pairs';

export default function ChartPage() {
  const { t, language } = useLanguage();
  const { theme } = useTheme();
  const {
    quotes,
    selectedCurrency,
    pairBase,
    pairQuote,
    selectPair,
    swapPair,
    lastUpdated,
    refresh,
  } = useMarket();

  const pair = pairRate(quotes, pairBase, pairQuote);
  const pairRateNow = pair?.mid ?? 0;
  const pairRateDecimals = pairDecimals(pairRateNow);

  const appliedDirRef = useRef(false);
  useEffect(() => {
    if (appliedDirRef.current) return;
    try {
      const params = new URLSearchParams(window.location.search);
      // An explicit ?pair=BASEQUOTE deep link (handled by MarketContext) wins
      // over the legacy ?dir=mga shortcut.
      if (params.get('pair')) {
        appliedDirRef.current = true;
        return;
      }
      const fromUrl = params.get('dir');
      if (fromUrl === 'mga') {
        appliedDirRef.current = true;
        selectPair('MGA', selectedCurrency);
      } else if (fromUrl) {
        appliedDirRef.current = true;
      }
    } catch {
      // Defaults apply.
    }
  }, [selectedCurrency, selectPair]);

  // Keep the pair in the URL (?pair=BTCUSD) so chart links are shareable and
  // bookmarkable: updated on every pair change, without reloading the page.
  // Child effects run before the MarketProvider's mount effects, so on the
  // first pass the incoming deep link (?pair=ETHMGA or legacy ?c=EURUSD) has
  // not been applied yet — never clobber it before MarketContext reads it.
  const urlPairSyncedRef = useRef(false);
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      const canonical = `${pairBase}${pairQuote}`;
      if (!urlPairSyncedRef.current) {
        const incoming = url.searchParams.get('pair') ?? url.searchParams.get('c');
        if (incoming && incoming !== canonical && parsePairInput(incoming)) return;
        urlPairSyncedRef.current = true;
      }
      if (url.searchParams.get('pair') !== canonical || url.searchParams.has('c')) {
        url.searchParams.set('pair', canonical);
        url.searchParams.delete('c');
        const qs = url.searchParams.toString();
        window.history.replaceState(null, '', `${url.pathname}${qs ? `?${qs}` : ''}`);
      }
    } catch {
      // URL sync is best-effort.
    }
  }, [pairBase, pairQuote]);

  const baseChange = pairBase === 'MGA' ? 0 : quotes?.[pairBase]?.change24hPct ?? null;
  const quoteChange = pairQuote === 'MGA' ? 0 : quotes?.[pairQuote]?.change24hPct ?? null;
  const pairChange =
    typeof baseChange === 'number' && typeof quoteChange === 'number'
      ? ((1 + baseChange / 100) / (1 + quoteChange / 100) - 1) * 100
      : null;
  const positive = typeof pairChange === 'number' && pairChange >= 0;

  const tvSymbolOf = (code: AnyCurrency): string =>
    CRYPTO_ASSETS.find((c) => c.code === code)?.tvSymbol ??
    marketMeta(code)?.tvSymbol ??
    CORRIDORS.find((c) => c.code === code)?.tvSymbol ??
    'FX_IDC:USDMGA';
  const baseIsCrypto = isCryptoCode(pairBase);
  const quoteIsCrypto = isCryptoCode(pairQuote);
  const baseIsMarket = isMarketCode(pairBase);
  const quoteIsMarket = isMarketCode(pairQuote);
  let symbol: string | null = null;
  if (baseIsMarket || quoteIsMarket) {
    symbol = tvSymbolOf(baseIsMarket ? pairBase : pairQuote);
  } else if (baseIsCrypto || quoteIsCrypto) {
    const crypto = baseIsCrypto ? pairBase : pairQuote;
    const fiat = baseIsCrypto ? pairQuote : pairBase;
    symbol = fiat === 'EUR' ? `COINBASE:${crypto}EUR` : tvSymbolOf(crypto);
  } else {
    symbol = tradingViewFiatSymbol(pairBase, pairQuote);
  }

  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    let retryTimer: number | undefined;
    const loadSession = async (attempt = 0) => {
      try {
        const res = await fetch(`${API_BASE_PATH}/api/auth/me`, { cache: 'no-store' });
        if (!active) return;
        if (res.status === 401) {
          setSignedIn(false);
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { user?: unknown };
        if (active) setSignedIn(!!data?.user);
      } catch {
        if (!active) return;
        // Keep the previous (or pending) auth state on transient errors; only
        // retry, never flash the signed-out CTA.
        if (attempt < 4) {
          retryTimer = window.setTimeout(() => void loadSession(attempt + 1), 1500 * (attempt + 1));
        }
      }
    };
    void loadSession();
    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, []);

  const [site, setSite] = useState<SiteSettings | null>(null);
  useEffect(() => {
    let active = true;
    const loadSite = () => {
      fetch(`${API_BASE_PATH}/api/site`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((raw) => {
          const data = raw as { site?: SiteSettings } | null;
          if (active && data?.site) setSite(data.site);
        })
        .catch(() => {});
    };
    loadSite();
    window.addEventListener('arx-site-changed', loadSite);
    window.addEventListener('focus', loadSite);
    return () => {
      active = false;
      window.removeEventListener('arx-site-changed', loadSite);
      window.removeEventListener('focus', loadSite);
    };
  }, []);

  const {
    tick: liveTick,
    source: streamSource,
    subscribe: subscribeTick,
  } = useCryptoStream(pairBase, pairQuote, quotes);

  const chartRateNow = liveTick?.mid ?? pairRateNow;
  const chartBidNow = liveTick?.bid ?? pair?.bid ?? chartRateNow;
  const chartAskNow = liveTick?.ask ?? pair?.ask ?? chartRateNow;
  const chartLastUpdated = liveTick?.timestamp ?? lastUpdated;

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [pairSearchOpen, setPairSearchOpen] = useState(false);
  const [pairQuery, setPairQuery] = useState('');
  const [pairCategory, setPairCategory] = useState<PairCategory>('fiat');
  const [pairFavOnly, setPairFavOnly] = useState(false);
  const [pairCustomOpen, setPairCustomOpen] = useState(false);
  const [pairSortAsc, setPairSortAsc] = useState(false);
  const [favPairs, setFavPairs] = useState<string[]>([]);
  const [pairError, setPairError] = useState<'notfound' | 'disabled' | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(FAV_PAIRS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as unknown;
        if (Array.isArray(parsed)) setFavPairs(parsed.filter((x): x is string => typeof x === 'string'));
      }
    } catch {
      // Optional favorites persistence.
    }
  }, []);

  function toggleFavPair(key: string) {
    setFavPairs((prev) => {
      const next = prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key];
      try {
        window.localStorage.setItem(FAV_PAIRS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }
  const [chartMode, setChartMode] = useState<'live' | 'tv'>('live');
  const [range, setRange] = useState<ChartRange>('live');
  const [aiChartDirection, setAiChartDirection] = useState<'buy' | 'sell' | null>(null);
  useEffect(() => {
    const onDirection = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: 'buy' | 'sell'; base?: string; quote?: string }>).detail;
      if (!detail || detail.base !== pairBase || detail.quote !== pairQuote) return;
      setAiChartDirection(detail.action === 'buy' || detail.action === 'sell' ? detail.action : null);
    };
    window.addEventListener('arx-ai-chart-direction', onDirection);
    return () => window.removeEventListener('arx-ai-chart-direction', onDirection);
  }, [pairBase, pairQuote]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(RANGE_STORAGE_KEY);
      if (saved === 'live' || saved === 'today' || saved === '7d' || saved === '1m' || saved === '3m') {
        setRange(saved);
      }
    } catch {
      // Default is live.
    }
  }, []);

  function selectRange(next: ChartRange) {
    setRange(next);
    try {
      window.localStorage.setItem(RANGE_STORAGE_KEY, next);
    } catch {
      // Optional persistence.
    }
  }

  const tvInterval = range === 'live' ? '1' : range === 'today' ? '5' : range === '7d' ? '60' : 'D';

  useEffect(() => {
    const sync = () => setIsFullscreen(!!document.fullscreenElement);
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  useEffect(() => {
    const id = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(id);
  }, [refresh]);

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // Fullscreen unavailable on some mobile browsers.
    }
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'f' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      event.preventDefault();
      void toggleFullscreen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function applyPair(base: AnyCurrency, quote: AnyCurrency) {
    if (base === quote) return;
    if (isPairDisabled(site, base, quote)) {
      setPairError('disabled');
      return;
    }
    selectPair(base, quote);
    setPairSearchOpen(false);
    setPairQuery('');
    setPairError(null);
  }

  function submitPairSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parsePairInput(pairQuery);
    if (!parsed) {
      setPairError('notfound');
      return;
    }
    if (isPairDisabled(site, parsed.base, parsed.quote)) {
      setPairError('disabled');
      return;
    }
    applyPair(parsed.base, parsed.quote);
  }

  const normalizedPairQuery = pairQuery.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const visibleWorkingPairs = useMemo(() => {
    const list = ALL_CATALOG_PAIRS.filter((pr) => {
      if (isPairDisabled(site, pr.base, pr.quote)) return false;
      const key = `${pr.base}/${pr.quote}`;
      if (pairFavOnly && !favPairs.includes(key)) return false;

      if (!pairFavOnly && !normalizedPairQuery) {
        const baseCat = assetCategoryKey(pr.base);
        const quoteCat = assetCategoryKey(pr.quote);
        if (pairCategory === 'crypto') {
          if (baseCat !== 'catCrypto' && quoteCat !== 'catCrypto') return false;
        } else if (pairCategory === 'commodities') {
          if (baseCat !== 'catCommodities' && quoteCat !== 'catCommodities') return false;
        } else if (pairCategory === 'stocks') {
          if (
            !['catStocks', 'catFunds', 'catBonds'].includes(baseCat) &&
            !['catStocks', 'catFunds', 'catBonds'].includes(quoteCat)
          ) {
            return false;
          }
        } else if (pairCategory === 'indices') {
          if (
            !['catFutures', 'catEtfs'].includes(baseCat) &&
            !['catFutures', 'catEtfs'].includes(quoteCat)
          ) {
            return false;
          }
        } else {
          // fiat
          if (isCryptoCode(pr.base) || isCryptoCode(pr.quote) || isMarketCode(pr.base) || isMarketCode(pr.quote)) {
            return false;
          }
        }
      }

      if (!normalizedPairQuery) return true;
      return (
        `${pr.base}${pr.quote}`.includes(normalizedPairQuery) ||
        `${pr.quote}${pr.base}`.includes(normalizedPairQuery)
      );
    }).map((pr) => {
      const bChg = pr.base === 'MGA' ? 0 : quotes?.[pr.base]?.change24hPct ?? null;
      const qChg = pr.quote === 'MGA' ? 0 : quotes?.[pr.quote]?.change24hPct ?? null;
      const chg =
        typeof bChg === 'number' && typeof qChg === 'number'
          ? ((1 + bChg / 100) / (1 + qChg / 100) - 1) * 100
          : null;
      return { ...pr, key: `${pr.base}/${pr.quote}`, chg };
    });

    list.sort((a, b) => {
      // Keep every */MGA and MGA/* conversion at the bottom of the dropdown.
      const aMga = a.base === 'MGA' || a.quote === 'MGA';
      const bMga = b.base === 'MGA' || b.quote === 'MGA';
      if (aMga !== bMga) return aMga ? 1 : -1;
      const va = a.chg ?? -Infinity;
      const vb = b.chg ?? -Infinity;
      return pairSortAsc ? va - vb : vb - va;
    });
    return list;
  }, [site, pairCategory, pairFavOnly, favPairs, normalizedPairQuery, quotes, pairSortAsc]);

  const pairDisabledNow = isPairDisabled(site, pairBase, pairQuote);
  const priceDirColor =
    liveTick?.dir === 'up'
      ? 'var(--positive)'
      : liveTick?.dir === 'down'
        ? 'var(--negative)'
        : 'var(--text-primary)';

  return (
    <main className="fixed inset-0 z-[80] flex flex-col bg-[color:var(--bg-canvas)]">
      <h1 className="sr-only">
        {pairBase} / {pairQuote} — {t('navChart')}
      </h1>

      {/* Compact single-row top header (never covers the chart) */}
      <header className="flex shrink-0 items-center gap-1.5 border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2.5 py-2 sm:gap-2 sm:px-3">
        <a
          href="/markets"
          aria-label={t('backLabel')}
          title={t('backLabel')}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] no-underline transition hover:text-[color:var(--text-primary)]"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M19 12H5M11 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>

        {/* Pair selector button (Pocket Option style dropdown pill) */}
        <button
          type="button"
          onClick={() => {
            setPairSearchOpen((v) => !v);
            setPairError(null);
          }}
          aria-expanded={pairSearchOpen}
          className={`flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-[13px] font-bold transition ${
            pairSearchOpen
              ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
              : 'border-[color:var(--border-strong)] bg-[color:var(--bg-canvas)] text-[color:var(--text-primary)] hover:border-[color:var(--accent)]'
          }`}
        >
          <span className="text-sm leading-none">{currencyMeta(pairBase)?.flag ?? ''}</span>
          <span className="num font-mono">
            {pairBase}/{pairQuote}
          </span>
          <svg
            viewBox="0 0 24 24"
            className={`h-3.5 w-3.5 text-[color:var(--text-muted)] transition ${pairSearchOpen ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        <button
          type="button"
          onClick={() => {
            if (isPairDisabled(site, pairQuote, pairBase)) {
              setPairError('disabled');
              return;
            }
            swapPair();
          }}
          aria-label="Swap pair"
          title="Swap pair"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--accent)] transition hover:border-[color:var(--accent)]"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 7h13M13 3l4 4-4 4M20 17H7M11 21l-4-4 4-4" />
          </svg>
        </button>

        {/* Live price + 24h % */}
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5 px-1">
          <span
            className="num truncate font-mono text-[14px] font-extrabold sm:text-[15px]"
            style={{ color: priceDirColor }}
          >
            {formatPairRate(chartRateNow, pairRateDecimals, language)}
          </span>
          {typeof pairChange === 'number' && (
            <span
              className="num hidden font-mono text-[11px] font-bold sm:inline"
              style={{ color: positive ? 'var(--positive)' : 'var(--negative)' }}
            >
              {positive ? '+' : ''}
              {pairChange.toFixed(2)}%
            </span>
          )}
          {pairDisabledNow && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
              {t('pairDisabled')}
            </span>
          )}
        </div>

        {/* NRBTrade Master AI (paid) */}
        <button
          type="button"
          disabled={pairDisabledNow}
          onClick={() => setAiOpen(true)}
          aria-label={t('aiTitle')}
          title={pairDisabledNow ? t('pairDisabled') : t('aiTitle')}
          className="flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-amber-300/40 bg-amber-400/10 px-2.5 text-amber-300 transition hover:bg-amber-400/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M12 3l1.9 4.8L19 9.5l-5.1 1.7L12 16l-1.9-4.8L5 9.5l5.1-1.7L12 3Z" />
            <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" />
          </svg>
          <span className="text-[11px] font-black uppercase tracking-wider">IA</span>
        </button>

        {/* Notification bell (hidden when signed out) */}
        <NotificationBell />

        {/* Fullscreen toggle (desktop) */}
        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          className="hidden h-9 w-9 shrink-0 place-items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] transition hover:text-[color:var(--text-primary)] sm:grid"
        >
          {isFullscreen ? (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
            </svg>
          )}
        </button>

        {/* Wallet quick link */}
        <a
          href="/wallet"
          aria-label={t('navWallet')}
          title={t('navWallet')}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[color:var(--accent)]/40 bg-[color:var(--accent-soft)] text-[color:var(--accent)] no-underline transition hover:brightness-110"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="6" width="18" height="13" rx="2.5" />
            <path d="M3 10h18M16 14.5h2" />
          </svg>
        </a>
      </header>

      {/* Clear warning banner when the active pair is suspended by admin */}
      {pairDisabledNow && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11.5px] font-semibold text-amber-200"
        >
          <span>
            {pairBase}/{pairQuote} — {t('pairDisabled')}
          </span>
        </div>
      )}

      {/* Main terminal body: Chart (unobstructed!) + Inline Trade Deck */}
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Chart column */}
        <section
          aria-label={`${pairBase} / ${pairQuote}`}
          className="relative flex min-h-[260px] flex-1 flex-col overflow-hidden bg-[color:var(--bg-canvas)]"
        >
          {/* Slim sub-toolbar: Timeframe pills + Direct/TradingView switch */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-2.5 py-1.5 sm:px-3">
            <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
              {(
                [
                  { id: 'live' as const, label: t('tfLive') },
                  { id: 'today' as const, label: t('tfToday') },
                  { id: '7d' as const, label: t('range7d') },
                  { id: '1m' as const, label: t('range1m') },
                  { id: '3m' as const, label: t('range3m') },
                ]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectRange(item.id)}
                  aria-pressed={range === item.id}
                  className={`flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold whitespace-nowrap transition ${
                    range === item.id
                      ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                      : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  {item.id === 'live' && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full pulse-dot ${
                        range === 'live' ? 'bg-[color:var(--accent-ink)]' : 'bg-[color:var(--accent)]'
                      }`}
                    />
                  )}
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex shrink-0 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-0.5">
              {(
                [
                  { id: 'live' as const, label: t('dataLive') },
                  { id: 'tv' as const, label: 'TV' },
                ]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setChartMode(m.id)}
                  aria-pressed={chartMode === m.id}
                  className={`flex h-6 items-center gap-1 rounded-md px-2 text-[10px] font-bold transition ${
                    chartMode === m.id
                      ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                      : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  {m.id === 'live' && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full pulse-dot ${
                        chartMode === 'live' ? 'bg-[color:var(--accent-ink)]' : 'bg-[color:var(--positive)]'
                      }`}
                    />
                  )}
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Unobstructed chart canvas */}
          <div className="relative min-h-0 flex-1">
            {aiChartDirection && (
              <div
                role="img"
                aria-label={aiChartDirection === 'buy' ? 'Signal IA : mouvement attendu vers le haut' : 'Signal IA : mouvement attendu vers le bas'}
                title={aiChartDirection === 'buy' ? 'Signal IA : hausse attendue' : 'Signal IA : baisse attendue'}
                className={`pointer-events-none absolute right-4 top-1/2 z-20 grid h-14 w-14 -translate-y-1/2 place-items-center rounded-full border-2 shadow-xl backdrop-blur-sm ${aiChartDirection === 'buy' ? 'border-emerald-300/80 bg-emerald-500/25 text-emerald-300' : 'border-rose-300/80 bg-rose-500/25 text-rose-300'}`}
              >
                <svg viewBox="0 0 24 24" className={`h-8 w-8 ${aiChartDirection === 'sell' ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 19V5m-6 6 6-6 6 6" />
                </svg>
              </div>
            )}
            {chartMode === 'live' ? (
              <LiveChart
                base={pairBase}
                quote={pairQuote}
                liveStyle="candles"
                range={range}
                pairRateNow={chartRateNow}
                lastUpdated={chartLastUpdated}
                liveBid={chartBidNow}
                liveAsk={chartAskNow}
                latencyMs={liveTick?.latencyMs}
                streamSource={streamSource}
                streamDir={liveTick?.dir ?? 'flat'}
                change24hPct={pairChange}
                subscribeTick={subscribeTick}
                topPadPx={28}
                bottomPadPx={30}
              />
            ) : symbol ? (
              <TradingViewChart
                symbol={symbol}
                theme={theme}
                locale={language === 'en' ? 'en' : 'fr'}
                interval={tvInterval}
                className="absolute inset-0"
              />
            ) : (
              <div className="grid h-full place-items-center px-6 text-center text-sm text-[color:var(--text-muted)]">
                {t('tvUnavailable')}
              </div>
            )}
          </div>
        </section>

        {/* Inline trading deck (below chart on mobile, right sidebar on desktop) */}
        <InlineTradePanel
          base={pairBase}
          quote={pairQuote}
          quotes={quotes}
          signedIn={signedIn}
          liveMid={liveTick?.mid}
          liveBid={liveTick?.bid}
          liveAsk={liveTick?.ask}
          liveDir={liveTick?.dir ?? 'flat'}
        />

        {/* Categorized Pair Picker Popover (Pocket Option style, opens only on tap) */}
        {pairSearchOpen && (
          <div className="fixed inset-0 z-[95] flex items-start justify-center px-3 pt-14 sm:justify-start sm:pl-14">
            <button
              type="button"
              aria-label="Close"
              onClick={() => setPairSearchOpen(false)}
              className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
            />
            <div className="rise relative z-10 w-full max-w-[356px] overflow-hidden rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] shadow-2xl">
              {/* Top 5 icon category tabs ($, ₿, droplet, doc, arrow) */}
              <div className="grid grid-cols-5 gap-1.5 px-3 pt-3">
                {(
                  [
                    {
                      id: 'fiat' as const,
                      label: 'Devises',
                      icon: <span className="font-mono text-[15px] font-black leading-none">$</span>,
                    },
                    {
                      id: 'crypto' as const,
                      label: 'Crypto',
                      icon: <span className="font-mono text-[15px] font-black leading-none">₿</span>,
                    },
                    {
                      id: 'commodities' as const,
                      label: 'Matières premières',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
                          <path d="M12 2.5C12 2.5 6 9.2 6 14a6 6 0 0 0 12 0c0-4.8-6-11.5-6-11.5Z" />
                        </svg>
                      ),
                    },
                    {
                      id: 'stocks' as const,
                      label: 'Actions & Fonds',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <path d="M14 2v6h6M8 13h8M8 17h5" />
                        </svg>
                      ),
                    },
                    {
                      id: 'indices' as const,
                      label: 'Futures & ETF',
                      icon: (
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                          <path d="m3 17 6-6 4 4 8-8" />
                          <path d="M16 7h5v5" />
                        </svg>
                      ),
                    },
                  ]
                ).map((cat) => {
                  const active = !pairFavOnly && pairCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      title={cat.label}
                      aria-label={cat.label}
                      aria-pressed={active}
                      onClick={() => {
                        setPairFavOnly(false);
                        setPairCategory(cat.id);
                      }}
                      className={`grid h-10 place-items-center rounded-xl border transition ${
                        active
                          ? 'border-sky-400/70 bg-sky-500/20 text-sky-300 shadow-inner'
                          : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]'
                      }`}
                    >
                      {cat.icon}
                    </button>
                  );
                })}
              </div>

              {/* Search input + Favorites Star + Custom pair toggle */}
              <div className="mt-2.5 flex items-center gap-1.5 px-3">
                <form onSubmit={submitPairSearch} className="relative min-w-0 flex-1">
                  <input
                    autoFocus
                    value={pairQuery}
                    onChange={(e) => {
                      setPairQuery(e.target.value.toUpperCase());
                      setPairError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setPairSearchOpen(false);
                    }}
                    placeholder="Rechercher"
                    aria-label={t('pairSearch')}
                    className="h-9 w-full rounded-xl border border-[color:var(--border-strong)] bg-[color:var(--bg-canvas)] pl-3 pr-9 text-[13px] font-medium text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] outline-none focus:border-[color:var(--accent)]"
                  />
                  <svg
                    viewBox="0 0 24 24"
                    className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--text-muted)]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <path d="m20 20-3.5-3.5" />
                  </svg>
                </form>

                <button
                  type="button"
                  onClick={() => setPairFavOnly((v) => !v)}
                  aria-pressed={pairFavOnly}
                  title="Favoris"
                  aria-label="Favoris"
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border transition ${
                    pairFavOnly
                      ? 'border-amber-400/60 bg-amber-500/20 text-amber-300'
                      : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:text-amber-300'
                  }`}
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill={pairFavOnly ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                    <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9Z" />
                  </svg>
                </button>

                <button
                  type="button"
                  onClick={() => setPairCustomOpen((v) => !v)}
                  aria-pressed={pairCustomOpen}
                  title="Paire personnalisée"
                  aria-label="Paire personnalisée"
                  className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border transition ${
                    pairCustomOpen
                      ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                      : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 7h13M13 3l4 4-4 4M20 17H7M11 21l-4-4 4-4" />
                  </svg>
                </button>
              </div>

              {pairError && (
                <p role="alert" className="mx-3 mt-1.5 text-[11px] font-semibold text-[color:var(--negative)]">
                  {pairError === 'disabled' ? t('pairDisabled') : t('pairNotFound')}
                </p>
              )}

              {/* Optional custom base/quote selectors */}
              {pairCustomOpen && (
                <div className="mx-3 mt-2 grid grid-cols-2 gap-1.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-2">
                  <select
                    value={pairBase}
                    onChange={(e) => applyPair(e.target.value as AnyCurrency, pairQuote)}
                    aria-label={t('pairBase')}
                    className="h-8 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 text-[11px] font-semibold text-[color:var(--text-primary)]"
                  >
                    <AssetSelectOptions />
                  </select>
                  <select
                    value={pairQuote}
                    onChange={(e) => applyPair(pairBase, e.target.value as AnyCurrency)}
                    aria-label={t('pairQuote')}
                    className="h-8 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 text-[11px] font-semibold text-[color:var(--text-primary)]"
                  >
                    <AssetSelectOptions />
                  </select>
                </div>
              )}

              {/* Column header row (Devises | Variation 24h ▲/▼) */}
              <div className="mt-2.5 flex items-center justify-between border-y border-[color:var(--border-subtle)] px-4 py-1.5 text-[11px] font-semibold text-[color:var(--text-muted)]">
                <span>
                  {pairFavOnly
                    ? 'Favoris'
                    : pairCategory === 'crypto'
                      ? 'Crypto'
                      : pairCategory === 'commodities'
                        ? 'Matières premières'
                        : pairCategory === 'stocks'
                          ? 'Actions & Fonds'
                          : pairCategory === 'indices'
                            ? 'Futures & ETF'
                            : 'Devises'}{' '}
                  <span className="num font-mono text-[10px] opacity-75">({visibleWorkingPairs.length})</span>
                </span>
                <button
                  type="button"
                  onClick={() => setPairSortAsc((v) => !v)}
                  className="flex items-center gap-1 text-[11px] font-semibold text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
                >
                  <span>Variation</span>
                  <span className="text-[9px]">{pairSortAsc ? '▲' : '▼'}</span>
                </button>
              </div>

              {/* Scrollable pair rows with star + overlapping double flag badges */}
              <div className="max-h-[340px] overflow-y-auto px-1.5 py-1">
                {visibleWorkingPairs.length === 0 ? (
                  <p className="py-8 text-center text-xs text-[color:var(--text-muted)]">
                    {pairFavOnly ? 'Aucun favori — cliquez sur une étoile ★' : t('pairNotFound')}
                  </p>
                ) : (
                  visibleWorkingPairs.map((pr) => {
                    const active = pr.base === pairBase && pr.quote === pairQuote;
                    const isFav = favPairs.includes(pr.key);
                    const up = typeof pr.chg === 'number' && pr.chg >= 0;
                    const baseFlag = currencyMeta(pr.base)?.flag ?? '•';
                    const quoteFlag = currencyMeta(pr.quote)?.flag ?? '•';
                    return (
                      <div
                        key={pr.key}
                        className={`flex items-center gap-1 rounded-xl px-2 py-1.5 transition ${
                          active
                            ? 'bg-[color:var(--accent-soft)]'
                            : 'hover:bg-[color:var(--bg-hover)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleFavPair(pr.key)}
                          aria-label={isFav ? `Retirer ${pr.key} des favoris` : `Ajouter ${pr.key} aux favoris`}
                          className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg transition ${
                            isFav ? 'text-amber-400' : 'text-[color:var(--text-muted)] hover:text-amber-300'
                          }`}
                        >
                          <svg viewBox="0 0 24 24" className="h-4 w-4" fill={isFav ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
                            <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9Z" />
                          </svg>
                        </button>

                        <button
                          type="button"
                          onClick={() => applyPair(pr.base, pr.quote)}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 py-1 text-left"
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            {/* Overlapping double circular flags */}
                            <span className="relative flex h-6 w-10 shrink-0 items-center">
                              <span className="grid h-6 w-6 place-items-center rounded-full border border-[color:var(--bg-surface)] bg-[color:var(--bg-elevated)] text-[14px] leading-none shadow">
                                {baseFlag}
                              </span>
                              <span className="-ml-2 grid h-6 w-6 place-items-center rounded-full border border-[color:var(--bg-surface)] bg-[color:var(--bg-elevated)] text-[14px] leading-none shadow">
                                {quoteFlag}
                              </span>
                            </span>
                            <span className="num truncate font-mono text-[13px] font-bold tracking-tight text-[color:var(--text-primary)]">
                              {pr.base}/{pr.quote}
                            </span>
                          </span>
                          <span
                            className="num shrink-0 font-mono text-[12px] font-bold"
                            style={{
                              color:
                                pr.chg === null
                                  ? 'var(--text-muted)'
                                  : up
                                    ? 'var(--positive)'
                                    : 'var(--negative)',
                            }}
                          >
                            {pr.chg === null ? '—' : `${up ? '+' : ''}${pr.chg.toFixed(2)}%`}
                          </span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {aiOpen && (
        <AiPanel base={pairBase} quote={pairQuote} onClose={() => setAiOpen(false)} />
      )}
    </main>
  );
}
