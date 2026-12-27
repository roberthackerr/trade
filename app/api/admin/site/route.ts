import { env } from 'cloudflare:workers';
import { hasSameOrigin, requireAdmin } from '@/app/lib/wallet-auth';
import {
  AI_PROVIDERS,
  COMPETITION_STATUSES,
  getSiteSettings,
  normalizePairKey,
  validateDisabledPairs,
  validateMaxLeverage,
  validateMinBaseMicro,
  validateMinTradeMga,
  validatePairMinMga,
  validatePositionDurations,
  type AiProvider,
  type AnnouncementLevel,
  type CompetitionStatus,
} from '@/app/lib/site-settings';

export async function GET(request: Request) {
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;
  return Response.json(
    { site: await getSiteSettings() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function PATCH(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  let body: {
    announcementActive?: unknown;
    announcementText?: unknown;
    announcementLevel?: unknown;
    tradingEnabled?: unknown;
    depositsEnabled?: unknown;
    withdrawalsEnabled?: unknown;
    positionDurations?: unknown;
    marginDurations?: unknown;
    minTradeMga?: unknown;
    minBaseMicro?: unknown;
    disabledPairs?: unknown;
    pairMinMga?: unknown;
    maxLeverage?: unknown;
    aiEnabled?: unknown;
    aiPriceMga?: unknown;
    aiDurationDays?: unknown;
    aiProvider?: unknown;
    competitionEnabled?: unknown;
    competitionStatus?: unknown;
    competitionTitle?: unknown;
    competitionDescription?: unknown;
    competitionPrize?: unknown;
    competitionStartDate?: unknown;
    competitionEndDate?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const updates: Array<[string, string]> = [];
  const addBool = (value: unknown, key: string, label: string) => {
    if (value === undefined) return null;
    if (typeof value !== 'boolean') return `${label} invalide.`;
    updates.push([key, value ? '1' : '0']);
    return null;
  };
  const errors = [
    addBool(body.announcementActive, 'announcement_active', 'Bandeau actif'),
    addBool(body.tradingEnabled, 'trading_enabled', 'Trading'),
    addBool(body.depositsEnabled, 'deposits_enabled', 'Dépôts'),
    addBool(body.withdrawalsEnabled, 'withdrawals_enabled', 'Retraits'),
    addBool(body.aiEnabled, 'ai_enabled', 'IA'),
    addBool(body.competitionEnabled, 'competition_enabled', 'Compétition'),
  ].filter((error): error is string => error !== null);

  if (body.competitionStatus !== undefined) {
    if (
      typeof body.competitionStatus !== 'string' ||
      !(COMPETITION_STATUSES as readonly string[]).includes(body.competitionStatus)
    ) {
      errors.push(`Statut de la compétition invalide (attendu : ${COMPETITION_STATUSES.join(', ')}).`);
    } else {
      updates.push(['competition_status', body.competitionStatus as CompetitionStatus]);
    }
  }
  const addCompetitionText = (
    value: unknown,
    key: string,
    label: string,
    maxLength: number,
  ) => {
    if (value === undefined) return;
    if (typeof value !== 'string') {
      errors.push(`${label} invalide.`);
      return;
    }
    const trimmed = value.trim();
    if (trimmed.length > maxLength) {
      errors.push(`${label} : ${maxLength} caractères maximum.`);
      return;
    }
    updates.push([key, trimmed]);
  };
  addCompetitionText(body.competitionTitle, 'competition_title', 'Titre de la compétition', 120);
  addCompetitionText(
    body.competitionDescription,
    'competition_description',
    'Description de la compétition',
    600,
  );
  addCompetitionText(body.competitionPrize, 'competition_prize', 'Récompense de la compétition', 80);

  const addCompetitionDate = (value: unknown, key: string, label: string) => {
    if (value === undefined) return;
    if (typeof value !== 'string') {
      errors.push(`${label} invalide.`);
      return;
    }
    const trimmed = value.trim();
    if (trimmed !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      errors.push(`${label} invalide (format AAAA-MM-JJ).`);
      return;
    }
    updates.push([key, trimmed]);
  };
  addCompetitionDate(body.competitionStartDate, 'competition_start_date', 'Date de début');
  addCompetitionDate(body.competitionEndDate, 'competition_end_date', 'Date de fin');
  const startUpdate = updates.find(([key]) => key === 'competition_start_date');
  const endUpdate = updates.find(([key]) => key === 'competition_end_date');
  if (startUpdate?.[1] && endUpdate?.[1] && endUpdate[1] < startUpdate[1]) {
    errors.push('La date de fin de la compétition doit être après la date de début.');
  }

  if (body.aiPriceMga !== undefined) {
    if (
      typeof body.aiPriceMga !== 'number' ||
      !Number.isSafeInteger(body.aiPriceMga) ||
      body.aiPriceMga < 0 ||
      body.aiPriceMga > 10_000_000
    ) {
      errors.push('Prix IA invalide (0 à 10 000 000 Ar).');
    } else {
      updates.push(['ai_price_mga', String(body.aiPriceMga)]);
    }
  }
  if (body.aiDurationDays !== undefined) {
    if (
      typeof body.aiDurationDays !== 'number' ||
      !Number.isSafeInteger(body.aiDurationDays) ||
      body.aiDurationDays < 1 ||
      body.aiDurationDays > 365
    ) {
      errors.push('Durée IA invalide (1 à 365 jours).');
    } else {
      updates.push(['ai_duration_days', String(body.aiDurationDays)]);
    }
  }
  if (body.aiProvider !== undefined) {
    if (
      typeof body.aiProvider !== 'string' ||
      !(AI_PROVIDERS as readonly string[]).includes(body.aiProvider)
    ) {
      errors.push(`Fournisseur IA invalide (attendu : ${AI_PROVIDERS.join(', ')}).`);
    } else {
      updates.push(['ai_provider', body.aiProvider as AiProvider]);
    }
  }

  if (body.announcementText !== undefined) {
    if (typeof body.announcementText !== 'string') {
      errors.push('Texte du bandeau invalide.');
    } else if (body.announcementText.trim().length > 280) {
      errors.push('Le texte du bandeau ne peut pas dépasser 280 caractères.');
    } else {
      updates.push(['announcement_text', body.announcementText.trim()]);
    }
  }
  if (body.announcementLevel !== undefined) {
    const level = body.announcementLevel as AnnouncementLevel;
    if (!['info', 'warning', 'success'].includes(level)) {
      errors.push('Niveau du bandeau invalide.');
    } else {
      updates.push(['announcement_level', level]);
    }
  }
  if (body.positionDurations !== undefined) {
    const durationError = validatePositionDurations(body.positionDurations);
    if (durationError) {
      errors.push(durationError);
    } else {
      const sorted = Array.from(new Set(body.positionDurations as number[])).sort((a, b) => a - b);
      updates.push(['position_durations', sorted.join(',')]);
    }
  }
  if (body.marginDurations !== undefined) {
    const durationError = validatePositionDurations(body.marginDurations);
    if (durationError) {
      errors.push(durationError.replace('durée', 'durée Margin'));
    } else {
      const sorted = Array.from(new Set(body.marginDurations as number[])).sort((a, b) => a - b);
      updates.push(['margin_durations', sorted.join(',')]);
    }
  }
  if (body.minTradeMga !== undefined) {
    const error = validateMinTradeMga(body.minTradeMga);
    if (error) errors.push(error);
    else updates.push(['min_trade_mga', String(body.minTradeMga)]);
  }
  if (body.minBaseMicro !== undefined) {
    const error = validateMinBaseMicro(body.minBaseMicro);
    if (error) errors.push(error);
    else updates.push(['min_base_micro', String(body.minBaseMicro)]);
  }
  if (body.disabledPairs !== undefined) {
    const error = validateDisabledPairs(body.disabledPairs);
    if (error) {
      errors.push(error);
    } else {
      const normalized = Array.from(
        new Set((body.disabledPairs as string[]).map((pair) => normalizePairKey(pair)!).filter(Boolean)),
      ).sort();
      updates.push(['disabled_pairs', normalized.join(',')]);
    }
  }
  if (body.maxLeverage !== undefined) {
    const error = validateMaxLeverage(body.maxLeverage);
    if (error) errors.push(error);
    else updates.push(['max_leverage', String(body.maxLeverage)]);
  }
  if (body.pairMinMga !== undefined) {
    const error = validatePairMinMga(body.pairMinMga);
    if (error) {
      errors.push(error);
    } else {
      const normalized: Record<string, number> = {};
      for (const [pair, value] of Object.entries(body.pairMinMga as Record<string, number>)) {
        const key = normalizePairKey(pair);
        if (key) normalized[key] = value;
      }
      updates.push(['pair_min_mga', JSON.stringify(normalized)]);
    }
  }
  if (errors.length) return Response.json({ error: errors[0] }, { status: 400 });

  if (updates.length) {
    await env.DB.batch(
      updates.map(([key, value]) =>
        env.DB.prepare(
          `INSERT INTO platform_settings (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        ).bind(key, value),
      ),
    );
  }
  return Response.json(
    { site: await getSiteSettings() },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
