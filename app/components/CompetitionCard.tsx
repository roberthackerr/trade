'use client';

import { useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH } from '../lib/fx';
import type { CompetitionStatus, SiteSettings } from '../lib/site-shared';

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

export default function CompetitionCard() {
  const { t, language } = useLanguage();
  const [site, setSite] = useState<SiteSettings | null>(null);

  useEffect(() => {
    let active = true;
    const load = () => {
      fetch(`${API_BASE_PATH}/api/site`, { cache: 'no-store' })
        .then(async (res) => (res.ok ? ((await res.json()) as { site?: SiteSettings }) : null))
        .then((data) => {
          if (active && data?.site) setSite(data.site);
        })
        .catch(() => {
          // The competition teaser is optional.
        });
    };
    load();
    window.addEventListener('arx-site-changed', load);
    return () => {
      active = false;
      window.removeEventListener('arx-site-changed', load);
    };
  }, []);

  if (!site || !site.competitionEnabled) return null;

  const status = site.competitionStatus;
  const title = site.competitionTitle.trim() || t('competitionDefaultTitle');
  const description =
    site.competitionDescription.trim() || t('competitionDefaultDesc');
  const start = formatCompetitionDate(site.competitionStartDate, language);
  const end = formatCompetitionDate(site.competitionEndDate, language);

  const rules = [t('competitionRule1'), t('competitionRule2'), t('competitionRule3')];

  return (
    <section
      aria-labelledby="competition-title"
      className="learn-comp mt-5 overflow-hidden rounded-[26px] border"
    >
      <div className="relative grid gap-6 p-5 sm:p-7 lg:grid-cols-[1.15fr_0.85fr] lg:items-center">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full"
          style={{
            background:
              'radial-gradient(circle, color-mix(in srgb, var(--accent) 22%, transparent), transparent 68%)',
          }}
        />
        <div className="relative min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="learn-comp-kicker inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em]">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {t('competitionKicker')}
            </span>
            <span className={`learn-comp-status ${STATUS_TONE[status]}`}>
              {status === 'live' && <span aria-hidden className="learn-comp-pulse" />}
              {t(STATUS_KEY[status])}
            </span>
          </div>

          <h2
            id="competition-title"
            className="learn-comp-title mt-3 text-[clamp(1.25rem,2.6vw,1.75rem)] font-black leading-tight tracking-[-0.02em]"
          >
            {title}
          </h2>
          {description && (
            <p className="learn-comp-desc mt-2 max-w-xl text-[13.5px] leading-relaxed">{description}</p>
          )}

          {(start || end || site.competitionPrize.trim()) && (
            <dl className="mt-4 flex flex-wrap gap-2.5">
              {site.competitionPrize.trim() && (
                <div className="learn-comp-chip">
                  <dt>{t('competitionPrizeLabel')}</dt>
                  <dd>{site.competitionPrize.trim()}</dd>
                </div>
              )}
              {start && (
                <div className="learn-comp-chip">
                  <dt>{t('competitionStarts')}</dt>
                  <dd>{start}</dd>
                </div>
              )}
              {end && (
                <div className="learn-comp-chip">
                  <dt>{t('competitionEnds')}</dt>
                  <dd>{end}</dd>
                </div>
              )}
            </dl>
          )}

          {status === 'soon' && (
            <p className="learn-comp-note mt-4 flex items-start gap-2 text-[12.5px] leading-relaxed">
              <svg viewBox="0 0 24 24" className="mt-0.5 h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 8v4l2.5 2" strokeLinecap="round" />
              </svg>
              {t('competitionComingSoonHint')}
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <a href="/leaderboard" className="btn btn-primary btn-sm no-underline">
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {t('arenaOpen')}
            </a>
            <a href="/bot" className="btn btn-secondary btn-sm no-underline">
              {t('competitionCtaBot')}
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M5 12h13M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
            <a href="#learn-path" className="btn btn-ghost btn-sm no-underline">
              {t('competitionCtaLearn')}
            </a>
          </div>
        </div>

        <div className="relative rounded-2xl border p-4 sm:p-5 learn-comp-rules">
          <p className="learn-comp-rules-title text-[11px] font-bold uppercase tracking-[0.14em]">
            {t('competitionRulesTitle')}
          </p>
          <ul className="mt-3 space-y-2.5">
            {rules.map((rule, index) => (
              <li key={rule} className="flex items-start gap-2.5 text-[12.5px] leading-relaxed learn-comp-rule">
                <span className="learn-comp-rule-num mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-md font-mono text-[10px] font-bold">
                  {index + 1}
                </span>
                {rule}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
