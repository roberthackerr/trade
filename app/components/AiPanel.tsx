'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import { useNotifications } from '../contexts/NotificationContext';
import BrandLogo from './BrandLogo';
import { API_BASE_PATH, formatNumber } from '../lib/fx';
import { amountDecimals, pairDecimals, pairRate, type AnyCurrency } from '../lib/pairs';
import { durationShortLabel, type TradeStrategy } from '../lib/site-shared';

type AiStatus = {
  enabled: boolean;
  priceMga: number;
  priceInCurrency: number | null;
  currency: string;
  durationDays: number;
  provider: string;
  aiConfigured: boolean;
  availableMga?: number | null;
  access: { active: boolean; expiresAt: number | null };
};

type AiPrediction = {
  id: string;
  base: string;
  quote: string;
  horizonSec: number;
  direction: 'up' | 'down' | 'neutral';
  confidence: number;
  predictedChangePct: number;
  strategy?: 'spot' | 'margin';
  recommendedDurationSec?: number | null;
  recommendedLeverage?: number | null;
  probabilityUp: number;
  targetPrice: number;
  invalidationPrice: number;
  action: 'buy' | 'sell' | 'wait';
  price: number;
  createdAt: number;
  expiresAt: number;
};

const HORIZONS = [15, 60, 300, 900, 3600, 14_400, 43_200, 86_400, 259_200, 604_800];

async function readJsonSafe<T>(response: Response): Promise<T> {
  const raw = await response.text();
  let data: (T & { error?: string }) | null = null;
  try {
    data = JSON.parse(raw) as T & { error?: string };
  } catch {
    // Fall through to the generic error below.
  }
  if (!data) throw new Error(`Réponse serveur invalide (${response.status}).`);
  if (!response.ok) throw new Error(data.error ?? `Erreur HTTP ${response.status}`);
  return data;
}

function ConfidenceRing({
  value,
  color,
  label,
}: {
  value: number;
  color: string;
  label: string;
}) {
  const radius = 25;
  const circumference = 2 * Math.PI * radius;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      className="relative grid h-[62px] w-[62px] shrink-0 place-items-center"
      title={`${label} ${Math.round(pct)}%`}
      aria-label={`${label} ${Math.round(pct)}%`}
    >
      <svg viewBox="0 0 64 64" className="h-full w-full -rotate-90">
        <circle cx="32" cy="32" r={radius} fill="none" stroke="var(--border-strong)" strokeWidth="5" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - pct / 100)}
          className="transition-all duration-700 ease-out"
        />
      </svg>
      <span className="num absolute font-mono text-[15px] font-black tabular-nums text-[color:var(--text-primary)]">
        {Math.round(pct)}%
      </span>
    </div>
  );
}

function ForecastChart({
  series,
  prediction,
}: {
  series: number[];
  prediction: AiPrediction;
}) {
  const gradientId = useId().replace(/:/g, '');
  const actual = series
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0)
    .slice(-48);
  if (actual.length < 2) return null;

  const last = prediction.price > 0 ? prediction.price : actual[actual.length - 1];
  const target =
    prediction.targetPrice > 0
      ? prediction.targetPrice
      : last * (1 + prediction.predictedChangePct / 100);
  const all = [...actual, target];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || Math.abs(max) * 0.001 || 1;
  const W = 320;
  const H = 88;
  const PX = 6;
  const PY = 10;
  const xAt = (index: number, count: number) => PX + (index / Math.max(1, count - 1)) * (W - PX * 2);
  const yAt = (value: number) => PY + (1 - (value - min) / span) * (H - PY * 2);

  const actualPoints = actual.map(
    (value, index) => `${xAt(index, actual.length).toFixed(1)},${yAt(value).toFixed(1)}`,
  );
  const linePath = `M${actualPoints.join(' L')}`;
  const lastX = xAt(actual.length - 1, actual.length);
  const lastY = yAt(actual[actual.length - 1]);
  const targetX = W - PX;
  const targetY = yAt(target);
  const controlX = (lastX + targetX) / 2;
  const forecastPath = `M${lastX.toFixed(1)},${lastY.toFixed(1)} Q${controlX.toFixed(1)},${lastY.toFixed(1)} ${targetX.toFixed(1)},${targetY.toFixed(1)}`;
  const color =
    prediction.direction === 'up'
      ? 'var(--positive)'
      : prediction.direction === 'down'
        ? 'var(--negative)'
        : 'var(--accent)';
  const areaPath = `${linePath} L${lastX.toFixed(1)},${H - PY} L${xAt(0, actual.length).toFixed(1)},${H - PY} Z`;

  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)]">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="h-[86px] w-full"
        role="img"
        aria-label="forecast"
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.26" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradientId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={forecastPath}
          fill="none"
          stroke={color}
          strokeWidth="1.7"
          strokeDasharray="4 4"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          opacity="0.9"
        />
        <circle cx={lastX} cy={lastY} r="2.6" fill={color} />
        <circle cx={targetX} cy={targetY} r="3" fill={color} opacity="0.9" />
      </svg>
    </div>
  );
}

