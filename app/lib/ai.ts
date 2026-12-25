import { env } from 'cloudflare:workers';
import type { AiProvider, TradeStrategy } from './site-shared';

/**
 * NRBTrade Master AI — prediction engine.
 *
 * Inspired by the reference assistant providers: OpenRouter, Gemini (native),
 * Groq and Meta AI are all tried in order (admin-preferred first, then the
 * others), using server-only API keys (OPENROUTER_API_KEY, GEMINI_API_KEY,
 * GROQ_API_KEY, META_AI_API_KEY, never exposed to the browser). When no
 * provider answers, a deterministic technical-indicator signal is returned
 * instead so the feature never hard-fails. The LLM is asked for strict JSON;
 * every field is clamped and validated before storage/use.
 */

export type AiDirection = 'up' | 'down' | 'neutral';
export type AiTrend = 'up' | 'down' | 'sideways';
export type AiVolatility = 'low' | 'medium' | 'high';
export type AiConfluence = 'aligned' | 'mixed' | 'technical';

export type AiIndicators = {
  seriesPoints: number;
  currentPrice: number | null;
  bid: number | null;
  ask: number | null;
  spreadPct: number | null;
  change24hPct: number | null;
  rsi14: number | null;
  ema9: number | null;
  ema20: number | null;
  ema21: number | null;
  sma50: number | null;
  macd: number | null;
  macdSignal: number | null;
  momentum10Pct: number | null;
  volatilityPct: number | null;
  volatilityLevel: AiVolatility;
  trend: AiTrend;
  support: number | null;
  resistance: number | null;
  quantScore: number;
  probabilityUp: number;
  high50: number | null;
  low50: number | null;
};

export type AiPredictionResult = {
  direction: AiDirection;
  confidence: number;
  predictedChangePct: number;
  /** Strategy recommended by the model: spot (cash 1x) or margin (leveraged 2x+). */
  strategy: TradeStrategy | null;
  /** Suggested position validity in seconds (0 = hold with no expiry). */
  recommendedDurationSec: number | null;
  /** Suggested leverage for Margin (2..maxLeverage); null for Spot. */
  recommendedLeverage: number | null;
  summary: string;
  reasons: string[];
  risk: string;
  source: 'ai' | 'indicators';
  provider: AiProvider | null;
  model: string | null;
};

export type AiTradeSignal = Omit<AiPredictionResult, 'strategy'> & {
  strategy: TradeStrategy;
  probabilityUp: number;
  targetPrice: number;
  invalidationPrice: number;
  confluence: AiConfluence;
  action: 'buy' | 'sell' | 'wait';
  quantDirection: AiDirection;
  aiDirection: AiDirection | null;
};

const PROVIDER_ORDER: AiProvider[] = ['openrouter', 'gemini', 'groq', 'meta'];
const TIMEOUT_MS = 30_000;

function secret(name: string): string {
  const value = (env as unknown as Record<string, unknown>)[name];
  return typeof value === 'string' ? value.trim() : '';
}

