/**
 * Client-safe site settings primitives.
 *
 * This module must stay free of server-only imports because client
 * components (admin panel, banner, trading bar) import it directly.
 */

export type AnnouncementLevel = 'info' | 'warning' | 'success';
export type TradeStrategy = 'spot' | 'margin';
export type TradeSource = 'manual' | 'bot';
export const TRADE_STRATEGIES = ['margin', 'spot'] as const;

export const COMPETITION_STATUSES = ['soon', 'open', 'live', 'ended'] as const;
export type CompetitionStatus = (typeof COMPETITION_STATUSES)[number];

/** Normalize an attribution marker; anything other than an explicit bot order is manual. */
export function normalizeTradeSource(raw: unknown): TradeSource {
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'bot' ? 'bot' : 'manual';
}

/** Normalize an incoming trade strategy ('spot' or 'margin'); unknown values return null. */
export function normalizeTradeStrategy(raw: unknown): TradeStrategy | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toLowerCase();
  return value === 'spot' || value === 'margin' ? value : null;
}

export interface SiteSettings {
  announcementActive: boolean;
  announcementText: string;
  announcementLevel: AnnouncementLevel;
  tradingEnabled: boolean;
  depositsEnabled: boolean;
  withdrawalsEnabled: boolean;
  /** Allowed Spot (1x cash, no leverage) position validity durations in seconds. */
  positionDurations: number[];
  /** Allowed Margin (leveraged 2x+) position validity durations in seconds. */
  marginDurations: number[];
  /** Global minimum order value in MGA (all pairs). */
  minTradeMga: number;
  /** Global minimum base quantity in micro-units (1e6 = 1 unit). */
  minBaseMicro: number;
  /** Pairs disabled by the admin, formatted "BASE/QUOTE". */
  disabledPairs: string[];
  /** Per-pair minimum order value in MGA overrides ("BASE/QUOTE" -> Ar). */
  pairMinMga: Record<string, number>;
  /** Maximum leverage allowed for Margin buys (1 = margin disabled). */
  maxLeverage: number;
  /** NRBTrade Master AI predictions master switch. */
  aiEnabled: boolean;
  /** AI pass price in whole Ariary (0 = free for signed-in users). */
  aiPriceMga: number;
  /** AI pass validity in days per purchase. */
  aiDurationDays: number;
  /** Preferred AI provider; the others take over when saturated. */
  aiProvider: AiProvider;
  /** Public competition showcase on /learn (configurable by the admin). */
  competitionEnabled: boolean;
  competitionStatus: CompetitionStatus;
  competitionTitle: string;
  competitionDescription: string;
  competitionPrize: string;
  /** Optional ISO dates (YYYY-MM-DD); empty when not announced yet. */
  competitionStartDate: string;
  competitionEndDate: string;
}