export default function AiPanel({
  base,
  quote,
  onClose,
}: {
  base: AnyCurrency;
  quote: AnyCurrency;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  const { quotes } = useMarket();
  const { pushToast } = useNotifications();

  const [status, setStatus] = useState<AiStatus | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [mgaBalance, setMgaBalance] = useState<number | null>(null);
  const [maxLeverage, setMaxLeverage] = useState(1);
  const [horizons, setHorizons] = useState<number[]>([...HORIZONS]);
  const [horizonSec, setHorizonSec] = useState(60);
  const [strategy, setStrategy] = useState<'auto' | TradeStrategy>('auto');
  const [prediction, setPrediction] = useState<AiPrediction | null>(null);
  const [series, setSeries] = useState<number[]>([]);
  const [busy, setBusy] = useState<'analyze' | 'auto' | 'subscribe' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    setBusy(null);
    setPrediction(null);
    setSeries([]);
    setError('');
    setNotice('');
    setAutoRefresh(false);
    setRetryAt(0);
  }, [base, quote]);

  useEffect(
    () => () => {
      const controller = abortRef.current;
      abortRef.current = null;
      controller?.abort();
    },
    [],
  );

  useEffect(() => {
    const id = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (helpOpen) setHelpOpen(false);
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [helpOpen, onClose]);

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_PATH}/api/ai/status`, { cache: 'no-store' });
      if (response.status === 401) {
        setSignedOut(true);
        return;
      }
      const data = await readJsonSafe<AiStatus>(response);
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
    let active = true;
    const loadSite = () => {
      fetch(`${API_BASE_PATH}/api/site`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((raw) => {
          const data = raw as {
            site?: {
              maxLeverage?: number;
              positionDurations?: number[];
              marginDurations?: number[];
            };
          } | null;
          if (!active || !data?.site) return;
          const maxLev = Math.max(1, Math.floor(data.site.maxLeverage ?? 1));
          setMaxLeverage(maxLev);
          if (maxLev < 2) {
            setStrategy((prev) => (prev === 'margin' ? 'spot' : prev));
          }
          // Horizon choices must follow the admin-configured durations (the
          // server snaps to the closest allowed one, same rule as /api/trade).
          const union = Array.from(
            new Set(
              [
                ...(data.site.positionDurations ?? []),
                ...(data.site.marginDurations ?? []),
              ].filter((sec) => Number.isSafeInteger(sec) && sec > 0),
            ),
          ).sort((a, b) => a - b);
          if (union.length > 0) {
            setHorizons(union);
            setHorizonSec((prev) => {
              if (union.includes(prev)) return prev;
              let best = union[0];
              let bestDiff = Infinity;
              for (const d of union) {
                const diff = Math.abs(d - prev);
                if (diff < bestDiff) {
                  bestDiff = diff;
                  best = d;
                }
              }
              return best;
            });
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
  }, []);

  const marginAvailable = maxLeverage >= 2;

  const analyze = useCallback(
    async (mode: 'manual' | 'auto') => {
      if (abortRef.current) return;
      const controller = new AbortController();
      abortRef.current = controller;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 60_000);
      setBusy(mode === 'manual' ? 'analyze' : 'auto');
      if (mode === 'manual') {
        setError('');
        setNotice('');
      }
      try {
        const response = await fetch(`${API_BASE_PATH}/api/ai/predict`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            base,
            quote,
            horizonSec,
            strategy: strategy === 'auto' ? undefined : strategy,
            language,
          }),
          cache: 'no-store',
          signal: controller.signal,
        });
        if (abortRef.current !== controller) return;
        const raw = await response.text();
        if (abortRef.current !== controller) return;
        type PredictPayload = {
          prediction?: AiPrediction;
          series?: number[];
          error?: string;
          retryAfterSec?: number;
        };
        let data: PredictPayload | null = null;
        try {
          data = JSON.parse(raw) as PredictPayload;
        } catch {
          data = null;
        }
        if (!response.ok || !data?.prediction) {
          if (response.status === 402) {
            setAutoRefresh(false);
            setStatus((current) =>
              current
                ? { ...current, access: { active: false, expiresAt: current.access.expiresAt } }
                : current,
            );
            void loadStatus();
          }
          if (mode === 'auto' && response.status === 429) {
            const retrySec = Number(data?.retryAfterSec);
            setRetryAt(Date.now() + Math.max(1, Number.isFinite(retrySec) ? retrySec : 15) * 1000 + 300);
          }
          throw new Error(data?.error ?? `Erreur HTTP ${response.status}`);
        }
        setPrediction(data.prediction);
        setSeries(Array.isArray(data.series) ? data.series : []);
        setAutoRefresh(true);
        setRetryAt(0);
        if (mode === 'auto') setError('');
      } catch (cause) {
        if (abortRef.current !== controller) return;
        if (controller.signal.aborted && !timedOut) return;
        if (mode === 'auto') {
          // Keep the cycle alive: retry after a short delay when the provider,
          // network or timeout failed, without disturbing the current card.
          setRetryAt((current) =>
            current > Date.now() ? current : Date.now() + 15_000,
          );
        } else {
          setError(
            timedOut
              ? 'Analyse trop longue, réessayez.'
              : cause instanceof Error
                ? cause.message
                : 'Analyse impossible.',
          );
        }
      } finally {
        window.clearTimeout(timeout);
        if (abortRef.current === controller) {
          abortRef.current = null;
          setBusy(null);
        }
      }
    },
    [base, quote, horizonSec, strategy, language, loadStatus],
  );

  const stopAnalysis = useCallback(() => {
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    setBusy(null);
    setAutoRefresh(false);
    setRetryAt(0);
    setError('');
    setNotice(t('aiStopped'));
  }, [t]);

  // Once an analysis has been launched, refresh it automatically every time
  // the prediction expires until the panel is closed or the pair changes.
  useEffect(() => {
    if (!autoRefresh || !prediction || busy !== null) return;
    const nowMs = Date.now();
    const dueMs = Math.max((prediction.expiresAt + 1) * 1000, retryAt, nowMs + 100);
    const delay = Math.max(100, dueMs - nowMs);
    const timer = window.setTimeout(() => {
      void analyze('auto');
    }, delay);
    return () => window.clearTimeout(timer);
  }, [autoRefresh, prediction, busy, retryAt, analyze]);

  async function handleSubscribe() {
    if (busy) return;
    setBusy('subscribe');
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/ai/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await readJsonSafe<{
        access: { active: boolean; expiresAt: number };
        priceMga: number;
        priceInCurrency?: number;
        currency?: string;
        durationDays: number;
      }>(response);
      setStatus((current) =>
        current
          ? { ...current, access: { active: true, expiresAt: data.access.expiresAt } }
          : current,
      );
      setMgaBalance((current) =>
        current === null ? current : Math.max(0, current - data.priceMga),
      );
      setNotice(
        `${t('aiAccessUntil')} ${new Date(data.access.expiresAt * 1000).toLocaleDateString(
          language === 'en' ? 'en-GB' : 'fr-FR',
        )}.`,
      );
      pushToast({
        variant: 'success',
        title: t('aiBuyAccess'),
        body: `${t('aiAccessUntil')} ${new Date(data.access.expiresAt * 1000).toLocaleDateString(
          language === 'en' ? 'en-GB' : 'fr-FR',
        )}.`,
      });
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Activation impossible.');
    } finally {
      setBusy(null);
    }
  }

  function closePanel() {
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    onClose();
  }

  function applySignal() {
    if (!prediction || prediction.action === 'wait') return;
    const side = prediction.action === 'sell' ? 'sell' : 'buy';
    const recommendedStrategy: TradeStrategy =
      prediction.strategy === 'margin' ? 'margin' : 'spot';
    const durationSec =
      typeof prediction.recommendedDurationSec === 'number' &&
      Number.isFinite(prediction.recommendedDurationSec) &&
      prediction.recommendedDurationSec >= 0
        ? Math.round(prediction.recommendedDurationSec)
        : prediction.horizonSec;
    const recommendedLeverageRaw = Number(prediction.recommendedLeverage);
    const recommendedLeverage =
      recommendedStrategy === 'margin'
        ? Number.isFinite(recommendedLeverageRaw) && recommendedLeverageRaw >= 2
          ? Math.round(recommendedLeverageRaw)
          : 2
        : null;
    window.dispatchEvent(
      new CustomEvent('arx-ai-apply-signal', {
        detail: {
          base,
          quote,
          side,
          strategy: recommendedStrategy,
          durationSec,
          horizonSec: prediction.horizonSec,
          confidence: prediction.confidence,
          leverage: recommendedLeverage,
        },
      }),
    );
    const strategyLabel =
      recommendedStrategy === 'margin' ? t('strategyMargin') : t('strategySpot');
    const leverageLabel = recommendedLeverage ? ` ${recommendedLeverage}x` : '';
    const durationLabel =
      durationSec === 0
        ? t('durationNone')
        : durationShortLabel(durationSec, language);
    pushToast({
      variant: 'success',
      title: t('aiAppliedTitle'),
      body: `${base}/${quote} · ${side === 'buy' ? t('aiActionBuy') : t('aiActionSell')} · ${strategyLabel}${leverageLabel} · ${durationLabel}`,
    });
    closePanel();
  }

  const accessActive = status?.access.active === true;
  const priceMga = status?.priceMga ?? 0;
  const priceInCurrency = status?.priceInCurrency ?? null;
  const currency = status?.currency ?? 'MGA';
  const displayPrice = priceInCurrency ?? priceMga;
  const displayCurrency = priceInCurrency !== null ? (currency as AnyCurrency) : 'MGA';
  const displayDecimals = amountDecimals(displayCurrency, displayPrice);
  const insufficient = mgaBalance !== null && priceMga > 0 && mgaBalance < priceMga;
  const livePair = quotes ? pairRate(quotes, base, quote) : null;
  const liveMid = livePair?.mid ?? prediction?.price ?? null;

  const directionLabel =
    prediction?.direction === 'up'
      ? t('aiDirectionUp')
      : prediction?.direction === 'down'
        ? t('aiDirectionDown')
        : t('aiDirectionNeutral');
  const directionColor =
    prediction?.direction === 'up'
      ? 'var(--positive)'
      : prediction?.direction === 'down'
        ? 'var(--negative)'
        : 'var(--accent)';
  const predictionRemaining = prediction ? Math.max(0, prediction.expiresAt - nowSec) : 0;
  const probabilityUp =
    prediction?.probabilityUp ??
    (prediction?.direction === 'up' ? 65 : prediction?.direction === 'down' ? 35 : 50);
  const showScanning =
    busy === 'analyze' || (busy === 'auto' && (!prediction || predictionRemaining <= 0));

  const actionColor =
    prediction?.action === 'buy'
      ? 'var(--positive)'
      : prediction?.action === 'sell'
        ? 'var(--negative)'
        : 'var(--warning)';
  const actionLabel =
    prediction?.action === 'buy'
      ? t('aiActionBuy')
      : prediction?.action === 'sell'
        ? t('aiActionSell')
        : t('aiActionWait');

  const recStrategy: TradeStrategy =
    prediction?.strategy === 'margin' ? 'margin' : 'spot';
  const recDuration =
    typeof prediction?.recommendedDurationSec === 'number' &&
    Number.isFinite(prediction.recommendedDurationSec) &&
    prediction.recommendedDurationSec >= 0
      ? Math.round(prediction.recommendedDurationSec)
      : prediction?.horizonSec ?? 0;
  const recLeverageRaw = Number(prediction?.recommendedLeverage);
  const recLeverage =
    recStrategy === 'margin'
      ? Number.isFinite(recLeverageRaw) && recLeverageRaw >= 2
        ? Math.round(recLeverageRaw)
        : 2
      : null;

  const fmtPrice = (value: number | null | undefined, code: AnyCurrency) => {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    const decimals = code === 'MGA' ? 0 : pairDecimals(value || 1);
    return `${formatNumber(value, decimals, language)} ${code}`;
  };

  const helpOverlay = helpOpen && (
    <div className="absolute inset-0 z-20 flex items-end justify-center bg-black/55 p-3 backdrop-blur-sm sm:items-center">
      <div className="rise w-full max-w-[420px] rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] p-4 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[14px] font-black text-[color:var(--text-primary)]">{t('aiHelpTitle')}</p>
          <button
            type="button"
            onClick={() => setHelpOpen(false)}
            aria-label={t('wClose')}
            className="grid h-7 w-7 place-items-center rounded-full border border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <ol className="mt-3 space-y-2">
          {[t('aiHelpStep1'), t('aiHelpStep2'), t('aiHelpStep3'), t('aiHelpStep4'), t('aiHelpStep5')].map(
            (step, index) => (
              <li key={index} className="flex gap-2.5 text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[10px] font-black text-[color:var(--accent)]">
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ),
          )}
        </ol>
        <p className="mt-3 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-3 py-2 text-[10.5px] leading-relaxed text-[color:var(--text-muted)]">
          ⚠️ {t('aiHelpDisclaimer')}
        </p>
      </div>
    </div>
  );

  if (signedOut) {
    return (
      <div
        className="fixed inset-0 z-[96] flex items-end justify-center sm:items-center sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label={t('aiTitle')}
      >
        <button
          type="button"
          aria-label={t('wClose')}
          onClick={closePanel}
          className="absolute inset-0 bg-black/60 backdrop-blur-[2px]"
        />
        <div className="rise relative z-10 w-full max-w-[420px] overflow-hidden rounded-t-3xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] p-5 text-center shadow-2xl sm:rounded-[26px]">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-emerald-300/25 bg-emerald-400/10">
            <BrandLogo className="h-8 w-8" />
          </div>
          <p className="mt-3 text-[15px] font-black text-[color:var(--text-primary)]">{t('aiTitle')}</p>
          <p className="mt-1.5 text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
            {t('aiNotActive')}
          </p>
          <a href="/login?next=%2Fchart" className="btn btn-primary mt-4 inline-flex no-underline">
            {t('wLoginCta')}
          </a>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[96] flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('aiTitle')}
    >
      <button
        type="button"
        aria-label={t('wClose')}
        onClick={closePanel}
        className="absolute inset-0 bg-black/65 backdrop-blur-[3px]"
      />
      <div className="rise relative z-10 flex max-h-[90vh] w-full max-w-[420px] flex-col overflow-hidden rounded-t-3xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] shadow-2xl sm:rounded-[26px]">
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-[color:var(--border-strong)] sm:hidden" />

        {/* Header */}
        <div className="relative shrink-0 overflow-hidden border-b border-[color:var(--border-subtle)] px-4 pb-3 pt-3">
          <div className="relative flex items-center gap-2.5">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-emerald-300/25 bg-emerald-400/10">
              <BrandLogo className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px] font-black tracking-tight text-[color:var(--text-primary)]">
                Master <span style={{ color: 'var(--accent)' }}>AI</span>
              </p>
              <p className="num truncate font-mono text-[11px] font-bold text-[color:var(--text-muted)]">
                {base}/{quote}
                {liveMid ? ` · ${fmtPrice(liveMid, quote)}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t('aiHelp')}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[13px] font-black text-[color:var(--text-secondary)] transition hover:border-[color:var(--accent)] hover:text-[color:var(--accent)]"
            >
              ?
            </button>
            <button
              type="button"
              onClick={closePanel}
              aria-label={t('wClose')}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] transition hover:text-[color:var(--text-primary)]"
            >
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>

        <div className="relative min-h-0 flex-1 overflow-y-auto p-4">
          {error && (
            <p
              role="alert"
              className="mb-3 rounded-xl border px-3 py-2 text-[12px] font-semibold"
              style={{
                borderColor: 'color-mix(in srgb, var(--negative) 35%, transparent)',
                background: 'color-mix(in srgb, var(--negative) 10%, transparent)',
                color: 'var(--text-primary)',
              }}
            >
              {error}
            </p>
          )}
          {notice && (
            <p className="mb-3 rounded-xl border border-emerald-300/30 bg-emerald-400/10 px-3 py-2 text-[12px] font-semibold text-emerald-200">
              {notice}
            </p>
          )}

          {!status ? (
            <div className="flex items-center justify-center py-10">
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-[color:var(--border-strong)] border-t-[color:var(--accent)]" />
            </div>
          ) : !status.enabled ? (
            <p className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-3 py-5 text-center text-sm text-[color:var(--text-secondary)]">
              {t('aiNotActive')}
            </p>
          ) : !accessActive ? (
            <div className="space-y-3">
              <div
                className="relative overflow-hidden rounded-2xl border border-emerald-300/20 p-5 text-center"
                style={{
                  background:
                    'radial-gradient(120% 110% at 50% 0%, color-mix(in srgb, var(--accent) 22%, transparent), transparent 58%), var(--bg-canvas)',
                }}
              >
                <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-emerald-300/25 bg-emerald-400/10">
                  <BrandLogo className="h-8 w-8" />
                </div>
                <h2 className="mt-3 text-[18px] font-black leading-tight text-[color:var(--text-primary)]">
                  {t('aiPaywallTitle')}
                </h2>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-[color:var(--text-secondary)]">
                  {t('aiPaywallSubtitle')}
                </p>
              </div>

              <ul className="grid gap-1.5">
                {[t('aiFeat1'), t('aiFeat2'), t('aiFeat3'), t('aiFeat4')].map((feature) => (
                  <li
                    key={feature}
                    className="flex items-center gap-2 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-3 py-2 text-[11.5px] text-[color:var(--text-secondary)]"
                  >
                    <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-emerald-400/15 text-[9px] font-black text-emerald-300">
                      ✓
                    </span>
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              <p className="num text-center font-mono text-[20px] font-black text-[color:var(--text-primary)]">
                {formatNumber(displayPrice, displayDecimals, language)}{' '}
                <span className="text-[12px] font-bold text-[color:var(--text-muted)]">
                  {displayCurrency} · {status.durationDays} {language === 'en' ? 'days' : language === 'mg' ? 'andro' : 'jours'}
                </span>
              </p>
              {priceInCurrency !== null && priceInCurrency !== priceMga && (
                <p className="num text-center font-mono text-[10px] text-[color:var(--text-muted)]">
                  ≈ {formatNumber(priceMga, 0, language)} Ar
                </p>
              )}
              {mgaBalance !== null && (
                <p className="num text-center font-mono text-[11px] text-[color:var(--text-muted)]">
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
                disabled={busy !== null || insufficient}
                onClick={() => void handleSubscribe()}
                className="flex h-11 w-full items-center justify-center rounded-xl text-[13px] font-black uppercase tracking-wider text-[color:var(--accent-ink)] transition hover:brightness-110 active:scale-[0.99] disabled:opacity-45"
                style={{
                  background: 'linear-gradient(135deg,#34d399 0%,#10b981 55%,#059669 100%)',
                  boxShadow: '0 14px 34px -14px rgba(16,185,129,0.75)',
                }}
              >
                {busy === 'subscribe' ? '…' : `${t('aiBuyAccess')} · ${formatNumber(displayPrice, displayDecimals, language)} ${displayCurrency}`}
              </button>
              <a
                href="/wallet"
                className="block text-center text-[11.5px] font-semibold text-[color:var(--accent)] no-underline hover:underline"
              >
                {t('navWallet')} →
              </a>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Strategy: let AI choose or force Spot / Margin */}
              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                  {t('strategyLabel')}
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['auto', 'spot', 'margin'] as const).map((option) => {
                    const active = strategy === option;
                    const disabled = option === 'margin' && !marginAvailable;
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
                        onClick={() => setStrategy(option)}
                        className={`h-8 rounded-xl border font-mono text-[10.5px] font-bold transition disabled:opacity-40 ${
                          active
                            ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                            : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:border-[color:var(--accent)]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {!marginAvailable && (
                  <p className="mt-1 px-0.5 text-[9.5px] font-semibold text-[color:var(--negative)]">
                    {t('botMarginDisabled')}
                  </p>
                )}
              </div>

              {/* Horizon (admin-configured durations) */}
              <div className="grid grid-cols-5 gap-1.5">
                {horizons.map((sec) => {
                  const active = horizonSec === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setHorizonSec(sec)}
                      className={`num h-9 rounded-xl border font-mono text-[11px] font-bold transition ${
                        active
                          ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                          : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] hover:border-[color:var(--accent)]'
                      }`}
                    >
                      {durationShortLabel(sec, language)}
                    </button>
                  );
                })}
              </div>

              {/* Analyze CTA */}
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void analyze('manual')}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[13px] font-black uppercase tracking-wider text-[color:var(--accent-ink)] transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
                style={{
                  background: 'linear-gradient(135deg,#34d399 0%,#10b981 55%,#059669 100%)',
                  boxShadow: '0 14px 34px -14px rgba(16,185,129,0.75)',
                }}
              >
                {busy === 'analyze' || busy === 'auto' ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/25 border-t-black" />
                    {t('aiAnalyzing')}
                  </>
                ) : (
                  <>
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M12 3l1.9 4.8L19 9.5l-5.1 1.7L12 16l-1.9-4.8L5 9.5l5.1-1.7L12 3Z" />
                    </svg>
                    {prediction ? t('aiNewAnalysis') : t('aiAnalyze')}
                  </>
                )}
              </button>

              {(busy === 'analyze' ||
                busy === 'auto' ||
                (busy === null && autoRefresh && prediction)) && (
                <button
                  type="button"
                  onClick={stopAnalysis}
                  className="flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 text-[12px] font-bold text-rose-300 transition hover:bg-rose-500/20"
                >
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                  {busy === 'analyze' || busy === 'auto' ? t('aiCancel') : t('aiStopAuto')}
                </button>
              )}

              {showScanning ? (
                <div className="relative overflow-hidden rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-5 text-center">
                  <div className="ai-scan pointer-events-none absolute inset-0" aria-hidden />
                  <div className="ai-breathe relative mx-auto grid h-11 w-11 place-items-center rounded-full border border-emerald-300/30 bg-emerald-400/10">
                    <BrandLogo className="h-7 w-7" />
                  </div>
                  <p className="relative mt-2.5 text-[12.5px] font-bold text-[color:var(--text-primary)]">
                    {t('aiScanning')}
                  </p>
                </div>
              ) : prediction ? (
                <div
                  className="overflow-hidden rounded-2xl border shadow-xl"
                  style={{
                    borderColor: `color-mix(in srgb, ${directionColor} 35%, var(--border-subtle))`,
                    background: `radial-gradient(120% 100% at 100% 0%, color-mix(in srgb, ${directionColor} 14%, transparent), transparent 55%), var(--bg-canvas)`,
                  }}
                >
                  <div className="p-4">
                    <div className="flex items-center gap-3">
                      <div
                        className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-[24px] font-black leading-none"
                        style={{
                          background: `color-mix(in srgb, ${directionColor} 16%, transparent)`,
                          color: directionColor,
                          border: `1px solid color-mix(in srgb, ${directionColor} 35%, transparent)`,
                        }}
                        aria-hidden
                      >
                        {prediction.direction === 'up'
                          ? '↗'
                          : prediction.direction === 'down'
                            ? '↘'
                            : '→'}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p
                          className="text-[22px] font-black leading-none tracking-tight"
                          style={{ color: directionColor }}
                        >
                          {directionLabel}
                        </p>
                        <p className="num mt-1 font-mono text-[11.5px] font-bold tabular-nums" style={{ color: directionColor }}>
                          {prediction.predictedChangePct >= 0 ? '+' : ''}
                          {prediction.predictedChangePct.toFixed(2)} %
                        </p>
                      </div>
                      <ConfidenceRing
                        value={prediction.confidence}
                        color={directionColor}
                        label={t('aiConfidence')}
                      />
                    </div>

                    {/* Probability split */}
                    <div className="mt-3">
                      <div className="flex items-center justify-between text-[10px] font-bold">
                        <span style={{ color: 'var(--positive)' }}>▲ {probabilityUp}%</span>
                        <span
                          className="text-[color:var(--text-muted)]"
                          title={autoRefresh ? t('aiAutoRefresh') : undefined}
                        >
                          {busy === 'auto' ? (
                            <>⟳ …</>
                          ) : predictionRemaining > 0 ? (
                            `${autoRefresh ? '⟳' : '⏱'} ${Math.ceil(predictionRemaining)} s`
                          ) : autoRefresh ? (
                            '⟳ …'
                          ) : (
                            t('aiExpired')
                          )}
                        </span>
                        <span style={{ color: 'var(--negative)' }}>{100 - probabilityUp}% ▼</span>
                      </div>
                      <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-[color:var(--bg-elevated)]">
                        <div
                          className="h-full transition-all duration-700"
                          style={{ width: `${probabilityUp}%`, background: 'var(--positive)' }}
                        />
                        <div
                          className="h-full flex-1 transition-all duration-700"
                          style={{ background: 'var(--negative)' }}
                        />
                      </div>
                    </div>

                    <ForecastChart series={series} prediction={prediction} />

                    {prediction.action !== 'wait' && (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 py-1 font-mono text-[9.5px] font-bold uppercase tracking-wider text-[color:var(--text-secondary)]">
                          {t('strategyLabel')} ·{' '}
                          <span className="text-[color:var(--accent)]">
                            {recStrategy === 'margin' ? t('strategyMargin') : t('strategySpot')}
                          </span>
                        </span>
                        <span className="rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 py-1 font-mono text-[9.5px] font-bold uppercase tracking-wider text-[color:var(--text-secondary)]">
                          {t('aiSuggestedDuration')} ·{' '}
                          <span className="text-[color:var(--accent)]">
                            {recDuration === 0
                              ? t('durationNone')
                              : durationShortLabel(recDuration, language)}
                          </span>
                        </span>
                        {recLeverage !== null && (
                          <span className="rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 py-1 font-mono text-[9.5px] font-bold uppercase tracking-wider text-[color:var(--text-secondary)]">
                            {t('aiSuggestedLeverage')} ·{' '}
                            <span className="text-[color:var(--accent)]">{recLeverage}x</span>
                          </span>
                        )}
                      </div>
                    )}

                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2.5 py-2">
                        <p className="text-[8.5px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('aiTarget')}
                        </p>
                        <p className="num mt-0.5 truncate font-mono text-[11.5px] font-bold" style={{ color: directionColor }}>
                          {fmtPrice(prediction.targetPrice, quote)}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2.5 py-2">
                        <p className="text-[8.5px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('aiInvalidation')}
                        </p>
                        <p className="num mt-0.5 truncate font-mono text-[11.5px] font-bold text-[color:var(--warning)]">
                          {fmtPrice(prediction.invalidationPrice, quote)}
                        </p>
                      </div>
                    </div>

                    {prediction.action !== 'wait' ? (
                      <button
                        type="button"
                        onClick={applySignal}
                        className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[12.5px] font-black uppercase tracking-wider text-white transition hover:brightness-110 active:scale-[0.99]"
                        style={{
                          background:
                            prediction.action === 'buy'
                              ? 'linear-gradient(135deg,#10b981,#047857)'
                              : 'linear-gradient(135deg,#f43f5e,#be123c)',
                        }}
                      >
                        {prediction.action === 'buy' ? '↗' : '↘'} {t('aiApplyToPanel')} · {actionLabel}
                      </button>
                    ) : (
                      <p
                        className="mt-3 rounded-xl border px-3 py-2 text-center text-[11.5px] font-semibold"
                        style={{
                          borderColor: `color-mix(in srgb, ${actionColor} 35%, transparent)`,
                          background: `color-mix(in srgb, ${actionColor} 10%, transparent)`,
                          color: actionColor,
                        }}
                      >
                        {t('aiWaitHint')}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border border-dashed border-[color:var(--border-strong)] bg-[color:var(--bg-canvas)] px-4 py-4 text-center">
                  <p className="text-[11.5px] leading-relaxed text-[color:var(--text-muted)]">
                    {t('aiReadyHint')}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
        {helpOverlay}
      </div>
    </div>
  );
}
