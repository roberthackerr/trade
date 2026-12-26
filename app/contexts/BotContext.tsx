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
import { API_BASE_PATH } from '../lib/fx';
import { isAnyCurrency, type AnyCurrency } from '../lib/pairs';
import {
  clampBotLeverage,
  computeBotMinimum,
  DEFAULT_BOT_LEVERAGE,
  formatBotAmount,
  parseBotStake,
  stakeDecimalsFor,
  validateBotStake,
  type BotMinimumInfo,
  type BotStakeValidation,
  type BotStrategy,
} from '../lib/bot-math';
import {
  DEFAULT_POSITION_DURATIONS,
  durationShortLabel,
  type SiteSettings,
  type TradeStrategy,
} from '../lib/site-shared';

export {
  computeBotMinimum,
  formatBotAmount,
  parseBotStake,
  stakeDecimalsFor,
  validateBotStake,
} from '../lib/bot-math';
export type { BotMinimumInfo, BotStakeValidation, BotStrategy } from '../lib/bot-math';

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
  /** User-configured starting stake (display currency); the bot adapts it to balance. */
  stake: string;
  threshold: number;
  maxTrades: number;
  tradesCount: number;
  logs: BotLog[];
  lastSignal: BotLastSignal | null;
  status: string;
  lastRunAt: number | null;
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

const STORAGE_KEY = 'nrbtrade-bot-v1';
const BOT_INTERVAL_MS = 30_000;
const THRESHOLDS = [50, 60, 70, 80, 90, 95];
const MAX_TRADES = [1, 3, 5, 10, 20, 50];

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

