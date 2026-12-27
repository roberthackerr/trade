'use client';

import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH, formatMga } from '../lib/fx';
import type { CompetitionStatus, SiteSettings } from '../lib/site-shared';

type LeaderboardEntry = {
  rank: number;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  realizedPnlMga: number;
  tradesCount: number;
  spotTradesCount: number;
  leverageTradesCount: number;
  openPositions: number;
  isMe: boolean;
};

type LeaderboardSummary = {
  traders: number;
  totalTrades: number;
  totalPnlMga: number;
  profitableTraders: number;
  openPositions: number;
  topGainMga: number;
};

type LeaderboardPayload = {
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | null;
  total: number;
  limit: number;
  summary?: LeaderboardSummary;
  updatedAt: number;
};

type Movement = { delta: number; isNew: boolean };

type CountdownState =
  | { mode: 'countdown'; target: number; labelKey: string }
  | { mode: 'ended' }
  | { mode: 'status' };

const POLL_MS = 10_000;

const STATUS_KEY: Record<CompetitionStatus, string> = {
  soon: 'competitionStatusSoon',
  open: 'competitionStatusOpen',
  live: 'competitionStatusLive',
  ended: 'competitionStatusEnded',
};

const STATUS_TONE: Record<CompetitionStatus, string> = {
  soon: 'learn-comp-status-soon',
  open: 'learn-comp-status-open',
  live: 'learn-comp-status-live',
  ended: 'learn-comp-status-ended',
};

function entryKey(entry: LeaderboardEntry): string {
  return entry.username ?? entry.displayName;
}

function formatGain(value: number): string {
  const abs = formatMga(Math.abs(value));
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${abs} Ar`;
}

function gainColor(value: number): string {
  if (value > 0) return 'var(--positive)';
  if (value < 0) return 'var(--negative)';
  return 'var(--text-secondary)';
}

function formatCompetitionDate(iso: string, language: string): string {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  const locale = language === 'en' ? 'en-US' : 'fr-FR';
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function parseDateBoundary(iso: string, endOfDay: boolean): number | null {
  if (!iso) return null;
  const date = new Date(`${iso}T${endOfDay ? '23:59:59' : '00:00:00'}`);
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

function resolveCountdown(site: SiteSettings | null, nowMs: number | null): CountdownState | null {
  if (!site || !site.competitionEnabled) return null;
  if (site.competitionStatus === 'ended') return { mode: 'ended' };
  const start = parseDateBoundary(site.competitionStartDate, false);
  const end = parseDateBoundary(site.competitionEndDate, true);
  if (end !== null && nowMs !== null && nowMs >= end) return { mode: 'ended' };
  if (
    (site.competitionStatus === 'soon' || site.competitionStatus === 'open') &&
    start !== null &&
    (nowMs === null || nowMs < start)
  ) {
    return { mode: 'countdown', target: start, labelKey: 'arenaCountdownLaunch' };
  }
  if (
    (site.competitionStatus === 'open' || site.competitionStatus === 'live') &&
    end !== null &&
    (nowMs === null || nowMs < end)
  ) {
    return { mode: 'countdown', target: end, labelKey: 'arenaCountdownEnd' };
  }
  return { mode: 'status' };
}

function countdownParts(target: number, nowMs: number | null) {
  if (nowMs === null) {
    return [
      { value: '--', labelKey: 'arenaCountdownDays' },
      { value: '--', labelKey: 'arenaCountdownHours' },
      { value: '--', labelKey: 'arenaCountdownMinutes' },
      { value: '--', labelKey: 'arenaCountdownSeconds' },
    ];
  }
  const totalSeconds = Math.max(0, Math.floor((target - nowMs) / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [
    { value: String(days).padStart(2, '0'), labelKey: 'arenaCountdownDays' },
    { value: String(hours).padStart(2, '0'), labelKey: 'arenaCountdownHours' },
    { value: String(minutes).padStart(2, '0'), labelKey: 'arenaCountdownMinutes' },
    { value: String(seconds).padStart(2, '0'), labelKey: 'arenaCountdownSeconds' },
  ];
}

function initialOf(displayName: string): string {
  return displayName.replace(/^@/, '').trim().charAt(0).toUpperCase() || '?';
}

function TrophyIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
      <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
    </svg>
  );
}

function CrownIcon({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M3 8.5 7.5 12 12 5l4.5 7L21 8.5 19 18H5L3 8.5Zm3.2 11.2h11.6v1.3H6.2v-1.3Z" />
    </svg>
  );
}

function RefreshIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`h-4 w-4 ${spinning ? 'arena-spin' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6" />
    </svg>
  );
}