export const AI_PROVIDERS = ['openrouter', 'groq', 'gemini', 'meta'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const DEFAULT_AI_PRICE_MGA = 10_000;
export const DEFAULT_AI_DURATION_DAYS = 30;
export const DEFAULT_AI_PROVIDER: AiProvider = 'openrouter';

export const DEFAULT_POSITION_DURATIONS = [
  15, 60, 300, 900, 3_600, 86_400, 604_800, 2_592_000,
] as const;

/** Margin fixed horizons: default 15 s, then 15 min to 30 d. No open-ended hold. */
export const DEFAULT_MARGIN_DURATIONS = [
  15, 900, 3_600, 14_400, 43_200, 86_400, 259_200, 604_800, 2_592_000,
] as const;

export const DEFAULT_MIN_TRADE_MGA = 1_000;
// Technical floor only (1 micro-unit). The governing order minimum is the
// admin-configured MGA amount (global or per-pair); a static quantity floor
// such as 0.001 BTC (~206 000 Ar) must never override it.
export const DEFAULT_MIN_BASE_MICRO = 1;
export const MIN_TRADE_MGA_FLOOR = 1;
export const MIN_TRADE_MGA_CEILING = 1_000_000_000;
export const MIN_BASE_MICRO_FLOOR = 1;
export const MIN_BASE_MICRO_CEILING = 1_000_000_000_000;
export const DEFAULT_MAX_LEVERAGE = 1;
export const MIN_LEVERAGE = 1;
export const MAX_LEVERAGE_CEILING = 1000;

export const SITE_SETTING_KEYS = [
  'announcement_active',
  'announcement_text',
  'announcement_level',
  'trading_enabled',
  'deposits_enabled',
  'withdrawals_enabled',
  'position_durations',
  'margin_durations',
  'min_trade_mga',
  'min_base_micro',
  'disabled_pairs',
  'pair_min_mga',
  'max_leverage',
  'ai_enabled',
  'ai_price_mga',
  'ai_duration_days',
  'ai_provider',
  'competition_enabled',
  'competition_status',
  'competition_title',
  'competition_description',
  'competition_prize',
  'competition_start_date',
  'competition_end_date',
] as const;

export const SITE_SETTING_DEFAULTS: Record<(typeof SITE_SETTING_KEYS)[number], string> = {
  announcement_active: '0',
  announcement_text: '',
  announcement_level: 'info',
  trading_enabled: '1',
  deposits_enabled: '1',
  withdrawals_enabled: '1',
  position_durations: DEFAULT_POSITION_DURATIONS.join(','),
  margin_durations: DEFAULT_MARGIN_DURATIONS.join(','),
  min_trade_mga: String(DEFAULT_MIN_TRADE_MGA),
  min_base_micro: String(DEFAULT_MIN_BASE_MICRO),
  disabled_pairs: '',
  pair_min_mga: '{}',
  max_leverage: String(DEFAULT_MAX_LEVERAGE),
  ai_enabled: '1',
  ai_price_mga: String(DEFAULT_AI_PRICE_MGA),
  ai_duration_days: String(DEFAULT_AI_DURATION_DAYS),
  ai_provider: DEFAULT_AI_PROVIDER,
  competition_enabled: '1',
  competition_status: 'soon',
  competition_title: 'Grande compétition de trading',
  competition_description:
    'Affrontez les meilleurs traders du bot NRBTrade et tentez de remporter la cagnotte.',
  competition_prize: '',
  competition_start_date: '',
  competition_end_date: '',
};

export function pairKey(base: string, quote: string): string {
  return `${base.trim().toUpperCase()}/${quote.trim().toUpperCase()}`;
}

/** Normalize an admin pair key like "btc/usd" or "BTCUSD" -> "BTC/USD". */
export function normalizePairKey(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9/]/g, '');
  if (!cleaned) return null;
  if (cleaned.includes('/')) {
    const [base, quote, ...rest] = cleaned.split('/');
    if (rest.length > 0 || !base || !quote) return null;
    // Ticker codes may be a single character (e.g. "V" for Visa), so allow 1..10.
    if (!/^[A-Z0-9]{1,10}$/.test(base) || !/^[A-Z0-9]{1,10}$/.test(quote)) return null;
    if (base === quote) return null;
    return `${base}/${quote}`;
  }
  return null;
}

export function parseDisabledPairs(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const out = new Set<string>();
  for (const part of raw.split(/[,\n;]+/)) {
    const key = normalizePairKey(part);
    if (key) out.add(key);
  }
  return Array.from(out).sort();
}

export function parsePairMinMga(raw: string | undefined | null): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [pair, value] of Object.entries(parsed as Record<string, unknown>)) {
      const key = normalizePairKey(pair);
      if (
        key &&
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= MIN_TRADE_MGA_FLOOR &&
        value <= MIN_TRADE_MGA_CEILING
      ) {
        out[key] = value;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function parsePositiveInteger(
  raw: string | undefined | null,
  fallback: number,
  floor: number,
  ceiling: number,
): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < floor || n > ceiling) return fallback;
  return n;
}

export function isPairDisabled(site: SiteSettings | null | undefined, base: string, quote: string): boolean {
  if (!site) return false;
  return site.disabledPairs.includes(pairKey(base, quote));
}

export function minTotalMgaForPair(site: SiteSettings | null | undefined, base: string, quote: string): number {
  const fallback = site?.minTradeMga ?? DEFAULT_MIN_TRADE_MGA;
  const override = site?.pairMinMga?.[pairKey(base, quote)];
  return typeof override === 'number' && override > 0 ? override : fallback;
}

/** Validate an admin-provided minimum order in MGA. Returns error or null. */
export function validateMinTradeMga(input: unknown): string | null {
  if (
    typeof input !== 'number' ||
    !Number.isSafeInteger(input) ||
    input < MIN_TRADE_MGA_FLOOR ||
    input > MIN_TRADE_MGA_CEILING
  ) {
    return `Minimum d’achat invalide (entier entre ${MIN_TRADE_MGA_FLOOR} et ${MIN_TRADE_MGA_CEILING.toLocaleString('fr-FR')} Ar).`;
  }
  return null;
}

/** Validate an admin-provided minimum base quantity in micro-units. */
export function validateMinBaseMicro(input: unknown): string | null {
  if (
    typeof input !== 'number' ||
    !Number.isSafeInteger(input) ||
    input < MIN_BASE_MICRO_FLOOR ||
    input > MIN_BASE_MICRO_CEILING
  ) {
    return 'Quantité minimale de base invalide (0,000001 à 1 000 000 unités).';
  }
  return null;
}