function formatStakeForLog(value: number, code: AnyCurrency): string {
  if (!(value > 0)) return `0 ${code}`;
  return formatBotAmount(value, code);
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

      // Let the server compute the live spendable balance and adapt the
      // configured starting stake when it exceeds what the wallet can fund.
      const balanceParams = new URLSearchParams({
        base: latestCfg.base,
        quote: latestCfg.quote,
        strategy: resolvedStrategy,
        side: tradeSide,
        leverage: String(finalLeverage),
        durationSec: String(finalDuration),
        stake: latestCfg.stake,
      });
      let balanceResponse: Response;
      try {
        balanceResponse = await fetch(
          `${API_BASE_PATH}/api/bot/balance?${balanceParams.toString()}`,
          { cache: 'no-store' },
        );
      } catch (networkError) {
        transientFailure = true;
        throw networkError instanceof Error
          ? new Error(`Solde indisponible : ${networkError.message}`)
          : new Error('Solde indisponible.');
      }
      const balanceRaw = await balanceResponse.text();
      type BalancePlanPayload = {
        ok?: boolean;
        reason?: 'invalid' | 'below_minimum';
        error?: string;
        adapted?: boolean;
        stakeValue?: number;
        baseAmount?: number;
        estimatedMga?: number;
        neededQuote?: number;
        spendableQuote?: number;
        maxStakeDisplay?: number;
        minimumStakeDisplay?: number;
        displayCode?: string;
      };
      let balanceData: BalancePlanPayload | null = null;
      try {
        balanceData = JSON.parse(balanceRaw) as BalancePlanPayload;
      } catch {
        balanceData = null;
      }
      if (!balanceResponse.ok || !balanceData) {
        if (balanceResponse.status >= 500 || balanceResponse.status === 408) {
          transientFailure = true;
        }
        throw new Error(balanceData?.error ?? `HTTP ${balanceResponse.status}`);
      }
      const planDisplay: AnyCurrency =
        typeof balanceData.displayCode === 'string' && isAnyCurrency(balanceData.displayCode)
          ? balanceData.displayCode
          : latestWallet;

      if (balanceData.ok !== true) {
        if (balanceData.reason === 'below_minimum') {
          const minStake =
            typeof balanceData.minimumStakeDisplay === 'number' &&
            Number.isFinite(balanceData.minimumStakeDisplay)
              ? Math.max(0, balanceData.minimumStakeDisplay)
              : 0;
          const availableStake =
            typeof balanceData.maxStakeDisplay === 'number' &&
            Number.isFinite(balanceData.maxStakeDisplay)
              ? Math.max(0, balanceData.maxStakeDisplay)
              : 0;
          const minLabel = formatBotAmount(minStake, planDisplay);
          const availableLabel = formatStakeForLog(availableStake, planDisplay);
          const message = tf('botLogBalanceTooLow', {
            min: minLabel,
            available: availableLabel,
          });
          const status = tf('botStatusInsufficient', {
            min: minLabel,
            available: availableLabel,
          });
          if (!ctxRef.current.bot.active) return;
          setBot((prev) => ({
            ...prev,
            status,
            lastRunAt: Date.now(),
            logs: appendLog(prev.logs, makeLog('info', message)),
          }));
          return;
        }
        throw new Error(balanceData.error ?? 'Configuration du bot invalide.');
      }

      const planStake = balanceData.stakeValue;
      const planBaseAmount = balanceData.baseAmount;
      if (
        typeof planStake !== 'number' ||
        !Number.isFinite(planStake) ||
        planStake <= 0 ||
        typeof planBaseAmount !== 'number' ||
        !Number.isFinite(planBaseAmount) ||
        planBaseAmount <= 0
      ) {
        throw new Error('Montant du bot invalide.');
      }
      const adapted = balanceData.adapted === true;
      const requestedStakeValue = parseBotStake(latestCfg.stake);

      const tradeResponse = await fetch(`${API_BASE_PATH}/api/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base: latestCfg.base,
          quote: latestCfg.quote,
          side: tradeSide,
          strategy: resolvedStrategy,
          amount: planBaseAmount,
          durationSec: finalDuration,
          source: 'bot',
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
        const tradeError = tradeData?.error ?? `HTTP ${tradeResponse.status}`;
        // Balance moved between the plan and the order: keep the bot armed so
        // the next cycle re-adapts the stake to the fresh balance.
        if (
          tradeResponse.status === 409 &&
          /insuffisant/i.test(tradeError) &&
          ctxRef.current.bot.active
        ) {
          setBot((prev) => ({
            ...prev,
            status: t('botStatusReadapting'),
            lastRunAt: Date.now(),
            logs: appendLog(
              prev.logs,
              makeLog('error', tf('botLogBalanceRetry', { message: tradeError })),
            ),
          }));
          return;
        }
        // Quote moved between sizing and execution (or the admin limit was
        // refreshed in between): never execute below the minimum, skip this
        // cycle and let the next one recompute from fresh prices/settings.
        if (
          tradeResponse.status === 400 &&
          /minimum|trop petit/i.test(tradeError) &&
          ctxRef.current.bot.active
        ) {
          setBot((prev) => ({
            ...prev,
            status: t('botStatusReadapting'),
            lastRunAt: Date.now(),
            logs: appendLog(
              prev.logs,
              makeLog('error', tf('botLogMinimumRetry', { message: tradeError })),
            ),
          }));
          return;
        }
        throw new Error(tradeError);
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
        stake: planStake,
        currency: planDisplay,
        duration: durationLabel,
        confidence: pred.confidence,
      });
      const adaptedLog =
        adapted && Number.isFinite(requestedStakeValue) && requestedStakeValue > 0
          ? makeLog(
              'info',
              tf('botLogStakeAdapted', {
                stake: formatBotAmount(planStake, planDisplay),
                requested: formatBotAmount(requestedStakeValue, planDisplay),
              }),
            )
          : null;
      const nextCount = ctxRef.current.bot.tradesCount + 1;
      const reachedMax = nextCount >= latestCfg.maxTrades;
      setBot((prev) => {
        let logs = prev.logs;
        if (adaptedLog) logs = appendLog(logs, adaptedLog);
        logs = appendLog(logs, makeLog('trade', tradeText));
        if (reachedMax) {
          logs = appendLog(
            logs,
            makeLog('info', tf('botLogMaxTrades', { max: latestCfg.maxTrades })),
          );
        }
        return {
          ...prev,
          lastSignal: {
            ...lastSignal,
            leverage: resolvedStrategy === 'margin' ? finalLeverage : null,
          },
          lastRunAt: Date.now(),
          tradesCount: nextCount,
          active: reachedMax ? false : prev.active,
          status: reachedMax ? '' : t('botStatusWaiting'),
          logs,
        };
      });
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
