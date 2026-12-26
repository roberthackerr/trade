'use client';

export const dynamic = 'force-dynamic';

import { useCallback, useEffect, useMemo, useState } from 'react';
import BrandLogo from '../components/BrandLogo';
import BotChartPanel from '../components/BotChartPanel';
import { useMarket } from '../contexts/MarketContext';
import {
  formatBotAmount,
  parseBotStake,
  stakeDecimalsFor,
  useBot,
} from '../contexts/BotContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useNotifications } from '../contexts/NotificationContext';
import { API_BASE_PATH, formatNumber } from '../lib/fx';
import {
  ALL_CATALOG_PAIRS,
  amountDecimals,
  pairRate,
  type AnyCurrency,
} from '../lib/pairs';
import {
  DEFAULT_MARGIN_DURATIONS,
  durationShortLabel,
  isPairDisabled,
  marginLeverageOptions,
  type TradeStrategy,
} from '../lib/site-shared';

type AiStatus = {
  enabled: boolean;
  priceMga: number;
  priceInCurrency: number | null;
  currency: string;
  durationDays: number;
  availableMga?: number | null;
  access: { active: boolean; expiresAt: number | null };
};

type BotStats = {
  realizedPnlMga: number;
  tradesCount: number;
  spotTradesCount: number;
  leverageTradesCount: number;
  openPositions: number;
  demo: boolean;
  botOnly?: boolean;
};

const DEFAULT_HORIZONS = [15, 60, 300, 900, 3600];
const THRESHOLDS = [50, 60, 70, 80, 90, 95];
const MAX_TRADES = [1, 3, 5, 10, 20, 50];
const QUICK_PAIRS: Array<{ base: AnyCurrency; quote: AnyCurrency }> = [
  { base: 'BTC', quote: 'USD' },
  { base: 'ETH', quote: 'USD' },
  { base: 'SOL', quote: 'USD' },
  { base: 'EUR', quote: 'USD' },
  { base: 'XAU', quote: 'USD' },
];