function MovementBadge({
  movement,
  t,
  tf,
}: {
  movement: Movement | undefined;
  t: (key: string) => string;
  tf: (key: string, vars: Record<string, string | number>) => string;
}) {
  if (!movement) return null;
  if (movement.isNew) {
    return <span className="arena-move arena-move-new">{t('arenaRankNew')}</span>;
  }
  if (movement.delta > 0) {
    return (
      <span
        className="arena-move arena-move-up"
        aria-label={tf('arenaRankUp', { count: movement.delta })}
        title={tf('arenaRankUp', { count: movement.delta })}
      >
        ↑{movement.delta}
      </span>
    );
  }
  if (movement.delta < 0) {
    const count = Math.abs(movement.delta);
    return (
      <span
        className="arena-move arena-move-down"
        aria-label={tf('arenaRankDown', { count })}
        title={tf('arenaRankDown', { count })}
      >
        ↓{count}
      </span>
    );
  }
  return null;
}

function TraderAvatar({
  entry,
  className,
}: {
  entry: LeaderboardEntry;
  className?: string;
}) {
  return (
    <span className={`arena-avatar ${className ?? ''}`}>
      {entry.avatarUrl ? (
        <img src={entry.avatarUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        initialOf(entry.displayName)
      )}
    </span>
  );
}

export default function ArenaPage() {
  const { t, tf, language } = useLanguage();
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [board, setBoard] = useState<LeaderboardPayload | null>(null);
  const [movements, setMovements] = useState<Record<string, Movement>>({});
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const [nowMs, setNowMs] = useState<number | null>(null);
  const previousRanksRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const first = window.setTimeout(tick, 0);
    const id = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const [boardRes, meRes, siteRes] = await Promise.all([
          fetch(`${API_BASE_PATH}/api/leaderboard?limit=50`, { cache: 'no-store' }),
          fetch(`${API_BASE_PATH}/api/auth/me`, { cache: 'no-store' }),
          fetch(`${API_BASE_PATH}/api/site`, { cache: 'no-store' }),
        ]);
        if (!boardRes.ok) throw new Error(`HTTP ${boardRes.status}`);
        const payload = (await boardRes.json()) as LeaderboardPayload;
        let signed = false;
        if (meRes.ok) {
          const me = (await meRes.json()) as { user?: unknown };
          signed = Boolean(me.user);
        }
        let sitePayload: SiteSettings | null = null;
        if (siteRes.ok) {
          const siteData = (await siteRes.json()) as { site?: SiteSettings };
          sitePayload = siteData.site ?? null;
        }
        if (!active) return;

        const previous = previousRanksRef.current;
        const nextRanks = new Map<string, number>();
        const nextMovements: Record<string, Movement> = {};
        for (const entry of payload.entries ?? []) {
          const key = entryKey(entry);
          nextRanks.set(key, entry.rank);
          if (previous.size > 0) {
            const previousRank = previous.get(key);
            if (previousRank === undefined) {
              nextMovements[key] = { delta: 0, isNew: true };
            } else if (previousRank !== entry.rank) {
              nextMovements[key] = { delta: previousRank - entry.rank, isNew: false };
            }
          }
        }
        previousRanksRef.current = nextRanks;

        setBoard(payload);
        setMovements(nextMovements);
        setSignedIn(signed);
        if (sitePayload) setSite(sitePayload);
        setError('');
      } catch {
        if (active) setError(t('leaderboardError'));
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    };

    void load();
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const onProfile = () => void load();
    const onSite = () => void load();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('arx-profile-changed', onProfile);
    window.addEventListener('arx-site-changed', onSite);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('arx-profile-changed', onProfile);
      window.removeEventListener('arx-site-changed', onSite);
    };
  }, [refreshToken, t]);

  const refresh = () => {
    setRefreshing(true);
    setRefreshToken((value) => value + 1);
  };

  const entries = board?.entries ?? [];
  const top3 = entries.slice(0, 3);
  const me = board?.me ?? null;
  const showMeFooter = Boolean(me) && !entries.some((entry) => entry.isMe);
  const summary = board?.summary;
  const locale = language === 'en' ? 'en-US' : 'fr-FR';
  const updatedLabel = board
    ? new Intl.DateTimeFormat(locale, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date(board.updatedAt * 1000))
    : '';

  const stats = [
    {
      label: t('arenaStatTraders'),
      value: summary ? formatMga(summary.traders) : '—',
    },
    {
      label: t('arenaStatTrades'),
      value: summary ? formatMga(summary.totalTrades) : '—',
    },
    {
      label: t('arenaStatProfitable'),
      value: summary ? formatMga(summary.profitableTraders) : '—',
    },
    {
      label: t('arenaStatTopGain'),
      value: summary ? formatGain(summary.topGainMga) : '—',
      tone: summary ? gainColor(summary.topGainMga) : undefined,
    },
  ];

  const status = site?.competitionStatus ?? 'soon';
  const competitionTitle = site?.competitionTitle.trim() || t('competitionDefaultTitle');
  const competitionDescription =
    site?.competitionDescription.trim() || t('competitionDefaultDesc');
  const competitionPrize = site?.competitionPrize.trim() ?? '';
  const startLabel = formatCompetitionDate(site?.competitionStartDate ?? '', language);
  const endLabel = formatCompetitionDate(site?.competitionEndDate ?? '', language);
  const countdown = resolveCountdown(site, nowMs);
  const countdownItems = countdown?.mode === 'countdown' ? countdownParts(countdown.target, nowMs) : [];
  const rules = [t('competitionRule1'), t('competitionRule2'), t('competitionRule3')];

  return (
    <main className="mx-auto max-w-[1120px] px-4 pb-12 pt-5 sm:px-6 sm:pt-7">
      {/* Hero */}
      <section className="arena-hero relative overflow-hidden rounded-[28px] border">
        <div aria-hidden className="arena-hero-grid pointer-events-none absolute inset-0" />
        <div aria-hidden className="arena-orb arena-orb-a" />
        <div aria-hidden className="arena-orb arena-orb-b" />
        <div aria-hidden className="arena-orb arena-orb-c" />
        <div className="relative p-5 sm:p-8 lg:p-10">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="arena-kicker">
              <TrophyIcon className="h-4 w-4" />
              {t('arenaBadge')}
            </span>
            <div className="flex items-center gap-2">
              <span className="arena-live-pill">
                <span className="arena-live-dot" />
                {t('arenaLive')}
              </span>
              <button
                type="button"
                onClick={refresh}
                className="arena-refresh-btn"
                aria-label={t('arenaRefresh')}
                title={t('arenaRefresh')}
              >
                <RefreshIcon spinning={refreshing} />
              </button>
            </div>
          </div>

          <div className="mt-6 max-w-3xl">
            <h1 className="arena-title">{t('arenaTitle')}</h1>
            <p className="arena-lead mt-3">{t('arenaLead')}</p>
            <p className="arena-hero-meta mt-3 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <span className="arena-live-dot" />
                {tf('arenaAutoRefresh', { seconds: POLL_MS / 1000 })}
              </span>
              {updatedLabel && <span aria-live="polite">· {tf('arenaUpdated', { time: updatedLabel })}</span>}
            </p>
          </div>

          <div className="mt-7 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {stats.map((stat) => (
              <div key={stat.label} className="arena-stat">
                <p className="arena-stat-value" style={stat.tone ? { color: stat.tone } : undefined}>
                  {stat.value}
                </p>
                <p className="arena-stat-label mt-1.5">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {site?.competitionEnabled && (
        <section className="arena-comp mt-5 overflow-hidden rounded-[26px]" aria-labelledby="arena-comp-title">
          <div aria-hidden className="arena-comp-glow pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full" />
          <div className="relative grid gap-6 p-5 sm:p-7 lg:grid-cols-[1.12fr_0.88fr] lg:items-center">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="learn-comp-kicker inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em]">
                  <TrophyIcon className="h-3.5 w-3.5" />
                  {t('competitionKicker')}
                </span>
                <span className={`learn-comp-status ${STATUS_TONE[status]}`}>
                  {status === 'live' && <span aria-hidden className="learn-comp-pulse" />}
                  {t(STATUS_KEY[status])}
                </span>
              </div>

              <h2
                id="arena-comp-title"
                className="mt-3 text-[clamp(1.35rem,2.8vw,1.95rem)] font-black leading-tight tracking-[-0.02em] text-[color:var(--text-primary)]"
              >
                {competitionTitle}
              </h2>
              <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-[color:var(--text-secondary)]">
                {competitionDescription}
              </p>

              {competitionPrize && (
                <div className="arena-prize mt-4">
                  <p className="arena-prize-label">
                    <TrophyIcon className="h-3.5 w-3.5" />
                    {t('competitionPrizeLabel')}
                  </p>
                  <p className="arena-prize-value">{competitionPrize}</p>
                </div>
              )}

              {countdown?.mode === 'countdown' && (
                <div className="mt-4">
                  <p className="arena-countdown-label">
                    <span className="arena-live-dot" />
                    {t(countdown.labelKey)}
                  </p>
                  <div className="arena-countdown">
                    {countdownItems.map((item) => (
                      <div key={item.labelKey} className="arena-count">
                        <p className="arena-count-num">{item.value}</p>
                        <p className="arena-count-label">{t(item.labelKey)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {countdown?.mode === 'ended' && (
                <p className="arena-ended-note mt-4">{t('arenaEnded')}</p>
              )}

              {status === 'soon' && countdown?.mode === 'status' && (
                <p className="mt-4 flex items-start gap-2 text-[12.5px] leading-relaxed text-[color:var(--text-secondary)]">
                  <svg viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 8v4l2.5 2" strokeLinecap="round" />
                  </svg>
                  {t('competitionComingSoonHint')}
                </p>
              )}

              {(startLabel || endLabel) && (
                <dl className="mt-4 flex flex-wrap gap-2.5">
                  {startLabel && (
                    <div className="learn-comp-chip">
                      <dt>{t('competitionStarts')}</dt>
                      <dd>{startLabel}</dd>
                    </div>
                  )}
                  {endLabel && (
                    <div className="learn-comp-chip">
                      <dt>{t('competitionEnds')}</dt>
                      <dd>{endLabel}</dd>
                    </div>
                  )}
                </dl>
              )}
            </div>

            <div className="learn-comp-rules relative rounded-2xl border p-4 sm:p-5">
              <p className="learn-comp-rules-title text-[11px] font-bold uppercase tracking-[0.14em]">
                {t('competitionRulesTitle')}
              </p>
              <ul className="mt-3 space-y-2.5">
                {rules.map((rule, index) => (
                  <li key={rule} className="learn-comp-rule flex items-start gap-2.5 text-[12.5px] leading-relaxed">
                    <span className="learn-comp-rule-num mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md font-mono text-[10px] font-bold">
                      {index + 1}
                    </span>
                    {rule}
                  </li>
                ))}
              </ul>
              <div className="mt-5 flex flex-wrap gap-2">
                <a href="/bot" className="btn btn-primary btn-sm no-underline">
                  {t('competitionCtaBot')}
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
                    <path d="M5 12h13M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
                <a href="/learn" className="btn btn-secondary btn-sm no-underline">
                  {t('arenaBackLearn')}
                </a>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Podium */}
      <section id="podium" className="mt-11" aria-labelledby="arena-podium-title">
        <div>
          <p className="kicker">TOP 3</p>
          <h2
            id="arena-podium-title"
            className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-2xl"
          >
            {t('arenaPodiumTitle')}
          </h2>
          <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
            {t('arenaPodiumSub')}
          </p>
        </div>

        {loading && !board ? (
          <div className="arena-podium-grid mt-5">
            {[1, 2, 3].map((item) => (
              <div key={item} className="arena-podium-skeleton lb-skeleton" />
            ))}
          </div>
        ) : top3.length > 0 ? (
          <div className="arena-podium-grid mt-5" data-count={top3.length}>
            {top3.map((entry) => {
              const key = entryKey(entry);
              const orderClass =
                entry.rank === 1
                  ? 'order-1 sm:order-2 sm:-mt-3'
                  : entry.rank === 2
                    ? 'order-2 sm:order-1'
                    : 'order-3';
              return (
                <article
                  key={key}
                  className={`arena-podium-card arena-podium-${entry.rank} ${orderClass} ${
                    entry.isMe ? 'arena-podium-me' : ''
                  }`}
                >
                  <div className="arena-podium-top">
                    {entry.rank === 1 ? (
                      <span className="arena-podium-crown" aria-hidden>
                        <CrownIcon className="h-5 w-5" />
                      </span>
                    ) : (
                      <span className="arena-podium-medal" aria-hidden>
                        {entry.rank === 2 ? 'II' : 'III'}
                      </span>
                    )}
                    <span className="arena-podium-rank">#{entry.rank}</span>
                    <MovementBadge movement={movements[key]} t={t} tf={tf} />
                  </div>

                  <TraderAvatar entry={entry} className="arena-podium-avatar" />
                  <p className="arena-podium-name" title={entry.displayName}>
                    {entry.displayName}
                  </p>
                  {entry.isMe && <span className="lb-you mt-1">{t('leaderboardYou')}</span>}
                  <p className="arena-podium-gain" style={{ color: gainColor(entry.realizedPnlMga) }}>
                    {formatGain(entry.realizedPnlMga)}
                  </p>
                  <p className="arena-podium-meta">
                    {tf(entry.tradesCount === 1 ? 'leaderboardTradeSingle' : 'leaderboardTradesValue', {
                      count: entry.tradesCount,
                    })}
                    <br />
                    {entry.spotTradesCount} {t('arenaSpot')} · {entry.leverageTradesCount}{' '}
                    {t('arenaMargin')}
                  </p>
                  {entry.openPositions > 0 && (
                    <span className="arena-open-pill">
                      {tf(
                        entry.openPositions === 1
                          ? 'leaderboardOpenPositionSingle'
                          : 'leaderboardOpenPositions',
                        { count: entry.openPositions },
                      )}
                    </span>
                  )}
                </article>
              );
            })}
          </div>
        ) : null}
      </section>

      {/* Full ranking */}
      <section id="classement" className="mt-11" aria-labelledby="arena-ranking-title">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="kicker">{t('leaderboardKicker')}</p>
            <h2
              id="arena-ranking-title"
              className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-2xl"
            >
              {t('arenaRankingTitle')}
            </h2>
            <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
              {t('arenaRankingSub')}
            </p>
          </div>
          <span className="hidden text-[11px] text-[color:var(--text-muted)] sm:inline">
            {t('arenaAutoRefresh').replace('{seconds}', String(POLL_MS / 1000))}
          </span>
        </div>

        <div className="arena-board-panel mt-4">
          <div className="arena-board-head hidden items-center gap-3 px-5 py-2.5 text-[10px] font-bold uppercase tracking-[0.14em] sm:grid sm:grid-cols-[3.2rem_minmax(0,1fr)_5.5rem_8.5rem]">
            <span>{t('leaderboardRank')}</span>
            <span>{t('leaderboardTrader')}</span>
            <span className="text-right">{t('leaderboardTrades')}</span>
            <span className="text-right">{t('leaderboardGain')}</span>
          </div>

          {loading && !board && (
            <div className="space-y-2 p-4">
              {[0, 1, 2, 3, 4].map((row) => (
                <div key={row} className="lb-skeleton h-12 rounded-xl" />
              ))}
              <span className="sr-only">{t('leaderboardLoading')}</span>
            </div>
          )}

          {error && !board && (
            <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
              <p className="text-[13px] text-[color:var(--text-secondary)]">{error}</p>
              <button type="button" onClick={refresh} className="btn btn-secondary btn-sm">
                {t('leaderboardRetry')}
              </button>
            </div>
          )}

          {board && entries.length === 0 && (
            <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
              <span className="grid h-11 w-11 place-items-center rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-muted)]">
                <TrophyIcon className="h-5 w-5" />
              </span>
              <p className="mt-1 text-[14px] font-semibold text-[color:var(--text-primary)]">
                {t('leaderboardEmptyTitle')}
              </p>
              <p className="max-w-sm text-[12.5px] text-[color:var(--text-secondary)]">
                {t('leaderboardEmptyBody')}
              </p>
            </div>
          )}

          {entries.length > 0 && (
            <ol className="divide-y divide-[color:var(--border-subtle)]">
              {entries.map((entry) => {
                const key = entryKey(entry);
                return (
                  <li
                    key={`${entry.rank}-${key}`}
                    className={`arena-row grid grid-cols-[2.3rem_minmax(0,1fr)_auto] items-center gap-2.5 px-3 py-3 sm:grid-cols-[3.2rem_minmax(0,1fr)_5.5rem_8.5rem] sm:gap-3 sm:px-5 ${
                      entry.isMe ? 'arena-row-me' : ''
                    } ${entry.rank <= 3 ? `arena-row-top arena-row-top-${entry.rank}` : ''}`}
                  >
                    <span className={`arena-rank-pill ${entry.rank <= 3 ? `arena-rank-pill-${entry.rank}` : ''}`}>
                      {entry.rank}
                    </span>
                    <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                      <TraderAvatar entry={entry} className={entry.rank <= 3 ? 'arena-avatar-top' : ''} />
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 truncate text-[13.5px] font-semibold text-[color:var(--text-primary)]">
                          <span className="truncate">{entry.displayName}</span>
                          {entry.isMe && <span className="lb-you">{t('leaderboardYou')}</span>}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-[color:var(--text-muted)]">
                          <span>
                            {tf(
                              entry.tradesCount === 1 ? 'leaderboardTradeSingle' : 'leaderboardTradesValue',
                              { count: entry.tradesCount },
                            )}
                          </span>
                          {entry.openPositions > 0 && (
                            <span>
                              ·{' '}
                              {tf(
                                entry.openPositions === 1
                                  ? 'leaderboardOpenPositionSingle'
                                  : 'leaderboardOpenPositions',
                                { count: entry.openPositions },
                              )}
                            </span>
                          )}
                          <MovementBadge movement={movements[key]} t={t} tf={tf} />
                        </p>
                      </div>
                    </div>
                    <span className="hidden text-right font-mono text-[12.5px] text-[color:var(--text-secondary)] sm:block">
                      {entry.tradesCount}
                    </span>
                    <span
                      className="num text-right font-mono text-[13.5px] font-bold"
                      style={{ color: gainColor(entry.realizedPnlMga) }}
                    >
                      {formatGain(entry.realizedPnlMga)}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          {showMeFooter && me && (
            <div className="lb-me-footer border-t border-[color:var(--border-subtle)] px-4 py-3 sm:px-5">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                {t('leaderboardYourRank')}
              </p>
              <div className="mt-2 grid grid-cols-[2.3rem_minmax(0,1fr)_auto] items-center gap-2.5 sm:grid-cols-[3.2rem_minmax(0,1fr)_5.5rem_8.5rem] sm:gap-3">
                <span className="arena-rank-pill">{me.rank}</span>
                <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                  <TraderAvatar entry={me} />
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-[color:var(--text-primary)]">
                      {me.displayName}
                    </p>
                    <p className="truncate text-[11px] text-[color:var(--text-muted)]">
                      {tf(me.tradesCount === 1 ? 'leaderboardTradeSingle' : 'leaderboardTradesValue', {
                        count: me.tradesCount,
                      })}
                    </p>
                  </div>
                </div>
                <span className="hidden text-right font-mono text-[12.5px] text-[color:var(--text-secondary)] sm:block">
                  {me.tradesCount}
                </span>
                <span
                  className="num text-right font-mono text-[13.5px] font-bold"
                  style={{ color: gainColor(me.realizedPnlMga) }}
                >
                  {formatGain(me.realizedPnlMga)}
                </span>
              </div>
            </div>
          )}

          {board && signedIn && !me && (
            <div className="border-t border-[color:var(--border-subtle)] px-4 py-3 text-center text-[12.5px] text-[color:var(--text-secondary)]">
              {t('leaderboardUnranked')}
            </div>
          )}
        </div>

        <div className="mt-6 flex justify-center">
          <a href="/learn" className="btn btn-ghost btn-sm no-underline">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M19 12H5M11 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {t('arenaBackLearn')}
          </a>
        </div>
      </section>
    </main>
  );
}
