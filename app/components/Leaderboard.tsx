'use client';

import { useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH, formatMga } from '../lib/fx';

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

type LeaderboardPayload = {
  entries: LeaderboardEntry[];
  me: LeaderboardEntry | null;
  total: number;
  limit: number;
  updatedAt: number;
};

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

function tradesLabel(t: (key: string) => string, count: number): string {
  const key = count === 1 ? 'leaderboardTradeSingle' : 'leaderboardTradesValue';
  return t(key).replace('{count}', String(count));
}

function rankClass(rank: number): string {
  if (rank === 1) return 'lb-rank lb-rank-1';
  if (rank === 2) return 'lb-rank lb-rank-2';
  if (rank === 3) return 'lb-rank lb-rank-3';
  return 'lb-rank';
}

function TraderAvatar({ entry }: { entry: LeaderboardEntry }) {
  const initial = entry.displayName.replace(/^@/, '').trim().charAt(0).toUpperCase() || '?';
  return (
    <span className="lb-avatar">
      {entry.avatarUrl ? (
        <img src={entry.avatarUrl} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        initial
      )}
    </span>
  );
}

export default function Leaderboard() {
  const { t } = useLanguage();
  const [data, setData] = useState<LeaderboardPayload | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${API_BASE_PATH}/api/leaderboard?limit=20`, { cache: 'no-store' }),
      fetch(`${API_BASE_PATH}/api/auth/me`, { cache: 'no-store' }),
    ])
      .then(async ([boardRes, meRes]) => {
        if (!boardRes.ok) throw new Error(`HTTP ${boardRes.status}`);
        const board = (await boardRes.json()) as LeaderboardPayload;
        let signed = false;
        if (meRes.ok) {
          const me = (await meRes.json()) as { user?: unknown };
          signed = Boolean(me.user);
        }
        if (!active) return;
        setData(board);
        setSignedIn(signed);
        setError('');
      })
      .catch(() => {
        if (active) setError(t('leaderboardError'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshToken, t]);

  useEffect(() => {
    const refresh = () => setRefreshToken((value) => value + 1);
    window.addEventListener('arx-profile-changed', refresh);
    return () => window.removeEventListener('arx-profile-changed', refresh);
  }, []);

  const reload = () => {
    setError('');
    setLoading(true);
    setRefreshToken((value) => value + 1);
  };

  const entries = data?.entries ?? [];
  const me = data?.me ?? null;
  const showMeFooter = me && !entries.some((entry) => entry.isMe);
  const locale = 'fr-FR';
  const updatedLabel = data
    ? new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
        new Date(data.updatedAt * 1000),
      )
    : '';

  return (
    <section id="classement" aria-labelledby="leaderboard-title" className="mt-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="kicker">{t('leaderboardKicker')}</p>
          <h2
            id="leaderboard-title"
            className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-2xl"
          >
            {t('leaderboardTitle')}
          </h2>
          <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
            {t('leaderboardDesc')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {updatedLabel && (
            <span className="hidden text-[11px] text-[color:var(--text-muted)] sm:inline">
              {t('leaderboardUpdated').replace('{time}', updatedLabel)}
            </span>
          )}
          <button
            type="button"
            onClick={reload}
            className="btn btn-ghost btn-sm"
            aria-label={t('leaderboardRetry')}
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <a href="/leaderboard" className="btn btn-primary btn-sm no-underline">
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {t('arenaOpen')}
          </a>
          <a href="/bot" className="btn btn-secondary btn-sm no-underline">
            {t('leaderboardOpenBot')}
          </a>
        </div>
      </div>

      <div className="panel mt-4 overflow-hidden">
        <div className="lb-head hidden items-center gap-3 px-4 py-2.5 text-[10px] font-bold uppercase tracking-[0.14em] sm:grid sm:grid-cols-[3rem_minmax(0,1fr)_5.5rem_8.5rem]">
          <span>{t('leaderboardRank')}</span>
          <span>{t('leaderboardTrader')}</span>
          <span className="text-right">{t('leaderboardTrades')}</span>
          <span className="text-right">{t('leaderboardGain')}</span>
        </div>

        {loading && !data && (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((row) => (
              <div key={row} className="lb-skeleton h-12 rounded-xl" />
            ))}
            <span className="sr-only">{t('leaderboardLoading')}</span>
          </div>
        )}

        {error && !data && (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <p className="text-[13px] text-[color:var(--text-secondary)]">{error}</p>
            <button type="button" onClick={reload} className="btn btn-secondary btn-sm">
              {t('leaderboardRetry')}
            </button>
          </div>
        )}

        {data && entries.length === 0 && (
          <div className="flex flex-col items-center gap-1.5 px-4 py-10 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-muted)]">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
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
            {entries.map((entry) => (
              <li
                key={`${entry.rank}-${entry.username ?? entry.displayName}`}
                className={`lb-row grid grid-cols-[2.1rem_minmax(0,1fr)_auto] items-center gap-2.5 px-3 py-3 sm:grid-cols-[3rem_minmax(0,1fr)_5.5rem_8.5rem] sm:gap-3 sm:px-4 ${
                  entry.isMe ? 'lb-row-me' : ''
                }`}
              >
                <span className="flex items-center">
                  <span className={rankClass(entry.rank)}>{entry.rank}</span>
                </span>
                <div className="flex min-w-0 items-center gap-2.5">
                  <TraderAvatar entry={entry} />
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 truncate text-[13.5px] font-semibold text-[color:var(--text-primary)]">
                      <span className="truncate">{entry.displayName}</span>
                      {entry.isMe && <span className="lb-you">{t('leaderboardYou')}</span>}
                    </p>
                    <p className="truncate text-[11px] text-[color:var(--text-muted)]">
                      {tradesLabel(t, entry.tradesCount)}
                      {entry.openPositions > 0
                        ? ` · ${t(
                            entry.openPositions === 1
                              ? 'leaderboardOpenPositionSingle'
                              : 'leaderboardOpenPositions',
                          ).replace('{count}', String(entry.openPositions))}`
                        : ''}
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
            ))}
          </ol>
        )}

        {showMeFooter && me && (
          <div className="lb-me-footer border-t border-[color:var(--border-subtle)] px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                {t('leaderboardYourRank')}
              </p>
            </div>
            <div className="mt-2 grid grid-cols-[2.1rem_minmax(0,1fr)_auto] items-center gap-2.5 sm:grid-cols-[3rem_minmax(0,1fr)_5.5rem_8.5rem] sm:gap-3">
              <span className={rankClass(me.rank)}>{me.rank}</span>
              <div className="flex min-w-0 items-center gap-2.5">
                <TraderAvatar entry={me} />
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-semibold text-[color:var(--text-primary)]">
                    {me.displayName}
                  </p>
                  <p className="truncate text-[11px] text-[color:var(--text-muted)]">
                    {tradesLabel(t, me.tradesCount)}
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

        {data && signedIn && !me && (
          <div className="border-t border-[color:var(--border-subtle)] px-4 py-3 text-center text-[12.5px] text-[color:var(--text-secondary)]">
            {t('leaderboardUnranked')}
          </div>
        )}
      </div>
    </section>
  );
}