export default function BotPage() {
  const { t, tf, language } = useLanguage();
  const { pushToast } = useNotifications();
  const {
    bot,
    hydrated,
    site,
    siteLoaded,
    analyzing,
    nextRunAt,
    minInfo,
    stakeValidation,
    botLeverage,
    updateConfig,
    start,
    stop,
    runNow,
    resetSession,
    clearLogs,
  } = useBot();

  const [status, setStatus] = useState<AiStatus | null>(null);
  const [stats, setStats] = useState<BotStats | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [mgaBalance, setMgaBalance] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [pairQuery, setPairQuery] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [helpOpen, setHelpOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);

  useEffect(() => {
    if (!helpOpen && !activityOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHelpOpen(false);
        setActivityOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [helpOpen, activityOpen]);

  useEffect(() => {
    if (!bot.active || !nextRunAt) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [bot.active, nextRunAt]);

  const countdownSec =
    bot.active && nextRunAt ? Math.max(0, Math.ceil((nextRunAt - nowMs) / 1000)) : null;

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_PATH}/api/ai/status`, { cache: 'no-store' });
      if (response.status === 401) {
        setSignedOut(true);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as AiStatus;
      setStatus(data);
      if (!data.access.active) {
        if (typeof data.availableMga === 'number' && Number.isFinite(data.availableMga)) {
          setMgaBalance(Math.max(0, Math.floor(data.availableMga)));
        } else {
          const walletResponse = await fetch(`${API_BASE_PATH}/api/wallet`, { cache: 'no-store' });
          if (walletResponse.ok) {
            const wallet = (await walletResponse.json()) as {
              balances?: Record<string, number>;
              balance?: number;
            };
            setMgaBalance(wallet.balances?.MGA ?? wallet.balance ?? 0);
          }
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Statut IA indisponible.');
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_PATH}/api/bot/stats`, { cache: 'no-store' });
      if (!response.ok) return;
      const data = (await response.json()) as BotStats;
      if (typeof data?.realizedPnlMga === 'number' && typeof data?.tradesCount === 'number') {
        setStats(data);
      }
    } catch {
      // Keep the last known figures; the next refresh will retry.
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadStats();
  }, [loadStatus, loadStats]);

  useEffect(() => {
    const refresh = () => void loadStats();
    const onDemoChange = () => {
      setStats(null);
      void loadStats();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('arx-notifications-refresh', refresh);
    window.addEventListener('arx-demo-mode-changed', onDemoChange);
    const id = window.setInterval(refresh, 20000);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('arx-notifications-refresh', refresh);
      window.removeEventListener('arx-demo-mode-changed', onDemoChange);
    };
  }, [loadStats]);

  useEffect(() => {
    if (bot.tradesCount > 0) void loadStats();
  }, [bot.tradesCount, loadStats]);

  useEffect(() => {
    if (status?.access.active === false && bot.active) stop();
  }, [status, bot.active, stop]);

  const maxLeverage = Math.max(1, Math.floor(site?.maxLeverage ?? 1));
  const marginAvailable = maxLeverage >= 2;

  // Only configured pairs exist for the bot: the site catalog (~331 pairs)
  // restricted to pairs with a live quote on both legs and not disabled by
  // the admin. Every other combination is treated as non-existent.
  const { quotes } = useMarket();
  const tradablePairs = useMemo(() => {
    const catalog = ALL_CATALOG_PAIRS.filter(
      (pr) => !isPairDisabled(site, pr.base, pr.quote),
    );
    if (!quotes) return catalog;
    return catalog.filter((pr) => {
      const rate = pairRate(quotes, pr.base, pr.quote);
      return !!rate && rate.mid > 0;
    });
  }, [site, quotes]);
  const currentPairTradable = tradablePairs.some(
    (pr) => pr.base === bot.base && pr.quote === bot.quote,
  );
  const quickPairs = useMemo(
    () =>
      QUICK_PAIRS.filter((qp) =>
        tradablePairs.some((pr) => pr.base === qp.base && pr.quote === qp.quote),
      ),
    [tradablePairs],
  );

  // Search filter over the configured pairs (e.g. "BTC", "ETHUSD", "EUR/USD").
  const filteredPairs = useMemo(() => {
    const q = pairQuery.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!q) return tradablePairs;
    return tradablePairs.filter((pr) => `${pr.base}${pr.quote}`.includes(q));
  }, [tradablePairs, pairQuery]);

  const livePairRate = pairRate(quotes, bot.base, bot.quote);

  // If the saved pair is not (or no longer) configured, fall back to a
  // tradable one — preferring the same base currency when possible.
  useEffect(() => {
    if (bot.active || !quotes || tradablePairs.length === 0 || currentPairTradable) return;
    const sameBase = tradablePairs.find((pr) => pr.base === bot.base);
    const next = sameBase ?? tradablePairs[0];
    updateConfig({ base: next.base, quote: next.quote });
  }, [bot.active, bot.base, quotes, tradablePairs, currentPairTradable, updateConfig]);

  const availableHorizons = useMemo(() => {
    if (bot.strategy === 'margin') {
      const marginDurations = (site?.marginDurations ?? []).filter((sec) => sec > 0);
      return marginDurations.length > 0
        ? marginDurations
        : DEFAULT_MARGIN_DURATIONS.filter((sec) => sec > 0);
    }
    if (site?.positionDurations && site.positionDurations.length > 0) {
      return site.positionDurations;
    }
    return DEFAULT_HORIZONS;
  }, [site, bot.strategy]);

  useEffect(() => {
    if (!siteLoaded || availableHorizons.length === 0) return;
    if (!availableHorizons.includes(bot.horizonSec)) {
      updateConfig({ horizonSec: availableHorizons[0] });
    }
  }, [siteLoaded, availableHorizons, bot.horizonSec, updateConfig]);

  async function handleSubscribe() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/ai/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const raw = await response.text();
      type SubscribePayload = {
        access?: { active: boolean; expiresAt: number };
        priceMga?: number;
        priceInCurrency?: number;
        currency?: string;
        error?: string;
      };
      let data: SubscribePayload | null = null;
      try {
        data = JSON.parse(raw) as SubscribePayload;
      } catch {
        data = null;
      }
      if (!response.ok || !data?.access) {
        throw new Error(data?.error ?? `HTTP ${response.status}`);
      }
      setStatus((current) =>
        current
          ? { ...current, access: { active: true, expiresAt: data!.access!.expiresAt } }
          : current,
      );
      setMgaBalance((current) =>
        current === null ? current : Math.max(0, current - (data?.priceMga ?? 0)),
      );
      pushToast({ variant: 'success', title: t('aiBuyAccess'), body: t('aiActiveLabel') });
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Activation impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleBot() {
    if (bot.active) {
      stop();
      return;
    }
    setStarting(true);
    try {
      await start();
    } finally {
      setStarting(false);
    }
  }

  const accessActive = status?.access.active === true;
  const priceMga = status?.priceMga ?? 0;
  const priceInCurrency = status?.priceInCurrency ?? null;
  const currency = status?.currency ?? 'MGA';
  const displayPrice = priceInCurrency ?? priceMga;
  const displayCurrency = priceInCurrency !== null ? (currency as AnyCurrency) : 'MGA';
  const displayDecimals = amountDecimals(displayCurrency, displayPrice);
  const insufficient = mgaBalance !== null && priceMga > 0 && mgaBalance < priceMga;

  const { displayCode } = minInfo;
  const minStakeDecimals = stakeDecimalsFor(displayCode, minInfo.minStakeDisplay);
  const minStakeFormatted = formatBotAmount(minInfo.minStakeDisplay, displayCode);
  const stakeValue = parseBotStake(bot.stake);
  const stakeInvalid = !stakeValidation.ok;
  const canStart = siteLoaded && stakeValidation.ok && !starting;

  const directionColor =
    bot.lastSignal?.direction === 'up'
      ? 'var(--positive)'
      : bot.lastSignal?.direction === 'down'
        ? 'var(--negative)'
        : 'var(--accent)';

  const realizedPnl = stats?.realizedPnlMga ?? null;
  const realizedPnlColor =
    realizedPnl === null || realizedPnl === 0
      ? 'var(--text-muted)'
      : realizedPnl > 0
        ? 'var(--positive)'
        : 'var(--negative)';
  const realizedPnlLabel =
    realizedPnl === null
      ? '—'
      : `${realizedPnl > 0 ? '+' : realizedPnl < 0 ? '−' : ''}${formatNumber(
          Math.abs(realizedPnl),
          0,
          language,
        )} Ar`;

  const horizonColsClass =
    availableHorizons.length <= 4
      ? 'grid-cols-4'
      : availableHorizons.length === 5
        ? 'grid-cols-5'
        : availableHorizons.length === 6
          ? 'grid-cols-6'
          : availableHorizons.length === 7
            ? 'grid-cols-7'
            : availableHorizons.length === 8
              ? 'grid-cols-8'
              : 'grid-cols-9';

  const hasPairWarning =
    (!!quotes && !livePairRate) ||
    (pairQuery.trim().length > 0 && filteredPairs.length === 0) ||
    minInfo.pairDisabled ||
    minInfo.tradingDisabled;

  return (
    <main className="mx-auto max-w-[600px] px-2.5 pb-1 pt-1.5 sm:px-6 sm:pb-10 sm:pt-5">
      {/* Minimal header: title, status, help & activity */}
      <div className={`flex items-center justify-between gap-2 ${accessActive ? 'mb-1 sm:mb-2' : 'mb-4 sm:mb-6'}`}>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-[16px] font-black text-[color:var(--text-primary)] sm:text-[22px]">
              {t('botTitle')}
            </h1>
            <span
              className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[9px] font-bold uppercase tracking-wider ${
                bot.active
                  ? 'border-[color:var(--positive)] bg-[color:var(--accent-soft)] text-[color:var(--positive)]'
                  : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-muted)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${bot.active ? 'pulse-dot' : ''}`}
                style={{ background: bot.active ? 'var(--positive)' : 'var(--text-muted)' }}
                aria-hidden
              />
              {bot.active ? t('botActive') : t('botInactive')}
            </span>
          </div>
          <p className="mt-0.5 hidden text-[11px] text-[color:var(--text-muted)] sm:block">
            {t('botSubtitle')}
          </p>
        </div>
        {accessActive && (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t('aiHelp')}
              title={t('aiHelp')}
              className="grid h-6 w-6 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--accent)] transition hover:border-[color:var(--accent)]"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.8.3-.9.9-.9 1.7" />
                <path d="M12 17h.01" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => setActivityOpen(true)}
              aria-label={t('botActivity')}
              title={t('botActivity')}
              className="relative grid h-6 w-6 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-secondary)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--text-primary)]"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                <path d="M4 7h16M4 12h16M4 17h10" />
              </svg>
              {bot.logs.length > 0 && (
                <span className="num absolute -right-1 -top-1 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-[color:var(--accent)] px-0.5 text-[8px] font-black leading-none text-[color:var(--accent-ink)]">
                  {bot.logs.length > 9 ? '9+' : bot.logs.length}
                </span>
              )}
            </button>
          </div>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-xl border px-3 py-2 text-[12px] font-semibold"
          style={{
            borderColor: 'color-mix(in srgb, var(--negative) 35%, transparent)',
            background: 'color-mix(in srgb, var(--negative) 10%, transparent)',
            color: 'var(--text-primary)',
          }}
        >
          {error}
        </p>
      )}

      {!hydrated || (!signedOut && !status && !error) ? (
        <div className="flex justify-center py-16">
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-[color:var(--border-strong)] border-t-[color:var(--accent)]" />
        </div>
      ) : signedOut ? (
        <div className="panel mx-auto mt-6 max-w-md p-6 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-emerald-300/25 bg-emerald-400/10">
            <BrandLogo className="h-8 w-8" />
          </div>
          <p className="mt-3 text-[15px] font-black text-[color:var(--text-primary)]">{t('botTitle')}</p>
          <p className="mt-1.5 text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
            {t('aiNotActive')}
          </p>
          <a href="/login?next=%2Fbot" className="btn btn-primary mt-4 inline-flex no-underline">
            {t('wLoginCta')}
          </a>
        </div>
      ) : !status?.enabled ? (
        <div className="panel mt-6 p-6 text-center text-sm text-[color:var(--text-secondary)]">
          {t('aiNotActive')}
        </div>
      ) : !accessActive ? (
        <div className="panel mx-auto mt-6 max-w-md p-5 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-emerald-300/25 bg-emerald-400/10">
            <BrandLogo className="h-8 w-8" />
          </div>
          <p className="mt-3 text-[14px] font-bold text-[color:var(--text-primary)]">{t('botRequiresAI')}</p>
          <p className="num mt-3 font-mono text-[24px] font-black text-[color:var(--text-primary)]">
            {formatNumber(displayPrice, displayDecimals, language)}{' '}
            <span className="text-[12px] font-bold text-[color:var(--text-muted)]">
              {displayCurrency} · {status.durationDays} {language === 'en' ? 'days' : language === 'mg' ? 'andro' : 'jours'}
            </span>
          </p>
          {priceInCurrency !== null && priceInCurrency !== priceMga && (
            <p className="num mt-1 font-mono text-[10.5px] text-[color:var(--text-muted)]">
              ≈ {formatNumber(priceMga, 0, language)} Ar
            </p>
          )}
          {mgaBalance !== null && (
            <p className="num mt-1 font-mono text-[11.5px] text-[color:var(--text-muted)]">
              {t('aiBalanceMga')} : {formatNumber(mgaBalance, 0, language)} Ar
              {insufficient && (
                <span className="block font-semibold text-[color:var(--negative)]">
                  {t('insufficientBalance')}
                </span>
              )}
            </p>
          )}
          <button
            type="button"
            disabled={busy || insufficient}
            onClick={() => void handleSubscribe()}
            className="mt-4 flex h-11 w-full items-center justify-center rounded-xl text-[13px] font-black uppercase tracking-wider text-[color:var(--accent-ink)] transition hover:brightness-110 active:scale-[0.99] disabled:opacity-45"
            style={{
              background: 'linear-gradient(135deg,#34d399 0%,#10b981 55%,#059669 100%)',
              boxShadow: '0 14px 34px -14px rgba(16,185,129,0.75)',
            }}
          >
            {busy ? '…' : `${t('aiBuyAccess')} · ${formatNumber(displayPrice, displayDecimals, language)} ${displayCurrency}`}
          </button>
          <a
            href="/wallet"
            className="mt-3 inline-block text-[11.5px] font-semibold text-[color:var(--accent)] no-underline hover:underline"
          >
            {t('navWallet')} →
          </a>
        </div>
      ) : (
        <div className="space-y-1 sm:space-y-3">
          {/* Live market chart of the bot's configured pair */}
          <BotChartPanel />

          {/* Compact config panel: all options visible on one mobile screen */}
          <section className="panel p-1.5 sm:p-4">
            {/* Pair */}
            <div>
              <div className="flex items-center gap-1.5">
                <select
                  value={`${bot.base}/${bot.quote}`}
                  disabled={bot.active}
                  aria-label={t('botPair')}
                  onChange={(event) => {
                    const [nextBase, nextQuote] = event.target.value.split('/');
                    if (nextBase && nextQuote) {
                      updateConfig({
                        base: nextBase as AnyCurrency,
                        quote: nextQuote as AnyCurrency,
                      });
                    }
                  }}
                  className="field-sm num min-w-0 flex-1 font-mono font-bold disabled:opacity-60"
                >
                  {!filteredPairs.some(
                    (pr) => pr.base === bot.base && pr.quote === bot.quote,
                  ) && (
                    <option value={`${bot.base}/${bot.quote}`}>
                      {bot.base}/{bot.quote}
                    </option>
                  )}
                  {filteredPairs.map((pr) => (
                    <option key={`${pr.base}/${pr.quote}`} value={`${pr.base}/${pr.quote}`}>
                      {pr.base}/{pr.quote}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={pairQuery}
                  disabled={bot.active}
                  onChange={(event) => setPairQuery(event.target.value)}
                  placeholder={t('pairSearchPlaceholder')}
                  aria-label={t('pairSearch')}
                  className="field-sm num w-[104px] shrink-0 font-mono disabled:opacity-60 sm:w-[160px]"
                />
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 sm:mt-1.5">
                <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
                  {quickPairs.map((qp) => {
                    const selected = bot.base === qp.base && bot.quote === qp.quote;
                    const qpDisabled = site?.disabledPairs.includes(`${qp.base}/${qp.quote}`) ?? false;
                    return (
                      <button
                        key={`${qp.base}/${qp.quote}`}
                        type="button"
                        disabled={bot.active || qpDisabled}
                        onClick={() => updateConfig({ base: qp.base, quote: qp.quote })}
                        className={`num h-6 shrink-0 rounded-md border px-1.5 font-mono text-[9.5px] font-semibold transition disabled:opacity-40 ${
                          selected
                            ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                            : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)]'
                        }`}
                      >
                        {qp.base}/{qp.quote}
                      </button>
                    );
                  })}
                </div>
                <span className="num shrink-0 font-mono text-[9.5px] text-[color:var(--text-muted)]">
                  {filteredPairs.length}/{tradablePairs.length}
                </span>
              </div>
              <div
                className={`mt-1 ${
                  hasPairWarning ? 'flex' : 'hidden sm:flex'
                } flex-wrap items-center gap-x-2 gap-y-0.5 text-[9.5px] leading-snug text-[color:var(--text-muted)]`}
              >
                {livePairRate && livePairRate.mid > 0 && (
                  <span className="num hidden font-mono sm:inline">
                    1 {bot.base} ≈{' '}
                    {formatNumber(
                      livePairRate.mid,
                      livePairRate.mid >= 1000 ? 0 : livePairRate.mid >= 1 ? 2 : 4,
                      language,
                    )}{' '}
                    {bot.quote}
                  </span>
                )}
                {quotes && !livePairRate && (
                  <span className="font-semibold text-[color:var(--negative)]">
                    {t('botPairNoQuote')}
                  </span>
                )}
                {pairQuery.trim().length > 0 && filteredPairs.length === 0 && (
                  <span className="font-semibold text-[color:var(--negative)]">
                    {t('botNoPairMatch')}
                  </span>
                )}
                {minInfo.pairDisabled && (
                  <span className="font-semibold text-[color:var(--negative)]">
                    Paire {bot.base}/{bot.quote} désactivée par l’administrateur.
                  </span>
                )}
                {minInfo.tradingDisabled && (
                  <span className="font-semibold text-[color:var(--negative)]">
                    Le trading est temporairement suspendu par l’administrateur.
                  </span>
                )}
              </div>
            </div>

            {/* Strategy: let AI choose or force Spot / Margin */}
            <div
              className="mt-1 flex items-center gap-1.5 sm:mt-1.5"
              role="group"
              aria-label={t('strategyLabel')}
            >
              <span className="shrink-0 text-[9.5px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                {t('strategyLabel')}
              </span>
              <div className="grid min-w-0 flex-1 grid-cols-3 gap-1">
                {(['auto', 'spot', 'margin'] as const).map((option) => {
                  const active = bot.strategy === option;
                  const disabled =
                    bot.active || (option === 'margin' && !marginAvailable);
                  const label =
                    option === 'auto'
                      ? t('strategyAuto')
                      : option === 'spot'
                        ? t('strategySpot')
                        : t('strategyMargin');
                  return (
                    <button
                      key={option}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() =>
                        updateConfig({ strategy: option as 'auto' | TradeStrategy })
                      }
                      className={`h-7 rounded-lg text-[10.5px] font-bold transition disabled:opacity-40 ${
                        active
                          ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                          : 'bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Margin leverage (bot setting, never chosen by the AI) */}
            {marginAvailable && bot.strategy !== 'spot' && (
              <div
                className="mt-1 flex items-center gap-1.5"
                role="group"
                aria-label={t('botLeverageLabel')}
              >
                <span className="shrink-0 text-[9.5px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                  {t('botLeverageShort')}
                </span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                  {marginLeverageOptions(maxLeverage).map((opt) => {
                    const active = botLeverage === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={bot.active}
                        aria-pressed={active}
                        onClick={() => updateConfig({ leverage: opt })}
                        className={`num h-6 shrink-0 rounded-md border px-1.5 font-mono text-[10px] font-bold transition disabled:opacity-45 ${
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
            {bot.strategy === 'margin' && !marginAvailable && (
              <p className="mt-1 text-[10px] font-semibold text-[color:var(--negative)]">
                {t('botMarginDisabled')}
              </p>
            )}

            {/* Horizon */}
            <div
              className="mt-1 flex items-center gap-1.5 sm:mt-1.5"
              role="group"
              aria-label={t('botHorizon')}
            >
              <span className="shrink-0 text-[9.5px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                {t('botHorizon')}
              </span>
              <div className={`grid min-w-0 flex-1 gap-0.5 sm:gap-1 ${horizonColsClass}`}>
                {availableHorizons.map((sec) => {
                  const active = bot.horizonSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      disabled={bot.active}
                      aria-pressed={active}
                      onClick={() => updateConfig({ horizonSec: sec })}
                      className={`num h-6 min-w-0 truncate rounded-md px-0.5 text-[9px] font-semibold leading-none disabled:opacity-60 sm:h-7 sm:rounded-lg sm:text-[10px] ${
                        active
                          ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                          : 'bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)]'
                      }`}
                    >
                      {durationShortLabel(sec, language)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Stake */}
            <div className="mt-1 sm:mt-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="truncate text-[9.5px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                  {bot.strategy === 'margin' ? t('botStakeMargin') : t('botStake')} ({displayCode})
                </label>
                <span className="num shrink-0 font-mono text-[9.5px] text-[color:var(--text-muted)]">
                  min {minStakeFormatted}
                </span>
              </div>
              <div className="mt-1 flex items-center gap-1">
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={bot.active}
                  value={bot.stake}
                  onChange={(event) => updateConfig({ stake: event.target.value })}
                  className={`field-sm num min-w-0 flex-1 font-mono text-[12px] disabled:opacity-60 ${
                    stakeInvalid && siteLoaded
                      ? '!border-[color:var(--negative)]'
                      : ''
                  }`}
                  placeholder={`Min : ${formatNumber(minInfo.minStakeDisplay, minStakeDecimals, language)}`}
                  aria-invalid={stakeInvalid && siteLoaded}
                />
                <button
                  type="button"
                  disabled={bot.active || !minInfo.ready}
                  onClick={() =>
                    updateConfig({
                      stake:
                        displayCode === 'MGA'
                          ? String(Math.ceil(minInfo.minStakeDisplay))
                          : minInfo.minStakeDisplay.toFixed(minStakeDecimals),
                    })
                  }
                  className="h-8 shrink-0 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-2 text-[9.5px] font-bold text-[color:var(--accent)] transition hover:border-[color:var(--accent)] disabled:opacity-40"
                >
                  Min
                </button>
                {[2, 5].map((mult) => (
                  <button
                    key={mult}
                    type="button"
                    disabled={bot.active || !minInfo.ready}
                    aria-label={`Stake ×${mult}`}
                    onClick={() =>
                      updateConfig({
                        stake:
                          displayCode === 'MGA'
                            ? String(Math.ceil(minInfo.minStakeDisplay * mult))
                            : (minInfo.minStakeDisplay * mult).toFixed(minStakeDecimals),
                      })
                    }
                    className="h-8 shrink-0 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-2 text-[9.5px] font-bold text-[color:var(--accent)] transition hover:border-[color:var(--accent)] disabled:opacity-40"
                  >
                    ×{mult}
                  </button>
                ))}
              </div>
              {stakeInvalid && siteLoaded ? (
                <p className="mt-1 text-[9.5px] font-semibold leading-snug text-[color:var(--negative)]">
                  {stakeValidation.error}
                </p>
              ) : (
                <div className="mt-1 hidden items-center justify-between gap-2 text-[9.5px] leading-snug text-[color:var(--text-muted)] sm:flex">
                  <span className="min-w-0 truncate">
                    Minimum respecté{' '}
                    {minInfo.isPairOverride ? (
                      <span className="rounded bg-violet-500/15 px-1 py-0.5 text-[9px] font-semibold text-violet-300">
                        {bot.base}/{bot.quote}
                      </span>
                    ) : (
                      '(global)'
                    )}
                    {displayCode !== 'MGA' && (
                      <span className="num font-mono">
                        {' '}
                        · ≈ {formatNumber(minInfo.effectiveMinMga, 0, language)} Ar
                      </span>
                    )}
                  </span>
                  {Number.isFinite(stakeValue) &&
                    stakeValue > 0 &&
                    stakeValidation.ok &&
                    displayCode !== 'MGA' && (
                      <span className="num shrink-0 font-mono">
                        ≈ {formatNumber(stakeValidation.estimatedMga, 0, language)} Ar/trade
                      </span>
                    )}
                </div>
              )}
            </div>

            {/* Threshold + Max trades */}
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              <label className="flex h-8 min-w-0 items-center gap-1.5 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-2 focus-within:border-[color:var(--accent)]">
                <span
                  title={t('botThreshold')}
                  className="min-w-0 flex-1 truncate text-[9.5px] font-semibold text-[color:var(--text-muted)]"
                >
                  {t('botThreshold')}
                </span>
                <select
                  value={bot.threshold}
                  disabled={bot.active}
                  aria-label={t('botThreshold')}
                  onChange={(event) => updateConfig({ threshold: Number(event.target.value) })}
                  className="num h-full shrink-0 cursor-pointer bg-transparent font-mono text-[11px] font-bold text-[color:var(--text-primary)] outline-none disabled:opacity-50"
                >
                  {THRESHOLDS.map((value) => (
                    <option key={value} value={value}>
                      {value}%
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex h-8 min-w-0 items-center gap-1.5 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-2 focus-within:border-[color:var(--accent)]">
                <span
                  title={t('botMaxTrades')}
                  className="min-w-0 flex-1 truncate text-[9.5px] font-semibold text-[color:var(--text-muted)]"
                >
                  {t('botMaxTrades')}
                </span>
                <select
                  value={bot.maxTrades}
                  disabled={bot.active}
                  aria-label={t('botMaxTrades')}
                  onChange={(event) => updateConfig({ maxTrades: Number(event.target.value) })}
                  className="num h-full shrink-0 cursor-pointer bg-transparent font-mono text-[11px] font-bold text-[color:var(--text-primary)] outline-none disabled:opacity-50"
                >
                  {MAX_TRADES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Start/Stop + reset */}
            <div className="mt-1 flex items-center gap-1.5 sm:mt-1.5">
              <button
                type="button"
                disabled={!bot.active && !canStart}
                onClick={() => void handleToggleBot()}
                className={`flex h-8 flex-1 items-center justify-center gap-2 rounded-lg text-[11.5px] font-bold disabled:cursor-not-allowed disabled:opacity-45 ${
                  bot.active
                    ? 'bg-[color:var(--negative)] text-white'
                    : 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                }`}
              >
                {bot.active ? t('botStop') : starting ? 'Vérification…' : t('botStart')}
              </button>
              <button
                type="button"
                onClick={resetSession}
                disabled={bot.active}
                className="h-8 shrink-0 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-3 text-[10.5px] font-semibold text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] disabled:opacity-45"
              >
                {t('botReset')}
              </button>
            </div>
          </section>

          {/* Compact status strip */}
          <section className="panel px-2.5 py-1 sm:py-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <span
                  title={t('botRealGainHint')}
                  className="shrink-0 text-[9.5px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]"
                >
                  {t('botRealGain')}
                </span>
                <span
                  title={t('botRealGainHint')}
                  className="num shrink-0 font-mono text-[12px] font-black"
                  style={{ color: realizedPnlColor }}
                >
                  {realizedPnlLabel}
                </span>
                <span className="h-3 w-px shrink-0 bg-[color:var(--border-subtle)]" aria-hidden />
                <span
                  title={t('botTotalTrades')}
                  className="shrink-0 text-[9.5px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]"
                >
                  {t('botTrades')}
                </span>
                <span
                  title={t('botTotalTrades')}
                  className="num shrink-0 font-mono text-[12px] font-black text-[color:var(--text-primary)]"
                >
                  {stats ? stats.tradesCount : '—'}
                </span>
                <span
                  title={t('botSessionTrades')}
                  className="num shrink-0 font-mono text-[9px] font-semibold text-[color:var(--text-muted)]"
                >
                  ({bot.tradesCount}/{bot.maxTrades})
                </span>
                {stats?.demo && (
                  <span
                    className="hidden shrink-0 rounded px-1 py-0.5 font-mono text-[8px] font-black uppercase tracking-wider sm:inline"
                    style={{
                      background: 'color-mix(in srgb, #f59e0b 18%, transparent)',
                      color: '#f59e0b',
                    }}
                  >
                    {t('demoBadge')}
                  </span>
                )}
                <span className="h-3 w-px shrink-0 bg-[color:var(--border-subtle)]" aria-hidden />
                {bot.lastSignal ? (
                  <span
                    className="num block min-w-0 flex-1 truncate font-mono text-[10.5px] font-bold"
                    style={{ color: directionColor }}
                  >
                    {bot.lastSignal.direction === 'up'
                      ? '↗'
                      : bot.lastSignal.direction === 'down'
                        ? '↘'
                        : '→'}{' '}
                    {bot.lastSignal.confidence}%
                    <span className="ml-1 font-semibold text-[color:var(--text-muted)]">
                      ({bot.lastSignal.predictedChangePct >= 0 ? '+' : ''}
                      {bot.lastSignal.predictedChangePct.toFixed(2)}%)
                    </span>
                    {bot.lastSignal.strategy && (
                      <span className="ml-1 text-[color:var(--text-muted)]">
                        {bot.lastSignal.strategy === 'margin'
                          ? `${t('strategyMargin')}${
                              bot.lastSignal.action === 'sell'
                                ? ` ${t('positionShort')}`
                                : bot.lastSignal.action === 'buy'
                                  ? ` ${t('positionLong')}`
                                  : ''
                            }${bot.lastSignal.leverage ? ` ${bot.lastSignal.leverage}x` : ''}`
                          : t('strategySpot')}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-[10.5px] text-[color:var(--text-muted)]">—</span>
                )}
              </div>
              {bot.active && countdownSec !== null && (
                <span className="num shrink-0 font-mono text-[10px] font-semibold text-[color:var(--text-muted)]">
                  {countdownSec}s
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] leading-snug text-[color:var(--text-secondary)]">
              <span className="flex min-w-0 items-center gap-1.5">
                {analyzing && (
                  <span className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border-2 border-[color:var(--border-strong)] border-t-[color:var(--accent)]" />
                )}
                <span className="truncate">
                  {bot.active ? bot.status || t('botRunningNote') : t('botIdleNote')}
                </span>
              </span>
              {bot.active && (
                <button
                  type="button"
                  onClick={runNow}
                  disabled={analyzing}
                  className="h-6 shrink-0 whitespace-nowrap rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-2 text-[9.5px] font-semibold text-[color:var(--text-secondary)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--text-primary)] disabled:opacity-45"
                >
                  {analyzing ? t('botStatusAnalyzing') : t('botRunNow')}
                </button>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Bot help popup */}
      {helpOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('aiHelpTitle')}
        >
          <button
            type="button"
            aria-label={t('wClose')}
            onClick={() => setHelpOpen(false)}
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
          />
          <div className="rise relative z-10 max-h-[85vh] w-full max-w-[400px] overflow-y-auto rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] p-4 shadow-2xl">
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              aria-label={t('wClose')}
              className="absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] transition hover:text-[color:var(--text-primary)]"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
            <p className="pr-8 text-[13px] font-black text-[color:var(--text-primary)]">
              {t('botTitle')}
            </p>
            <p className="mt-1 text-[11.5px] leading-snug text-[color:var(--text-secondary)]">
              {t('botSubtitle')}
            </p>
            <div className="mt-3 space-y-2 border-t border-[color:var(--border-subtle)] pt-3 text-[11px] leading-snug text-[color:var(--text-secondary)]">
              <p>• {t('guideS5Body')}</p>
              <p>• {t('botStakeAdaptiveNote')}</p>
              {marginAvailable && (
                <p>• {tf('botLeverageNote', { leverage: botLeverage, max: maxLeverage })}</p>
              )}
              <p>• {t('botWarning')}</p>
            </div>
          </div>
        </div>
      )}

      {/* Activity log popup */}
      {activityOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('botActivity')}
        >
          <button
            type="button"
            aria-label={t('wClose')}
            onClick={() => setActivityOpen(false)}
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
          />
          <div className="rise relative z-10 flex max-h-[82vh] w-full max-w-[400px] flex-col rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] p-4 shadow-2xl">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-[12px] font-bold text-[color:var(--text-primary)]">
                {t('botActivity')}
              </p>
              <div className="flex items-center gap-1.5">
                {bot.logs.length > 0 && (
                  <button
                    type="button"
                    onClick={clearLogs}
                    className="rounded px-1.5 py-1 text-[10px] font-semibold text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                  >
                    {t('botReset')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActivityOpen(false)}
                  aria-label={t('wClose')}
                  className="grid h-7 w-7 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] transition hover:text-[color:var(--text-primary)]"
                >
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
            </div>
            {bot.logs.length === 0 ? (
              <p className="py-4 text-center text-[11px] text-[color:var(--text-muted)]">
                {t('botNoActivity')}
              </p>
            ) : (
              <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 text-[11px]">
                {bot.logs.slice(0, 15).map((log) => (
                  <li
                    key={log.id}
                    className="flex items-start gap-2 text-[color:var(--text-secondary)]"
                  >
                    <span
                      className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{
                        background:
                          log.kind === 'trade'
                            ? 'var(--positive)'
                            : log.kind === 'error'
                              ? 'var(--negative)'
                              : 'var(--text-muted)',
                      }}
                    />
                    <span className="flex-1 break-words">{log.text}</span>
                    <span className="num shrink-0 text-[9px] text-[color:var(--text-muted)]">
                      {new Date(log.at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
