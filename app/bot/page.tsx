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
  const [signedOut, setSignedOut] = useState(false);
  const [mgaBalance, setMgaBalance] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [pairQuery, setPairQuery] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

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

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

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

  const horizonColsClass =
    availableHorizons.length <= 4
      ? 'grid-cols-4'
      : availableHorizons.length === 5
        ? 'grid-cols-5'
        : 'grid-cols-4 sm:grid-cols-6';

  return (
    <main className="mx-auto max-w-[600px] px-4 pb-10 pt-5 sm:px-6 sm:pt-7">
      {/* Minimal header */}
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-[22px] font-black text-[color:var(--text-primary)]">{t('botTitle')}</h1>
          <p className="mt-1 text-[12px] text-[color:var(--text-muted)]">{t('botSubtitle')}</p>
        </div>
        <div
          className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${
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
        </div>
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
        <div className="space-y-4">
          {/* Live market chart of the bot's configured pair */}
          <BotChartPanel />

          {/* Config panel */}
          <section className="panel p-4">
            {/* Pair */}
            <div className="mb-4">
              <label className="mb-2 block text-[11px] font-semibold text-[color:var(--text-secondary)]">
                {t('botPair')}
              </label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {quickPairs.map((qp) => {
                  const selected = bot.base === qp.base && bot.quote === qp.quote;
                  const qpDisabled = site?.disabledPairs.includes(`${qp.base}/${qp.quote}`) ?? false;
                  return (
                    <button
                      key={`${qp.base}/${qp.quote}`}
                      type="button"
                      disabled={bot.active || qpDisabled}
                      onClick={() => updateConfig({ base: qp.base, quote: qp.quote })}
                      className={`num rounded-lg border px-2 py-1 font-mono text-[10.5px] font-semibold transition disabled:opacity-40 ${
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
              <input
                type="text"
                value={pairQuery}
                disabled={bot.active}
                onChange={(event) => setPairQuery(event.target.value)}
                placeholder={t('pairSearchPlaceholder')}
                aria-label={t('pairSearch')}
                className="field num mb-2 w-full font-mono text-[12px] disabled:opacity-60"
              />
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px] text-[color:var(--text-muted)]">
                <span>{tf('botPairsCount', { count: filteredPairs.length, total: tradablePairs.length })}</span>
                {pairQuery.trim().length > 0 && filteredPairs.length === 0 && (
                  <span className="font-semibold text-[color:var(--negative)]">
                    {t('botNoPairMatch')}
                  </span>
                )}
              </div>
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
                className="field num w-full font-mono text-[13px] disabled:opacity-60"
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
              {quotes && !livePairRate && (
                <p className="mt-1.5 text-[11px] font-semibold text-[color:var(--negative)]">
                  {t('botPairNoQuote')}
                </p>
              )}
              {livePairRate && livePairRate.mid > 0 && (
                <p className="num mt-1 font-mono text-[11px] text-[color:var(--text-muted)]">
                  1 {bot.base} ≈{' '}
                  {formatNumber(
                    livePairRate.mid,
                    livePairRate.mid >= 1000 ? 0 : livePairRate.mid >= 1 ? 2 : 4,
                    language,
                  )}{' '}
                  {bot.quote}
                </p>
              )}
              {minInfo.pairDisabled && (
                <p className="mt-1.5 text-[11px] font-semibold text-[color:var(--negative)]">
                  Paire {bot.base}/{bot.quote} désactivée par l’administrateur.
                </p>
              )}
              {minInfo.tradingDisabled && (
                <p className="mt-1.5 text-[11px] font-semibold text-[color:var(--negative)]">
                  Le trading est temporairement suspendu par l’administrateur.
                </p>
              )}
            </div>

            {/* Strategy: let AI choose or force Spot / Margin */}
            <div className="mb-4">
              <label className="mb-2 block text-[11px] font-semibold text-[color:var(--text-secondary)]">
                {t('strategyLabel')}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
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
                      className={`h-9 rounded-lg text-[11px] font-bold transition disabled:opacity-40 ${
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
              {marginAvailable && bot.strategy !== 'spot' && (
                <div className="mt-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[color:var(--text-secondary)]">
                      {t('botLeverageLabel')}
                    </span>
                    <span className="num font-mono text-[11px] font-bold text-[color:var(--accent)]">
                      {botLeverage}x
                    </span>
                  </div>
                  <div className="no-scrollbar flex items-center gap-1 overflow-x-auto pb-0.5">
                    {marginLeverageOptions(maxLeverage).map((opt) => {
                      const active = botLeverage === opt;
                      return (
                        <button
                          key={opt}
                          type="button"
                          disabled={bot.active}
                          aria-pressed={active}
                          onClick={() => updateConfig({ leverage: opt })}
                          className={`num h-7 shrink-0 rounded-lg border px-2.5 font-mono text-[11px] font-bold transition disabled:opacity-45 ${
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
              {marginAvailable && bot.strategy !== 'spot' && (
                <p className="mt-1 text-[10.5px] leading-snug text-[color:var(--text-muted)]">
                  {tf('botLeverageNote', { leverage: botLeverage, max: maxLeverage })}
                </p>
              )}
              {bot.strategy === 'margin' && !marginAvailable && (
                <p className="mt-1.5 text-[11px] font-semibold text-[color:var(--negative)]">
                  {t('botMarginDisabled')}
                </p>
              )}
            </div>

            {/* Horizon */}
            <div className="mb-4">
              <label className="mb-2 block text-[11px] font-semibold text-[color:var(--text-secondary)]">
                {t('botHorizon')}
              </label>
              <div className={`grid gap-1.5 ${horizonColsClass}`}>
                {availableHorizons.map((sec) => {
                  const active = bot.horizonSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      disabled={bot.active}
                      onClick={() => updateConfig({ horizonSec: sec })}
                      className={`num h-9 rounded-lg text-[11px] font-medium disabled:opacity-60 ${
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

            {/* Stake, Threshold, Max Trades */}
            <div className="mb-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-1">
                  <label className="text-[11px] font-semibold text-[color:var(--text-secondary)]">
                    {bot.strategy === 'margin' ? t('botStakeMargin') : t('botStake')} ({displayCode})
                  </label>
                  <span className="flex items-center gap-1">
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
                      className="rounded px-1.5 py-0.5 text-[10px] font-bold text-[color:var(--accent)] hover:bg-[color:var(--accent-soft)] disabled:opacity-45"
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
                        className="rounded px-1.5 py-0.5 text-[10px] font-bold text-[color:var(--accent)] hover:bg-[color:var(--accent-soft)] disabled:opacity-45"
                      >
                        ×{mult}
                      </button>
                    ))}
                  </span>
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={bot.active}
                  value={bot.stake}
                  onChange={(event) => updateConfig({ stake: event.target.value })}
                  className={`field num font-mono text-[13px] disabled:opacity-60 ${
                    stakeInvalid && siteLoaded
                      ? '!border-[color:var(--negative)]'
                      : ''
                  }`}
                  placeholder={`Min : ${formatNumber(minInfo.minStakeDisplay, minStakeDecimals, language)}`}
                  aria-invalid={stakeInvalid && siteLoaded}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-[color:var(--text-secondary)]">
                  {t('botThreshold')}
                </label>
                <select
                  value={bot.threshold}
                  disabled={bot.active}
                  onChange={(event) => updateConfig({ threshold: Number(event.target.value) })}
                  className="field num font-mono text-[13px] disabled:opacity-60"
                >
                  {THRESHOLDS.map((value) => (
                    <option key={value} value={value}>
                      {value}%
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-[color:var(--text-secondary)]">
                  {t('botMaxTrades')}
                </label>
                <select
                  value={bot.maxTrades}
                  disabled={bot.active}
                  onChange={(event) => updateConfig({ maxTrades: Number(event.target.value) })}
                  className="field num font-mono text-[13px] disabled:opacity-60"
                >
                  {MAX_TRADES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Minimum price enforcement info */}
            <div
              className="mb-4 rounded-lg border px-3 py-2 text-[11px]"
              style={{
                borderColor:
                  stakeInvalid && siteLoaded
                    ? 'color-mix(in srgb, var(--negative) 40%, transparent)'
                    : 'var(--border-subtle)',
                background:
                  stakeInvalid && siteLoaded
                    ? 'color-mix(in srgb, var(--negative) 8%, transparent)'
                    : 'var(--bg-canvas)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[color:var(--text-secondary)]">
                  Prix minimum respecté{' '}
                  {minInfo.isPairOverride ? (
                    <span className="ml-1 rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-300">
                      {bot.base}/{bot.quote}
                    </span>
                  ) : (
                    <span className="ml-1 text-[10px] text-[color:var(--text-muted)]">(global)</span>
                  )}
                </span>
                <span className="num font-mono font-bold text-[color:var(--text-primary)]">
                  {minStakeFormatted}
                  {displayCode !== 'MGA' && (
                    <span className="ml-1 font-normal text-[color:var(--text-muted)]">
                      (≈ {formatNumber(minInfo.effectiveMinMga, 0, language)} Ar)
                    </span>
                  )}
                </span>
              </div>
              {stakeInvalid && siteLoaded ? (
                <p className="mt-1 font-semibold text-[color:var(--negative)]">
                  {stakeValidation.error}
                </p>
              ) : (
                Number.isFinite(stakeValue) &&
                stakeValue > 0 &&
                stakeValidation.ok &&
                displayCode !== 'MGA' && (
                  <p className="num mt-1 text-[10.5px] text-[color:var(--text-muted)]">
                    ≈ {formatNumber(stakeValidation.estimatedMga, 0, language)} Ar par trade
                  </p>
                )
              )}
              {minInfo.governedByBaseMicro && (
                <p className="mt-1 text-[10.5px] text-[color:var(--text-muted)]">
                  Fixé par la quantité minimale de base ({(minInfo.minBaseMicro / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 6 })} {bot.base}).
                </p>
              )}
            </div>
            <p className="mb-4 mt-2 text-[10.5px] leading-snug text-[color:var(--text-muted)]">
              {t('botStakeAdaptiveNote')}
            </p>

            {/* Start/Stop button */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!bot.active && !canStart}
                onClick={() => void handleToggleBot()}
                className={`flex h-11 flex-1 items-center justify-center gap-2 rounded-lg text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${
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
                className="h-11 shrink-0 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-4 text-[13px] font-semibold text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] disabled:opacity-45"
              >
                {t('botReset')}
              </button>
            </div>
          </section>

          {/* Status panel */}
          <section className="panel p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-semibold text-[color:var(--text-muted)]">{t('botTrades')}</p>
                <p className="num font-mono text-[18px] font-black text-[color:var(--text-primary)]">
                  {bot.tradesCount}/{bot.maxTrades}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-semibold text-[color:var(--text-muted)]">{t('botLastSignal')}</p>
                {bot.lastSignal ? (
                  <p className="num font-mono text-[14px] font-bold" style={{ color: directionColor }}>
                    {bot.lastSignal.direction === 'up' ? '↗' : bot.lastSignal.direction === 'down' ? '↘' : '→'} {bot.lastSignal.confidence}%
                    <span className="ml-1.5 text-[10.5px] font-semibold text-[color:var(--text-muted)]">
                      ({bot.lastSignal.predictedChangePct >= 0 ? '+' : ''}
                      {bot.lastSignal.predictedChangePct.toFixed(2)}%)
                    </span>
                    {bot.lastSignal.strategy && (
                      <span className="block text-[9.5px] font-semibold text-[color:var(--text-muted)]">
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
                  </p>
                ) : (
                  <p className="text-[12px] text-[color:var(--text-muted)]">—</p>
                )}
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-[color:var(--text-secondary)]">
              <span className="flex items-center gap-1.5">
                {analyzing && (
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-[color:var(--border-strong)] border-t-[color:var(--accent)]" />
                )}
                {bot.active ? bot.status || t('botRunningNote') : t('botIdleNote')}
              </span>
              <span className="num shrink-0 font-mono text-[10.5px] text-[color:var(--text-muted)]">
                {bot.active && countdownSec !== null && !analyzing
                  ? `${countdownSec} s · `
                  : ''}
                {bot.base}/{bot.quote}
              </span>
            </div>
            {bot.active && (
              <button
                type="button"
                onClick={runNow}
                disabled={analyzing}
                className="mt-2.5 h-8 w-full rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[11px] font-semibold text-[color:var(--text-secondary)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--text-primary)] disabled:opacity-45"
              >
                {analyzing ? t('botStatusAnalyzing') : t('botRunNow')}
              </button>
            )}
          </section>

          {/* Activity log */}
          <section className="panel p-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-[11px] font-semibold text-[color:var(--text-muted)]">{t('botActivity')}</p>
              {bot.logs.length > 0 && (
                <button
                  type="button"
                  onClick={clearLogs}
                  className="text-[10px] text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
                >
                  {t('botReset')}
                </button>
              )}
            </div>
            {bot.logs.length === 0 ? (
              <p className="text-center text-[11px] text-[color:var(--text-muted)]">{t('botNoActivity')}</p>
            ) : (
              <ul className="max-h-[220px] space-y-2 overflow-y-auto text-[11px]">
                {bot.logs.slice(0, 15).map((log) => (
                  <li key={log.id} className="flex items-start gap-2 text-[color:var(--text-secondary)]">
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
                      {new Date(log.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