function envList(name: string): string[] {
  return secret(name)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

type OpenAiCompatConfig = {
  name: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
  maxTokens?: number;
  extraBody?: Record<string, unknown>;
  extraHeaders?: Record<string, string>;
};

function openAiCompatConfig(provider: AiProvider): OpenAiCompatConfig | null {
  if (provider === 'openrouter') {
    const apiKey = secret('OPENROUTER_API_KEY');
    if (!apiKey) return null;
    return {
      name: 'OpenRouter',
      baseUrl: secret('OPENROUTER_BASE_URL') || 'https://openrouter.ai/api/v1',
      apiKey,
      models: [
        ...new Set([
          ...envList('OPENROUTER_MODEL'),
          'nvidia/nemotron-3.5-super-vl:free',
        ]),
      ],
      // The free Nemotron model is a reasoning model: cap internal reasoning
      // so it answers quickly with the JSON payload instead of spending the
      // whole completion budget thinking.
      maxTokens: 1200,
      extraBody: { reasoning: { max_tokens: 200 } },
      extraHeaders: {
        'HTTP-Referer': 'https://trade.nrbtalents.com',
        'X-Title': 'NRBTrade Master AI',
      },
    };
  }
  if (provider === 'groq') {
    const apiKey = secret('GROQ_API_KEY');
    if (!apiKey) return null;
    return {
      name: 'Groq',
      baseUrl: secret('GROQ_BASE_URL') || 'https://api.groq.com/openai/v1',
      apiKey,
      models: [...new Set([...envList('GROQ_MODEL'), 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'])],
      extraBody: { reasoning_effort: 'low' },
    };
  }
  if (provider === 'meta') {
    const apiKey = secret('META_AI_API_KEY');
    if (!apiKey) return null;
    return {
      name: 'Meta AI',
      baseUrl: secret('META_AI_BASE_URL') || 'https://api.meta.ai/v1',
      apiKey,
      models: [...new Set([...envList('META_AI_MODEL'), 'muse-spark-1.3'])],
    };
  }
  return null;
}

function geminiModels(): string[] {
  const apiKey = secret('GEMINI_API_KEY');
  if (!apiKey) return [];
  return [
    ...new Set([
      ...envList('GEMINI_MODEL'),
      'gemini-flash-lite-latest',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
    ]),
  ];
}

export function isAiConfigured(): boolean {
  return (
    !!secret('OPENROUTER_API_KEY') ||
    !!secret('GROQ_API_KEY') ||
    !!secret('GEMINI_API_KEY') ||
    !!secret('META_AI_API_KEY')
  );
}

export function aiProviderOrder(preferred: AiProvider): AiProvider[] {
  const rest = PROVIDER_ORDER.filter((provider) => provider !== preferred);
  return [preferred, ...rest].filter((provider) =>
    provider === 'gemini' ? geminiModels().length > 0 : !!openAiCompatConfig(provider),
  );
}

function withTimeoutSignal(): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

async function runOpenAiCompat(
  config: OpenAiCompatConfig,
  system: string,
  prompt: string,
): Promise<{ text: string; model: string }> {
  let lastError: unknown = null;
  for (const model of config.models) {
    const { signal, done } = withTimeoutSignal();
    try {
      const response = await fetch(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          ...(config.extraHeaders ?? {}),
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
          max_tokens: config.maxTokens ?? 700,
          ...(config.extraBody ?? {}),
        }),
        signal,
      });
      if (!response.ok) {
        throw new Error(`${config.name} HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      };
      const content = data.choices?.[0]?.message?.content;
      if (typeof content === 'string' && content.trim()) {
        return { text: content, model };
      }
      throw new Error(`${config.name}: réponse vide`);
    } catch (error) {
      lastError = error;
      console.error(`[ai:${config.name}] model ${model} failed`, error);
    } finally {
      done();
    }
  }
  throw lastError ?? new Error(`${config.name} indisponible`);
}

async function runGemini(
  system: string,
  prompt: string,
): Promise<{ text: string; model: string }> {
  const apiKey = secret('GEMINI_API_KEY');
  if (!apiKey) throw new Error('GEMINI_API_KEY manquante');
  let lastError: unknown = null;
  for (const model of geminiModels()) {
    const { signal, done } = withTimeoutSignal();
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 700,
              responseMimeType: 'application/json',
            },
          }),
          signal,
        },
      );
      if (!response.ok) {
        throw new Error(`Gemini HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: unknown }> };
        }>;
      };
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('')
        .trim();
      if (text) return { text, model };
      throw new Error('Gemini: réponse vide');
    } catch (error) {
      lastError = error;
      console.error(`[ai:gemini] model ${model} failed`, error);
    } finally {
      done();
    }
  }
  throw lastError ?? new Error('Gemini indisponible');
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
}

function normalizeStrategy(value: unknown): TradeStrategy | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'spot' || normalized === 'cash') return 'spot';
  if (normalized === 'margin' || normalized === 'medium' || normalized === 'medium-frequency') {
    return 'margin';
  }
  return null;
}

function normalizeDirection(value: unknown): AiDirection | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (['up', 'buy', 'hausse', 'bullish', 'long', 'rise'].includes(normalized)) return 'up';
  if (['down', 'sell', 'baisse', 'bearish', 'short', 'fall'].includes(normalized)) return 'down';
  if (['neutral', 'neutre', 'flat', 'sideways'].includes(normalized)) return 'neutral';
  return null;
}

/** Clamp a leverage value to [2, maxLeverage]; null when margin is unavailable. */
function clampLeverage(
  raw: number | null | undefined,
  maxLeverage: number,
  fallback = 2,
): number | null {
  const max = Math.floor(maxLeverage);
  if (!Number.isFinite(max) || max < 2) return null;
  const numeric = Number(raw);
  const wanted =
    Number.isFinite(numeric) && numeric >= 2 ? Math.round(numeric) : Math.round(fallback);
  return Math.min(max, Math.max(2, wanted));
}

