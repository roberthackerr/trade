'use client';

import CompetitionCard from '../components/CompetitionCard';
import GuideSection from '../components/GuideSection';
import HelpSection from '../components/HelpSection';
import HowItWorks from '../components/HowItWorks';
import Leaderboard from '../components/Leaderboard';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';

export const dynamic = 'force-dynamic';

type QuickAction = {
  href: string;
  step: string;
  label: string;
  hint: string;
  icon: React.ReactNode;
  tone: string;
};

export default function LearnPage() {
  const { t } = useLanguage();
  const { selectedCurrency } = useMarket();

  const actions: QuickAction[] = [
    {
      href: `/chart?pair=${selectedCurrency}`,
      step: '01',
      label: t('learnPathChart'),
      hint: t('learnPathChartBody'),
      tone: 'learn-action-emerald',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
          <path d="M3 3v18h18" />
          <path d="m7 14 4-4 3 3 5-6" />
        </svg>
      ),
    },
    {
      href: '/bot',
      step: '02',
      label: t('learnPathBot'),
      hint: t('learnPathBotBody'),
      tone: 'learn-action-sky',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
          <path d="M12 8V5m-3 0h6M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z" />
          <path d="M9 13v1.5M15 13v1.5M9.5 17h5" />
        </svg>
      ),
    },
    {
      href: '/wallet',
      step: '03',
      label: t('learnPathWallet'),
      hint: t('learnPathWalletBody'),
      tone: 'learn-action-amber',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
          <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h11a2 2 0 0 1 2 2v1" />
          <rect x="3.5" y="7.5" width="17" height="11.5" rx="2.5" />
          <path d="M16 13.2h2" />
        </svg>
      ),
    },
  ];

  const stats = [
    { value: '8', label: t('guideTitle') },
    { value: '3', label: t('howTitle') },
    { value: 'Bot', label: t('leaderboardKicker') },
  ];

  return (
    <main className="mx-auto max-w-[1100px] px-4 pb-10 pt-5 sm:px-6 sm:pt-7">
      {/* Visual hero */}
      <section className="learn-hero relative overflow-hidden rounded-[26px] border shadow-xl">
        <div aria-hidden className="learn-hero-grid pointer-events-none absolute inset-0" />
        <div
          aria-hidden
          className="pointer-events-none absolute -right-12 -top-20 h-56 w-56 rounded-full border border-[color:var(--border-subtle)]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-24 -left-12 h-56 w-56 rounded-full"
          style={{
            background:
              'radial-gradient(circle, color-mix(in srgb, var(--accent) 24%, transparent), transparent 68%)',
          }}
        />
        <div className="relative p-5 sm:p-8">
          <p className="learn-hero-badge inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-semibold backdrop-blur">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            {t('learnHeroBadge')}
          </p>
          <h1 className="learn-hero-title mt-4 max-w-2xl text-[clamp(1.7rem,3.8vw,2.55rem)] font-black leading-tight tracking-[-0.025em]">
            {t('learnHeroTitle')}
          </h1>
          <p className="learn-hero-lead mt-2.5 max-w-2xl text-[14px] leading-relaxed">
            {t('learnHeroLead')}
          </p>

          <div className="mt-6 grid grid-cols-3 gap-2 sm:gap-2.5">
            {stats.map((stat) => (
              <div key={stat.label} className="learn-hero-stat rounded-2xl border px-3 py-3 backdrop-blur sm:px-4">
                <p className="learn-hero-stat-value text-[17px] font-black leading-none">{stat.value}</p>
                <p className="learn-hero-stat-label mt-1 text-[10.5px] leading-snug sm:text-[11px]">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Quick learning path */}
      <section id="learn-path" aria-labelledby="learn-path-title" className="mt-12">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="kicker">{t('learnPathSub')}</p>
            <h2
              id="learn-path-title"
              className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-2xl"
            >
              {t('learnPathTitle')}
            </h2>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          {actions.map((action) => (
            <a
              key={action.href}
              href={action.href}
              className="learn-action group relative flex flex-col rounded-2xl border p-4 no-underline transition"
            >
              <div className="flex items-center justify-between">
                <span className={`grid h-10 w-10 place-items-center rounded-xl border ${action.tone}`}>
                  {action.icon}
                </span>
                <span className="font-mono text-[11px] font-bold tracking-[0.14em] text-[color:var(--text-muted)]">
                  {action.step}
                </span>
              </div>
              <span className="mt-4 text-[14.5px] font-bold text-[color:var(--text-primary)]">
                {action.label}
              </span>
              <span className="mt-1.5 flex-1 text-[12.5px] leading-relaxed text-[color:var(--text-secondary)]">
                {action.hint}
              </span>
              <span className="mt-4 inline-flex items-center gap-1.5 text-[12px] font-semibold text-[color:var(--accent)]">
                {t('learnActionOpen')}
                <svg
                  viewBox="0 0 24 24"
                  className="h-3.5 w-3.5 transition group-hover:translate-x-0.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                >
                  <path d="M5 12h13M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </a>
          ))}
        </div>
      </section>

      <CompetitionCard />
      <Leaderboard />
      <HowItWorks />
      <GuideSection />
      <HelpSection />
    </main>
  );
}
