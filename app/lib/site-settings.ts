import { env } from 'cloudflare:workers';
import {
  SITE_SETTING_DEFAULTS,
  SITE_SETTING_KEYS,
  parseDisabledPairs,
  parseMarginDurations,
  parsePairMinMga,
  parsePositionDurations,
  parsePositiveInteger,
  DEFAULT_MAX_LEVERAGE,
  DEFAULT_MIN_BASE_MICRO,
  DEFAULT_MIN_TRADE_MGA,
  MAX_LEVERAGE_CEILING,
  MIN_LEVERAGE,
  MIN_BASE_MICRO_CEILING,
  MIN_BASE_MICRO_FLOOR,
  MIN_TRADE_MGA_CEILING,
  MIN_TRADE_MGA_FLOOR,
  AI_PROVIDERS,
  COMPETITION_STATUSES,
  DEFAULT_AI_DURATION_DAYS,
  DEFAULT_AI_PRICE_MGA,
  DEFAULT_AI_PROVIDER,
  type AiProvider,
  type AnnouncementLevel,
  type CompetitionStatus,
  type SiteSettings,
} from './site-shared';

export * from './site-shared';

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value === '1' || value === 'true';
}

export async function getSiteSettings(): Promise<SiteSettings> {
  let values = new Map<string, string>();
  try {
    const rows = await env.DB.prepare(
      `SELECT key, value FROM platform_settings WHERE key IN (${SITE_SETTING_KEYS.map(() => '?').join(', ')})`,
    )
      .bind(...SITE_SETTING_KEYS)
      .all<{ key: string; value: string }>();
    values = new Map((rows.results ?? []).map((row) => [row.key, row.value]));
  } catch {
    values = new Map();
  }
  const read = (key: (typeof SITE_SETTING_KEYS)[number]) =>
    values.get(key) ?? SITE_SETTING_DEFAULTS[key];
  const levelRaw = read('announcement_level');
  const announcementLevel: AnnouncementLevel =
    levelRaw === 'warning' || levelRaw === 'success' ? levelRaw : 'info';
  return {
    announcementActive: parseBool(values.get('announcement_active'), false),
    announcementText: read('announcement_text'),
    announcementLevel,
    tradingEnabled: parseBool(values.get('trading_enabled'), true),
    depositsEnabled: parseBool(values.get('deposits_enabled'), true),
    withdrawalsEnabled: parseBool(values.get('withdrawals_enabled'), true),
    positionDurations: parsePositionDurations(read('position_durations')),
    marginDurations: parseMarginDurations(read('margin_durations')),
    minTradeMga: parsePositiveInteger(
      read('min_trade_mga'),
      DEFAULT_MIN_TRADE_MGA,
      MIN_TRADE_MGA_FLOOR,
      MIN_TRADE_MGA_CEILING,
    ),
    minBaseMicro: parsePositiveInteger(
      read('min_base_micro'),
      DEFAULT_MIN_BASE_MICRO,
      MIN_BASE_MICRO_FLOOR,
      MIN_BASE_MICRO_CEILING,
    ),
    disabledPairs: parseDisabledPairs(read('disabled_pairs')),
    pairMinMga: parsePairMinMga(read('pair_min_mga')),
    maxLeverage: parsePositiveInteger(
      read('max_leverage'),
      DEFAULT_MAX_LEVERAGE,
      MIN_LEVERAGE,
      MAX_LEVERAGE_CEILING,
    ),
    aiEnabled: parseBool(values.get('ai_enabled'), true),
    aiPriceMga: parsePositiveInteger(
      read('ai_price_mga'),
      DEFAULT_AI_PRICE_MGA,
      0,
      10_000_000,
    ),
    aiDurationDays: parsePositiveInteger(
      read('ai_duration_days'),
      DEFAULT_AI_DURATION_DAYS,
      1,
      365,
    ),
    aiProvider: (AI_PROVIDERS as readonly string[]).includes(read('ai_provider'))
      ? (read('ai_provider') as AiProvider)
      : DEFAULT_AI_PROVIDER,
    competitionEnabled: parseBool(read('competition_enabled'), true),
    competitionStatus: (COMPETITION_STATUSES as readonly string[]).includes(
      read('competition_status'),
    )
      ? (read('competition_status') as CompetitionStatus)
      : 'soon',
    competitionTitle: read('competition_title'),
    competitionDescription: read('competition_description'),
    competitionPrize: read('competition_prize'),
    competitionStartDate: read('competition_start_date'),
    competitionEndDate: read('competition_end_date'),
  };
}

export type FeatureToggle = 'trading_enabled' | 'deposits_enabled' | 'withdrawals_enabled';

/** Cheap single-key read used to gate trade / deposit / withdrawal requests. */
export async function isFeatureEnabled(key: FeatureToggle): Promise<boolean> {
  try {
    const row = await env.DB.prepare(
      'SELECT value FROM platform_settings WHERE key = ? LIMIT 1',
    )
      .bind(key)
      .first<{ value: string }>();
    if (!row) return true;
    return row.value !== '0';
  } catch {
    return true;
  }
}