/** Conservative leverage used when the LLM did not provide one (or as fallback). */
function fallbackLeverage(
  confidence: number,
  volatilityLevel: AiVolatility,
  maxLeverage: number,
): number | null {
  const max = Math.floor(maxLeverage);
  if (!Number.isFinite(max) || max < 2) return null;
  let target = 2;
  if (confidence >= 70) target = 3;
  if (confidence >= 80 && volatilityLevel === 'low') target = 4;
  if (volatilityLevel === 'high') target = 2;
  if (volatilityLevel === 'medium') target = Math.min(target, 3);
  return Math.min(max, Math.max(2, target));
}

/**
 * Pick the final strategy. A user-requested strategy always wins, then the
 * LLM verdict, and when neither is available (indicator fallback / missing AI
 * field) Margin is selected for strong directional signals so the engine is
 * not Spot-only. Margin falls back to Spot when the admin disabled leverage.
 */
function resolveStrategy(input: {
  requested: TradeStrategy | null;
  aiStrategy: TradeStrategy | null;
  direction: AiDirection;
  confidence: number;
  quantScore: number;
  volatilityLevel: AiVolatility;
  maxLeverage: number;
}): TradeStrategy {
  const max = Math.floor(input.maxLeverage);
  const marginAllowed = Number.isFinite(max) && max >= 2;
  if (!marginAllowed) return 'spot';
  if (input.requested) return input.requested;
  if (input.aiStrategy) return input.aiStrategy;
  // Spot cannot short: infer Margin (Short) for actionable bearish signals so
  // down/sell predictions are tradable, even when volatility is high (the
  // leverage fallback stays conservative in that case).
  if (input.direction === 'down') {
    return input.confidence >= 55 ? 'margin' : 'spot';
  }
  const strong = Math.abs(input.quantScore) >= 2 && input.confidence >= 58;
  return input.direction === 'up' && strong && input.volatilityLevel !== 'high'
    ? 'margin'
    : 'spot';
}

function predictionFromModelOutput(
  text: string,
  provider: AiProvider,
  model: string,
): AiPredictionResult | null {
  const parsed = parseJsonObject(text);
  if (!parsed) return null;
  const direction = normalizeDirection(parsed.direction);
  if (!direction) return null;
  const reasons = Array.isArray(parsed.reasons)
    ? parsed.reasons
        .filter((reason): reason is string => typeof reason === 'string' && !!reason.trim())
        .slice(0, 5)
        .map((reason) => reason.trim().slice(0, 180))
    : [];
  const recommendedRaw = Number(parsed.recommendedDurationSec);
  const recommendedDurationSec =
    Number.isFinite(recommendedRaw) && recommendedRaw >= 0
      ? Math.round(recommendedRaw)
      : null;
  const recommendedLeverageRaw = Number(parsed.recommendedLeverage);
  const recommendedLeverage =
    Number.isFinite(recommendedLeverageRaw) && recommendedLeverageRaw >= 2
      ? Math.round(recommendedLeverageRaw)
      : null;
  return {
    direction,
    confidence: Math.round(clampNumber(parsed.confidence, 50, 0, 100)),
    predictedChangePct: clampNumber(parsed.predictedChangePct, 0, -10, 10),
    // null lets buildTradeSignal infer Margin/Spot from the signal and risk.
    strategy: normalizeStrategy(parsed.strategy),
    recommendedDurationSec,
    recommendedLeverage,
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 320)
        : '',
    reasons,
    risk:
      typeof parsed.risk === 'string' && parsed.risk.trim()
        ? parsed.risk.trim().slice(0, 40)
        : 'moyen',
    source: 'ai',
    provider,
    model,
  };
}

// ---------------------------------------------------------------------------
// Technical indicators + deterministic fallback signal
// ---------------------------------------------------------------------------

function sma(series: number[], period: number): number | null {
  if (series.length < 5) return null;
  const slice = series.slice(-period);
  return slice.reduce((sum, value) => sum + value, 0) / slice.length;
}

function ema(series: number[], period: number): number | null {
  if (series.length < 5) return null;
  const k = 2 / (period + 1);
  let value = series.slice(0, Math.min(period, series.length)).reduce((s, v) => s + v, 0) /
    Math.min(period, series.length);
  for (const point of series.slice(Math.min(period, series.length))) {
    value = point * k + value * (1 - k);
  }
  return value;
}

