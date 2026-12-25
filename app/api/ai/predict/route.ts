import { env } from 'cloudflare:workers';
import { requireWalletUser, hasSameOrigin } from '@/app/lib/wallet-auth';
import { getSiteSettings, isPairDisabled } from '@/app/lib/site-settings';
import { getFxSnapshot } from '@/app/lib/fx-server';
import { buildHistoryResponse } from '@/app/lib/history-server';
import { isAnyCurrency, pairDecimals, pairRate, type AnyCurrency } from '@/app/lib/pairs';
import {
  AI_SYSTEM_PROMPT,
  buildTradeSignal,
  computeIndicators,
  runAiPrediction,
  type AiIndicators,
} from '@/app/lib/ai';
import { normalizeTradeStrategy, type TradeStrategy } from '@/app/lib/site-shared';

const ALLOWED_HORIZONS = [
  15, 60, 300, 900, 3_600, 14_400, 43_200, 86_400, 259_200, 604_800, 2_592_000,
] as const;
const MIN_INTERVAL_SEC = 15;

/** Pick the admin-allowed horizon closest to the requested value. */
function resolveHorizonSec(raw: unknown, allowed: readonly number[]): number {
  const numeric = Number(raw ?? 60);
  const target = Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : 60;
  if (allowed.includes(target)) return target;
  let best = allowed[0] ?? 60;
  let bestDiff = Infinity;
  for (const duration of allowed) {
    const diff = Math.abs(duration - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = duration;
    }
  }
  return best;
}

/** Pick the closest AI/admin-approved duration (0 = open-ended, Spot only). */
function resolveRecommendedDuration(
  raw: number | null | undefined,
  allowed: readonly number[],
  horizonSec: number,
  allowZero: boolean,
): number {
  if (raw === 0 && allowZero) return 0;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0) {
    const rounded = Math.round(numeric);
    if (allowed.includes(rounded)) return rounded;
    let best = allowed[0] ?? 0;
    let bestDiff = Infinity;
    for (const duration of allowed) {
      const diff = Math.abs(duration - rounded);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = duration;
      }
    }
    return best;
  }
  if (allowed.includes(horizonSec)) return horizonSec;
  let best = allowed[0] ?? 0;
  let bestDiff = Infinity;
  for (const duration of allowed) {
    const diff = Math.abs(duration - horizonSec);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = duration;
    }
  }
  return best;
}

/** Clamp the AI-suggested Margin leverage to [2, maxLeverage]; null for Spot. */
function resolveRecommendedLeverage(
  raw: number | null | undefined,
  strategy: TradeStrategy,
  maxLeverage: number,
): number | null {
  if (strategy !== 'margin') return null;
  const max = Math.floor(maxLeverage);
  if (!Number.isFinite(max) || max < 2) return null;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 2) return 2;
  return Math.min(max, Math.max(2, Math.round(numeric)));
}

async function loadSeries(
  base: AnyCurrency,
  quote: AnyCurrency,
): Promise<{ closes: number[]; label: string }> {
  for (const range of ['live', 'today', '1m', '7d'] as const) {
    try {
      // Call the history builder directly instead of fetching our own public
      // URL: on Cloudflare Workers a self-fetch can be blocked or time out,
      // which used to leave the AI with no series at all.
      const data = await buildHistoryResponse(base, quote, range);
      const closes = (data.points ?? [])
        .map((point) => (typeof point.c === 'number' && point.c > 0 ? point.c : point.rate ?? 0))
        .filter((value) => Number.isFinite(value) && value > 0);
      if (closes.length >= 12) {
        return {
          closes: closes.slice(-240),
          label: range === 'live' || range === 'today' ? 'intraday (minutes)' : 'clôtures journalières',
        };
      }
    } catch {
      // Try the next range, then fall back to the USD leg / snapshot only.
    }
  }
  return { closes: [], label: 'indisponible' };
}