/** Validate the admin-configured maximum leverage (integer 1..1000). */
export function validateMaxLeverage(input: unknown): string | null {
  if (
    typeof input !== 'number' ||
    !Number.isSafeInteger(input) ||
    input < MIN_LEVERAGE ||
    input > MAX_LEVERAGE_CEILING
  ) {
    return `Levier maximal invalide (entier entre ${MIN_LEVERAGE} et ${MAX_LEVERAGE_CEILING}).`;
  }
  return null;
}

/** Leverage choices offered to clients: 1x plus presets up to the admin max. */
export function leverageOptions(maxLeverage: number): number[] {
  const max = Math.max(MIN_LEVERAGE, Math.min(MAX_LEVERAGE_CEILING, Math.floor(maxLeverage)));
  const presets = [1, 2, 3, 5, 10, 20, 25, 50, 75, 100, 200, 500, 1000].filter((n) => n <= max);
  if (!presets.includes(max)) presets.push(max);
  return Array.from(new Set(presets)).sort((a, b) => a - b);
}

/** Leverage choices offered for Margin mode: 2x up to the admin max (empty if disabled). */
export function marginLeverageOptions(maxLeverage: number): number[] {
  return leverageOptions(maxLeverage).filter((n) => n >= 2);
}

/** Validate a list of disabled pair keys. Returns error or null. */
export function validateDisabledPairs(input: unknown): string | null {
  if (!Array.isArray(input)) return 'Liste des paires désactivées invalide.';
  if (input.length > 2000) return 'Trop de paires désactivées (2000 maximum).';
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== 'string') return 'Paire désactivée invalide.';
    const key = normalizePairKey(item);
    if (!key) return `Paire invalide : ${item}. Format attendu BASE/QUOTE.`;
    if (seen.has(key)) return `Paire en double : ${key}.`;
    seen.add(key);
  }
  return null;
}

/** Validate per-pair minimum order overrides. Returns error or null. */
export function validatePairMinMga(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return 'Minimums par paire invalides.';
  }
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > 2000) return 'Trop de minimums par paire (2000 maximum).';
  for (const [pair, value] of entries) {
    if (!normalizePairKey(pair)) return `Paire invalide : ${pair}.`;
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < MIN_TRADE_MGA_FLOOR ||
      value > MIN_TRADE_MGA_CEILING
    ) {
      return `Minimum invalide pour ${pair}.`;
    }
  }
  return null;
}

export const MIN_POSITION_DURATION_SEC = 5;
export const MAX_POSITION_DURATION_SEC = 31_536_000; // 365 days
export const MAX_POSITION_DURATIONS = 12;

function parseDurationList(
  raw: string | undefined | null,
  fallback: readonly number[],
): number[] {
  if (!raw) return [...fallback];
  const parsed = raw
    .split(',')
    .map((part) => Number(part.trim()))
    .filter(
      (n) =>
        Number.isSafeInteger(n) &&
        n >= MIN_POSITION_DURATION_SEC &&
        n <= MAX_POSITION_DURATION_SEC,
    );
  const unique = Array.from(new Set(parsed)).sort((a, b) => a - b);
  return unique.length > 0 ? unique.slice(0, MAX_POSITION_DURATIONS) : [...fallback];
}

export function parsePositionDurations(raw: string | undefined | null): number[] {
  return parseDurationList(raw, DEFAULT_POSITION_DURATIONS);
}

export function parseMarginDurations(raw: string | undefined | null): number[] {
  return parseDurationList(raw, DEFAULT_MARGIN_DURATIONS);
}

/** Validate an admin-provided duration list. Returns an error message or null. */
export function validatePositionDurations(input: unknown): string | null {
  if (!Array.isArray(input)) return 'Liste des durées invalide.';
  if (input.length === 0) return 'Indiquez au moins une durée de validité.';
  if (input.length > MAX_POSITION_DURATIONS) {
    return `Pas plus de ${MAX_POSITION_DURATIONS} durées de validité.`;
  }
  const seen = new Set<number>();
  for (const value of input) {
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < MIN_POSITION_DURATION_SEC ||
      value > MAX_POSITION_DURATION_SEC
    ) {
      return `Chaque durée doit être un nombre entier entre ${MIN_POSITION_DURATION_SEC} s et ${MAX_POSITION_DURATION_SEC} s.`;
    }
    if (seen.has(value)) return 'Les durées de validité doivent être uniques.';
    seen.add(value);
  }
  return null;
}

/** Compact human label for a duration in seconds, localized. */
export function durationShortLabel(seconds: number, language: 'mg' | 'fr' | 'en' = 'fr'): string {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3_600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86_400) {
    const hours = seconds / 3_600;
    return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
  }
  const days = seconds / 86_400;
  const value = Number.isInteger(days) ? String(days) : days.toFixed(1);
  if (language === 'en') return `${value} d`;
  if (language === 'mg') return `${value} and`;
  return `${value} j`;
}