function rsi(series: number[], period = 14): number | null {
  if (series.length < period + 2) return null;
  let gains = 0;
  let losses = 0;
  for (let i = series.length - period; i < series.length; i++) {
    const change = series[i] - series[i - 1];
    if (change > 0) gains += change;
    else losses -= change;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function macdValues(series: number[]): { macd: number | null; signal: number | null } {
  if (series.length < 26) return { macd: null, signal: null };
  const values: number[] = [];
  const start = Math.max(26, series.length - 45);
  for (let end = start; end <= series.length; end++) {
    const slice = series.slice(0, end);
    const fast = ema(slice, 12);
    const slow = ema(slice, 26);
    if (fast !== null && slow !== null) values.push(fast - slow);
  }
  if (values.length === 0) return { macd: null, signal: null };
  const macd = values[values.length - 1];
  const tail = values.slice(-9);
  const signal = tail.reduce((sum, value) => sum + value, 0) / tail.length;
  return { macd, signal };
}

function volatilityLevelOf(volatilityPct: number | null): AiVolatility {
  if (volatilityPct !== null && volatilityPct > 1.5) return 'high';
  if (volatilityPct !== null && volatilityPct > 0.6) return 'medium';
  return 'low';
}

function scoreIndicators(indicators: Omit<AiIndicators, 'trend' | 'quantScore' | 'probabilityUp'>): {
  score: number;
  trend: AiTrend;
  probabilityUp: number;
  reasons: string[];
} {
  let score = 0;
  const reasons: string[] = [];
  const price = indicators.currentPrice;

  if (indicators.ema9 !== null && indicators.ema21 !== null) {
    if (indicators.ema9 > indicators.ema21) {
      score += 1;
      reasons.push('EMA9 au-dessus de l’EMA21 : élan court terme haussier.');
    } else if (indicators.ema9 < indicators.ema21) {
      score -= 1;
      reasons.push('EMA9 sous l’EMA21 : élan court terme baissier.');
    }
  }
  if (indicators.ema20 !== null && indicators.sma50 !== null) {
    if (indicators.ema20 > indicators.sma50) {
      score += 1;
      reasons.push(
        `EMA20 (${fmtNum(indicators.ema20)}) au-dessus de la SMA50 (${fmtNum(indicators.sma50)}) : tendance haussière.`,
      );
    } else if (indicators.ema20 < indicators.sma50) {
      score -= 1;
      reasons.push(
        `EMA20 (${fmtNum(indicators.ema20)}) sous la SMA50 (${fmtNum(indicators.sma50)}) : tendance baissière.`,
      );
    }
  }
  if (price !== null && indicators.ema20 !== null) {
    if (price > indicators.ema20) score += 1;
    else if (price < indicators.ema20) score -= 1;
  }
  if (indicators.macd !== null && indicators.macdSignal !== null) {
    if (indicators.macd > indicators.macdSignal) {
      score += 1;
      reasons.push('MACD au-dessus de sa ligne de signal : pression acheteuse.');
    } else if (indicators.macd < indicators.macdSignal) {
      score -= 1;
      reasons.push('MACD sous sa ligne de signal : pression vendeuse.');
    }
  }
  if (indicators.rsi14 !== null) {
    const rsiValue = indicators.rsi14;
    reasons.push(`RSI(14) à ${rsiValue.toFixed(1)}${rsiValue > 75 ? ' (surachat)' : rsiValue < 25 ? ' (survente)' : ''}.`);
    if (rsiValue >= 55 && rsiValue <= 70) score += 1;
    else if (rsiValue <= 45 && rsiValue >= 30) score -= 1;
    else if (rsiValue > 80) score -= 1;
    else if (rsiValue < 20) score += 1;
  }
  if (indicators.momentum10Pct !== null) {
    const momentum = indicators.momentum10Pct;
    reasons.push(`Momentum récent : ${momentum >= 0 ? '+' : ''}${momentum.toFixed(2)} %.`);
    if (momentum > 0.15) score += 1;
    else if (momentum < -0.15) score -= 1;
  }
  if (indicators.change24hPct !== null) {
    const change = indicators.change24hPct;
    if (change > 0.4) score += 1;
    else if (change < -0.4) score -= 1;
    if (Math.abs(change) >= 1) {
      reasons.push(`Variation 24 h : ${change >= 0 ? '+' : ''}${change.toFixed(2)} %.`);
    }
  }

  const trend: AiTrend = score >= 2 ? 'up' : score <= -2 ? 'down' : 'sideways';
  const probabilityUp = Math.min(92, Math.max(8, Math.round(50 + score * 7)));
  return { score, trend, probabilityUp, reasons };
}

export function computeIndicators(
  series: number[],
  current: { mid: number; bid: number; ask: number; change24hPct: number | null },
): AiIndicators {
  const clean = series.filter((value) => Number.isFinite(value) && value > 0);
  const last = clean[clean.length - 1] ?? current.mid;
  const returns: number[] = [];
  for (let i = Math.max(1, clean.length - 30); i < clean.length; i++) {
    if (clean[i - 1] > 0) returns.push(((clean[i] - clean[i - 1]) / clean[i - 1]) * 100);
  }
  const meanReturn = returns.length
    ? returns.reduce((sum, value) => sum + value, 0) / returns.length
    : 0;
  const volatility = returns.length
    ? Math.sqrt(
        returns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) / returns.length,
      )
    : null;
  const momentumBase = clean[Math.max(0, clean.length - 11)] ?? null;
  const { macd, signal: macdSignal } = macdValues(clean);
  const recent = clean.slice(-30);
  const base: Omit<AiIndicators, 'trend' | 'quantScore' | 'probabilityUp'> = {
    seriesPoints: clean.length,
    currentPrice: current.mid > 0 ? current.mid : last > 0 ? last : null,
    bid: current.bid > 0 ? current.bid : null,
    ask: current.ask > 0 ? current.ask : null,
    spreadPct:
      current.mid > 0 && current.ask > current.bid
        ? ((current.ask - current.bid) / current.mid) * 100
        : null,
    change24hPct: current.change24hPct,
    rsi14: rsi(clean),
    ema9: ema(clean, 9),
    ema20: ema(clean, 20),
    ema21: ema(clean, 21),
    sma50: sma(clean, 50),
    macd,
    macdSignal,
    momentum10Pct:
      momentumBase && momentumBase > 0 && last > 0 ? ((last - momentumBase) / momentumBase) * 100 : null,
    volatilityPct: volatility,
    volatilityLevel: volatilityLevelOf(volatility),
    support: recent.length ? Math.min(...recent) : null,
    resistance: recent.length ? Math.max(...recent) : null,
    high50: clean.length ? Math.max(...clean.slice(-50)) : null,
    low50: clean.length ? Math.min(...clean.slice(-50)) : null,
  };
  const quant = scoreIndicators(base);
  return {
    ...base,
    trend: quant.trend,
    quantScore: quant.score,
    probabilityUp: quant.probabilityUp,
  };
}

function fmtNum(value: number | null, digits = 4): string {
  if (value === null || !Number.isFinite(value)) return 'indisponible';
  return value.toLocaleString('fr-FR', { maximumFractionDigits: digits });
}

export function indicatorPrediction(
  indicators: AiIndicators,
  base: string,
  quote: string,
  horizonSec: number,
  strategy: TradeStrategy | null = null,
  maxLeverage = 1,
): AiPredictionResult {
  const quant = scoreIndicators(indicators);
  const score = quant.score;
  const direction: AiDirection = score >= 2 ? 'up' : score <= -2 ? 'down' : 'neutral';
  const confidence = Math.min(
    88,
    Math.max(45, 50 + Math.abs(score) * 7 - (indicators.volatilityLevel === 'high' ? 4 : 0)),
  );
  const resolvedStrategy = resolveStrategy({
    requested: strategy,
    aiStrategy: null,
    direction,
    confidence,
    quantScore: score,
    volatilityLevel: indicators.volatilityLevel,
    maxLeverage,
  });
  const leverage =
    resolvedStrategy === 'margin'
      ? fallbackLeverage(confidence, indicators.volatilityLevel, maxLeverage)
      : null;
  const scale = Math.min(2.6, Math.max(0.12, Math.sqrt(Math.max(horizonSec, 15) / 300)));
  const momentumPart = (indicators.momentum10Pct ?? 0) * 0.22;
  const volPart = (Math.abs(score) / 3) * Math.max(0.05, indicators.volatilityPct ?? 0.15) * 0.55;
  const magnitude = Math.min(4, Math.abs(momentumPart) + volPart);
  const sign = direction === 'up' ? 1 : direction === 'down' ? -1 : 0;
  const predictedChangePct = sign === 0 ? 0 : Math.max(-6, Math.min(6, sign * magnitude * scale));
  const risk =
    indicators.volatilityLevel === 'high'
      ? 'élevé'
      : indicators.volatilityLevel === 'medium'
        ? 'moyen'
        : 'faible';
  const directionLabel = direction === 'up' ? 'hausse' : direction === 'down' ? 'baisse' : 'stable';
  const trendLabel =
    indicators.trend === 'up' ? 'haussière' : indicators.trend === 'down' ? 'baissière' : 'sans tendance nette';
  const strategyLabel =
    resolvedStrategy === 'margin'
      ? `Margin ${leverage ?? 2}x (${direction === 'down' ? 'Short' : 'Long'})`
      : 'Spot 1x';
  return {
    direction,
    confidence: Math.round(confidence),
    predictedChangePct: Math.round(predictedChangePct * 1000) / 1000,
    strategy: resolvedStrategy,
    recommendedDurationSec: horizonSec,
    recommendedLeverage: leverage,
    summary: `Signal technique ${base}/${quote} sur ${horizonSec} s : tendance ${directionLabel} (score ${score >= 0 ? '+' : ''}${score}, tendance de fond ${trendLabel}) · ${strategyLabel}.${indicators.seriesPoints < 20 ? ` Série courte (${indicators.seriesPoints} points) : signal basé sur la tendance récente et la variation 24 h.` : ''}`,
    reasons: quant.reasons.slice(0, 5),
    risk,
    source: 'indicators',
    provider: null,
    model: null,
  };
}

/**
 * Blend the LLM verdict with the quantitative indicator score so the final
 * signal is more robust than either alone. Returns probability of upside,
 * a target price, an invalidation level and a plain-language action.
 */
export function buildTradeSignal(input: {
  ai: AiPredictionResult | null;
  indicators: AiIndicators;
  base: string;
  quote: string;
  horizonSec: number;
  price: number;
  /** User-requested strategy; null/undefined lets the model decide. */
  strategy?: TradeStrategy | null;
  /** Maximum leverage allowed by the admin (1 = Margin disabled). */
  maxLeverage?: number;
}): AiTradeSignal {
  const { ai, indicators, base, quote, horizonSec, price } = input;
  const requestedStrategy = input.strategy ?? null;
  const maxLeverage = Math.max(1, Math.floor(Number(input.maxLeverage) || 1));
  const quant = indicatorPrediction(
    indicators,
    base,
    quote,
    horizonSec,
    requestedStrategy,
    maxLeverage,
  );
  const quantDirection = quant.direction;
  const quantStrength = clampNumber(indicators.quantScore / 4, 0, -1, 1);

  let direction: AiDirection = quant.direction;
  let confidence = quant.confidence;
  let predictedChangePct = quant.predictedChangePct;
  let probabilityUp = indicators.probabilityUp;
  let summary = quant.summary;
  let reasons = quant.reasons;
  let risk = quant.risk;
  let strategy: TradeStrategy = quant.strategy ?? 'spot';
  let recommendedDurationSec: number | null = quant.recommendedDurationSec;
  let recommendedLeverage: number | null =
    strategy === 'margin' ? (quant.recommendedLeverage ?? null) : null;
  let confluence: AiConfluence = 'technical';
  let source: 'ai' | 'indicators' = 'indicators';
  let provider: AiProvider | null = null;
  let model: string | null = null;

  if (ai) {
    const aiSign = ai.direction === 'up' ? 1 : ai.direction === 'down' ? -1 : 0;
    const aiStrength = aiSign * (ai.confidence / 100);
    const combined = aiStrength * 0.62 + quantStrength * 0.38;
    direction = combined > 0.16 ? 'up' : combined < -0.16 ? 'down' : 'neutral';
    const quantSign = Math.sign(indicators.quantScore);
    const quantStrong = Math.abs(indicators.quantScore) >= 2;
    const agreement = aiSign !== 0 && quantStrong && quantSign === aiSign;
    const conflict = aiSign !== 0 && quantStrong && quantSign === -aiSign;
    strategy = resolveStrategy({
      requested: requestedStrategy,
      aiStrategy: ai.strategy,
      direction,
      confidence: Math.round(ai.confidence),
      quantScore: indicators.quantScore,
      volatilityLevel: indicators.volatilityLevel,
      maxLeverage,
    });
    recommendedDurationSec =
      ai.recommendedDurationSec ?? quant.recommendedDurationSec;
    recommendedLeverage =
      strategy === 'margin'
        ? clampLeverage(
            ai.recommendedLeverage ?? quant.recommendedLeverage,
            maxLeverage,
            fallbackLeverage(
              Math.round(ai.confidence),
              indicators.volatilityLevel,
              maxLeverage,
            ) ?? 2,
          )
        : null;
    confidence = Math.round(
      clampNumber(
        45 +
          Math.abs(combined) * 45 +
          (agreement ? 7 : 0) -
          (conflict ? 12 : 0) -
          (indicators.volatilityLevel === 'high' ? 4 : 0),
        50,
        35,
        92,
      ),
    );
    probabilityUp = Math.round(clampNumber(50 + combined * 42, 50, 8, 92));
    if (direction === 'up') probabilityUp = Math.max(probabilityUp, 53);
    if (direction === 'down') probabilityUp = Math.min(probabilityUp, 47);

    const blendedPct = ai.predictedChangePct * 0.55 + quant.predictedChangePct * 0.45;
    if (direction === 'up' || direction === 'down') {
      const sign = direction === 'up' ? 1 : -1;
      const magnitude = Math.max(Math.abs(blendedPct), Math.abs(quant.predictedChangePct) * 0.7, 0.02);
      predictedChangePct = sign * Math.min(8, magnitude);
    } else {
      predictedChangePct = Math.abs(blendedPct) < 0.05 ? 0 : blendedPct * 0.4;
    }
    predictedChangePct = Math.round(predictedChangePct * 1000) / 1000;

    summary = ai.summary || quant.summary;
    const mergedReasons: string[] = [];
    for (const reason of [...ai.reasons, ...quant.reasons]) {
      const clean = reason.trim();
      if (clean && !mergedReasons.some((item) => item.toLowerCase() === clean.toLowerCase())) {
        mergedReasons.push(clean);
      }
      if (mergedReasons.length >= 4) break;
    }
    reasons = mergedReasons;
    risk =
      indicators.volatilityLevel === 'high'
        ? 'élevé'
        : ai.risk || quant.risk;
    confluence = conflict ? 'mixed' : agreement ? 'aligned' : 'mixed';
    source = 'ai';
    provider = ai.provider;
    model = ai.model;
  }

  const targetPrice =
    price > 0 ? price * (1 + predictedChangePct / 100) : 0;
  const moveAbs = Math.abs(targetPrice - price);
  const volBuffer = price * ((indicators.volatilityPct ?? 0.3) / 100) * Math.sqrt(Math.max(horizonSec, 15) / 60) * 1.4;
  let invalidationPrice: number;
  if (direction === 'up') {
    invalidationPrice =
      indicators.support !== null && indicators.support > 0 && indicators.support < price
        ? indicators.support
        : price - Math.max(moveAbs, volBuffer, price * 0.0005);
  } else if (direction === 'down') {
    invalidationPrice =
      indicators.resistance !== null && indicators.resistance > price
        ? indicators.resistance
        : price + Math.max(moveAbs, volBuffer, price * 0.0005);
  } else {
    invalidationPrice = indicators.support ?? price * 0.999;
  }
  if (!(invalidationPrice > 0)) invalidationPrice = price > 0 ? price : 0;

  if (strategy === 'margin') {
    recommendedLeverage =
      clampLeverage(
        recommendedLeverage,
        maxLeverage,
        fallbackLeverage(confidence, indicators.volatilityLevel, maxLeverage) ?? 2,
      ) ?? (maxLeverage >= 2 ? 2 : null);
  } else {
    recommendedLeverage = null;
  }

  const action: AiTradeSignal['action'] =
    direction === 'up' && confidence >= 55
      ? 'buy'
      : direction === 'down' && confidence >= 55
        ? 'sell'
        : 'wait';

  return {
    direction,
    confidence,
    predictedChangePct,
    strategy,
    recommendedDurationSec,
    recommendedLeverage,
    summary,
    reasons,
    risk,
    source,
    provider,
    model,
    probabilityUp,
    targetPrice,
    invalidationPrice,
    confluence,
    action,
    quantDirection,
    aiDirection: ai?.direction ?? null,
  };
}

/**
 * Ask the configured AI providers (preferred first, then fallbacks) for a
 * prediction. Returns null when every provider fails or answers garbage;
 * the caller then falls back to {@link indicatorPrediction}.
 */
export async function runAiPrediction(input: {
  preferred: AiProvider;
  system: string;
  prompt: string;
}): Promise<AiPredictionResult | null> {
  for (const provider of aiProviderOrder(input.preferred)) {
    try {
      const { text, model } =
        provider === 'gemini'
          ? await runGemini(input.system, input.prompt)
          : await runOpenAiCompat(openAiCompatConfig(provider)!, input.system, input.prompt);
      const parsed = predictionFromModelOutput(text, provider, model);
      if (parsed) return parsed;
      console.error(`[ai:${provider}] réponse JSON invalide`);
    } catch (error) {
      console.error(`[ai:${provider}] indisponible`, error);
    }
  }
  return null;
}

export const AI_SYSTEM_PROMPT = [
  'Tu es le moteur de prédiction de NRBTrade Master, une plateforme de trading (change et crypto, cotée en Ariary).',
  'Tu dois prédire la variation de la paire sur l’horizon demandé, uniquement à partir des données fournies (prix, indicateurs techniques, momentum, volatilité).',
  'Tu dois aussi choisir la stratégie de position la plus adaptée parmi les DEUX stratégies disponibles (Spot et Margin) — ne choisis jamais Spot par défaut :',
  '- "spot" : achat comptant 1x, strictement sans levier, pour conserver l’actif librement (sans expiration) ou temporairement ; à privilégier quand le signal est modéré/incertain, en forte volatilité, ou quand l’utilisateur ne veut pas de risque de liquidation.',
  '- "margin" : trading sur marge avec levier (2x à maxLeverage fourni dans le prompt), à la hausse (Long = buy) ou à la baisse (Short = sell sans détenir l’actif), pour amplifier un signal directionnel fort ; le levier est choisi avec prudence selon la volatilité et le risque de liquidation. Utilise Margin pour les signaux directionnels forts (hausse ou baisse), surtout si le prompt demande Margin.',
  'Respecte la stratégie demandée si elle est imposée dans le prompt ; sinon choisis toi-même spot ou margin selon les données, la force du signal et le risque. Ne refuse pas Margin quand le levier est disponible.',
  'Choisis recommendedDurationSec parmi les durées autorisées fournies pour la stratégie retenue. En Spot, 0 est autorisé pour une conservation sans expiration ; en Margin, 0 est interdit et une durée fixe positive est obligatoire.',
  'Si strategy = "margin", choisis recommendedLeverage entre 2 et maxLeverage (fourni dans le prompt), prudent pour une volatilité élevée ; si strategy = "spot", mets recommendedLeverage à 1.',
  'Tu ne dois jamais inventer de prix précis au-delà de la variation raisonnable, ni promettre de gains. Reste prudent mais concret : choisis up ou down dès qu’un biais directionnel existe, avec une confiance proportionnée (55 à 90), et ne réponds neutral que lorsque les signaux sont réellement équilibrés (confiance 45 à 55).',
  'Même avec des données limitées (série courte ou clôtures journalières), donne toujours la meilleure prédiction possible avec une confiance ajustée ; ne réponds jamais que les données sont insuffisantes.',
  'Le résumé doit être pédagogique et actionnable (1 à 2 phrases claires pour accompagner l’utilisateur) et peut mentionner la stratégie (Spot ou Margin Long/Short), le levier et la durée conseillés. Les raisons doivent citer les données fournies (RSI, EMA/MACD, momentum, niveaux support/résistance) sans inventer de chiffres.',
  'Sois concis et réponds directement en JSON, sans raisonnement détaillé ni texte autour.',
  'Réponds UNIQUEMENT avec un objet JSON valide, sans markdown ni texte autour, au format exact :',
  '{"direction":"up|down|neutral","confidence":0-100,"predictedChangePct":number,"strategy":"spot|margin","recommendedDurationSec":number,"recommendedLeverage":number,"summary":"court résumé en français","reasons":["raison 1","raison 2"],"risk":"faible|moyen|élevé"}',
  'predictedChangePct est la variation attendue en pourcent sur l’horizon (ex. 0.8 pour +0,8 %). En Spot uniquement, recommendedDurationSec = 0 signifie conserver la position sans expiration ; en Margin, recommendedDurationSec doit être une durée fixe positive autorisée. recommendedLeverage = 1 pour spot, entre 2 et maxLeverage pour margin (en Margin, direction=down correspond à une position Short).',
].join('\n');