function fmt(value: number | null, digits = 4): string {
  if (value === null || !Number.isFinite(value)) return 'indisponible';
  return value.toLocaleString('fr-FR', { maximumFractionDigits: digits });
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const site = await getSiteSettings();
  if (!site.aiEnabled) {
    return Response.json(
      { error: 'La fonction IA est temporairement désactivée.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const access = await env.DB.prepare(
    'SELECT status, expires_at FROM wallet_ai_access WHERE user_id = ? LIMIT 1',
  )
    .bind(user.id)
    .first<{ status: string; expires_at: number }>();
  if (!access || access.status !== 'active' || access.expires_at <= now) {
    return Response.json(
      {
        error: `Fonction IA réservée aux membres NRBTrade Master AI (${site.aiPriceMga.toLocaleString('fr-FR')} Ar pour ${site.aiDurationDays} jours).`,
        code: 'AI_PAYWALL',
        priceMga: site.aiPriceMga,
        durationDays: site.aiDurationDays,
      },
      { status: 402, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const lastPrediction = await env.DB.prepare(
    'SELECT created_at FROM wallet_ai_predictions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
  )
    .bind(user.id)
    .first<{ created_at: number }>();
  if (lastPrediction && now - lastPrediction.created_at < MIN_INTERVAL_SEC) {
    const retryAfterSec = MIN_INTERVAL_SEC - (now - lastPrediction.created_at);
    return Response.json(
      { error: `Analyse trop rapprochée : réessayez dans ${retryAfterSec} s.`, retryAfterSec },
      { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(retryAfterSec) } },
    );
  }

  let body: {
    base?: unknown;
    quote?: unknown;
    horizonSec?: unknown;
    strategy?: unknown;
    language?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const baseRaw = typeof body.base === 'string' ? body.base.trim().toUpperCase() : '';
  const quoteRaw = typeof body.quote === 'string' ? body.quote.trim().toUpperCase() : '';
  if (!isAnyCurrency(baseRaw) || !isAnyCurrency(quoteRaw) || baseRaw === quoteRaw) {
    return Response.json({ error: 'Paire invalide.' }, { status: 400 });
  }
  const base = baseRaw as AnyCurrency;
  const quote = quoteRaw as AnyCurrency;
  if (isPairDisabled(site, base, quote)) {
    return Response.json(
      { error: 'Cette paire est désactivée par l’administrateur.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  // Respect the durations configured by the admin; fall back to the standard
  // horizon list only if both admin lists are empty.
  const adminHorizons = Array.from(
    new Set(
      [...site.positionDurations, ...site.marginDurations].filter(
        (sec) => Number.isSafeInteger(sec) && sec > 0,
      ),
    ),
  ).sort((a, b) => a - b);
  const horizonSec = resolveHorizonSec(
    body.horizonSec,
    adminHorizons.length > 0 ? adminHorizons : ALLOWED_HORIZONS,
  );
  let requestedStrategy: TradeStrategy | null = null;
  if (body.strategy !== undefined && body.strategy !== null && body.strategy !== '') {
    requestedStrategy = normalizeTradeStrategy(body.strategy);
    if (!requestedStrategy) {
      return Response.json(
        { error: 'Stratégie invalide (utilisez spot ou margin).' },
        { status: 400 },
      );
    }
  }

  const snapshot = await getFxSnapshot();
  if (!snapshot) {
    return Response.json(
      { error: 'Cours indisponible, réessayez dans un instant.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const pair = pairRate(snapshot.quotes, base, quote);
  if (!pair || !(pair.mid > 0)) {
    return Response.json(
      { error: 'Cours de la paire indisponible.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const baseChange = base === 'MGA' ? 0 : snapshot.quotes[base]?.change24hPct ?? null;
  const quoteChange = quote === 'MGA' ? 0 : snapshot.quotes[quote]?.change24hPct ?? null;
  const pairChange =
    typeof baseChange === 'number' && typeof quoteChange === 'number'
      ? ((1 + baseChange / 100) / (1 + quoteChange / 100) - 1) * 100
      : null;

  let { closes: series, label: seriesLabel } = await loadSeries(base, quote);
  // MGA legs have no intraday feed: rebuild the series from the USD leg
  // (e.g. BTC/MGA from BTC/USD) scaled by the current cross rate.
  if (series.length < 12) {
    const leg =
      quote === 'MGA' && base !== 'USD'
        ? { base, quote: 'USD' as AnyCurrency }
        : base === 'MGA' && quote !== 'USD'
          ? { base: 'USD' as AnyCurrency, quote }
          : null;
    if (leg) {
      const legSeries = await loadSeries(leg.base, leg.quote);
      const legPair = pairRate(snapshot.quotes, leg.base, leg.quote);
      if (legSeries.closes.length >= 12 && legPair && legPair.mid > 0 && pair.mid > 0) {
        const factor = pair.mid / legPair.mid;
        series = legSeries.closes.map((value) => value * factor);
        seriesLabel = `${legSeries.label} convertie via USD`;
      }
    }
  }
  // Always end the series at the live snapshot price.
  if (series.length > 0) {
    const lastValue = series[series.length - 1];
    if (Math.abs(pair.mid - lastValue) / lastValue > 0.0001) series = [...series, pair.mid];
  }
  const indicators: AiIndicators = computeIndicators(series, {
    mid: pair.mid,
    bid: pair.bid,
    ask: pair.ask,
    change24hPct: pairChange,
  });

  const answerLanguage =
    body.language === 'en'
      ? 'anglais'
      : body.language === 'mg'
        ? 'malagasy (phrases courtes et simples)'
        : 'français';
  const trendLabel =
    indicators.trend === 'up'
      ? 'haussière'
      : indicators.trend === 'down'
        ? 'baissière'
        : 'sans tendance nette';
  const baseSnapshot = base === 'MGA' ? null : snapshot.quotes[base];
  const quoteSnapshot = quote === 'MGA' ? null : snapshot.quotes[quote];
  const fullSeries = series.slice(-120);
  const prompt = [
    `Paire : ${base}/${quote}`,
    `Horizon de prédiction : ${horizonSec} secondes.`,
    `Stratégie demandée : ${
      requestedStrategy === 'margin'
        ? `Margin OBLIGATOIRE (levier 2x à ${site.maxLeverage}x, achat Long si direction=up ou vente à découvert Short si direction=down, durée fixe obligatoire sans conservation libre)`
        : requestedStrategy === 'spot'
          ? 'Spot OBLIGATOIRE (achat comptant strictement 1x sans levier ; conservation libre sans expiration ou temporaire)'
          : 'au choix (Spot ou Margin selon les données et le risque — choisis Margin pour un signal directionnel fort, Long si up ou Short si down, et Spot pour un signal modéré)'
    }.`,
    `Levier maximal autorisé en Margin : ${site.maxLeverage}x (${site.maxLeverage >= 2 ? 'Margin disponible' : 'Margin indisponible, donc Spot uniquement'}).`,
    `Durées Spot autorisées (secondes, 0 = conserver sans expiration) : ${site.positionDurations.join(', ')}.`,
    `Durées Margin autorisées (secondes, durée fixe obligatoire, 0 interdit) : ${site.marginDurations.filter((sec) => sec > 0).join(', ')}.`,
    'Données complètes du marché à utiliser pour la prédiction :',
    `- Prix actuel : ${fmt(pair.mid, pairDecimals(pair.mid))} ${quote} (bid ${fmt(pair.bid, pairDecimals(pair.bid))}, ask ${fmt(pair.ask, pairDecimals(pair.ask))}, spread ${fmt(indicators.spreadPct, 3)} %).`,
    `- Variation 24h de la paire : ${pairChange === null ? 'indisponible' : `${pairChange.toFixed(2)} %`}.`,
    `- Base ${base} : taux MGA ${fmt(baseSnapshot?.rateMga ?? null, 2)}, variation 24h ${baseSnapshot?.change24hPct === null || baseSnapshot?.change24hPct === undefined ? 'indisponible' : `${baseSnapshot.change24hPct.toFixed(2)} %`}.`,
    `- Devise de cotation ${quote} : taux MGA ${fmt(quoteSnapshot?.rateMga ?? null, 2)}, variation 24h ${quoteSnapshot?.change24hPct === null || quoteSnapshot?.change24hPct === undefined ? 'indisponible' : `${quoteSnapshot.change24hPct.toFixed(2)} %`}.`,
    `- Série de prix : ${indicators.seriesPoints} points (${seriesLabel}) ; ${fullSeries.length} derniers points fournis ci-dessous.`,
    `- Indicateurs techniques : RSI(14)=${fmt(indicators.rsi14, 1)}, EMA9=${fmt(indicators.ema9)}, EMA20=${fmt(indicators.ema20)}, EMA21=${fmt(indicators.ema21)}, SMA50=${fmt(indicators.sma50)}, MACD=${fmt(indicators.macd)}, signal MACD=${fmt(indicators.macdSignal)}, momentum10=${fmt(indicators.momentum10Pct, 2)} %, volatilité=${fmt(indicators.volatilityPct, 3)} % (${indicators.volatilityLevel}), tendance=${trendLabel}, score technique=${indicators.quantScore >= 0 ? '+' : ''}${indicators.quantScore}, probabilité haussière technique=${indicators.probabilityUp} %.`,
    `- Niveaux récents : support=${fmt(indicators.support)}, résistance=${fmt(indicators.resistance)}, plus haut 50=${fmt(indicators.high50)}, plus bas 50=${fmt(indicators.low50)}, plus haut/bas de la série fournie=${fmt(Math.max(...fullSeries), pairDecimals(pair.mid))} / ${fmt(Math.min(...fullSeries), pairDecimals(pair.mid))}.`,
    `- Série complète des cours (ancien -> récent) : ${fullSeries.map((value) => fmt(value, pairDecimals(value))).join(', ') || 'indisponibles'}.`,
    'Même avec une série courte ou quotidienne, donne la meilleure prédiction possible (confiance réduite si nécessaire) au lieu de répondre que les données sont insuffisantes.',
    `Langue de la réponse (summary, reasons, risk) : ${answerLanguage}. Garde les valeurs direction (up/down/neutral), strategy (spot/margin) et risk simples.`,
    'Choisis strategy (spot ou margin) — ne choisis pas Spot par défaut — puis recommendedDurationSec parmi les durées autorisées de cette stratégie. En Spot, 0 permet de garder la position sans expiration ; en Margin, 0 est interdit et une durée fixe positive est obligatoire.',
    'En Margin, direction=up correspond à une position Long (achat) et direction=down à une position Short (vente à découvert). Si strategy = "margin", choisis aussi recommendedLeverage (entier entre 2 et le levier maximal autorisé) selon la volatilité et le risque de liquidation ; si strategy = "spot", mets recommendedLeverage à 1.',
    'Explique clairement pourquoi le cours pourrait monter ou descendre sur cet horizon, en JSON uniquement.',
  ].join('\n');

  const aiResult = await runAiPrediction({
    preferred: site.aiProvider,
    system: AI_SYSTEM_PROMPT,
    prompt,
  });
  const prediction = buildTradeSignal({
    ai: aiResult,
    indicators,
    base,
    quote,
    horizonSec,
    price: pair.mid,
    strategy: requestedStrategy,
    maxLeverage: site.maxLeverage,
  });
  let finalStrategy: TradeStrategy = requestedStrategy ?? prediction.strategy;
  if (
    finalStrategy === 'margin' &&
    (site.maxLeverage < 2 || site.marginDurations.filter((sec) => sec > 0).length === 0)
  ) {
    finalStrategy = 'spot';
  }
  const allowedDurations =
    finalStrategy === 'margin' ? site.marginDurations : site.positionDurations;
  const recommendedDurationSec = resolveRecommendedDuration(
    prediction.recommendedDurationSec,
    allowedDurations,
    horizonSec,
    finalStrategy !== 'margin',
  );
  const recommendedLeverage = resolveRecommendedLeverage(
    prediction.recommendedLeverage,
    finalStrategy,
    site.maxLeverage,
  );
  const createdAt = Math.floor(Date.now() / 1000);
  const expiresAt = createdAt + horizonSec;
  const id = crypto.randomUUID();

  await env.DB.prepare(
    `INSERT INTO wallet_ai_predictions
     (id, user_id, base_currency, quote_currency, horizon_sec, direction, confidence,
      predicted_change_pct, strategy, recommended_duration_sec, recommended_leverage,
      summary, reasons, risk, source, provider, model, price, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      user.id,
      base,
      quote,
      horizonSec,
      prediction.direction,
      prediction.confidence,
      prediction.predictedChangePct,
      finalStrategy,
      recommendedDurationSec,
      recommendedLeverage,
      prediction.summary,
      JSON.stringify(prediction.reasons),
      prediction.risk,
      prediction.source,
      prediction.provider,
      prediction.model,
      pair.mid,
      createdAt,
      expiresAt,
    )
    .run();

  return Response.json(
    {
      prediction: {
        id,
        base,
        quote,
        horizonSec,
        direction: prediction.direction,
        confidence: prediction.confidence,
        predictedChangePct: prediction.predictedChangePct,
        strategy: finalStrategy,
        recommendedDurationSec,
        recommendedLeverage,
        summary: prediction.summary,
        reasons: prediction.reasons,
        risk: prediction.risk,
        source: prediction.source,
        provider: prediction.provider,
        model: prediction.model,
        price: pair.mid,
        probabilityUp: prediction.probabilityUp,
        targetPrice: prediction.targetPrice,
        invalidationPrice: prediction.invalidationPrice,
        confluence: prediction.confluence,
        action: prediction.action,
        quantDirection: prediction.quantDirection,
        aiDirection: prediction.aiDirection,
        createdAt,
        expiresAt,
      },
      indicators,
      series: series.slice(-60),
      seriesLabel,
      accessExpiresAt: access.expires_at,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
