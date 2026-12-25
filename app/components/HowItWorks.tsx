'use client';

import { useLanguage } from '../contexts/LanguageContext';

interface Step {
  title: string;
  body: string;
  icon: React.ReactNode;
}

export default function HowItWorks() {
  const { t } = useLanguage();

  const steps: Step[] = [
    {
      title: t('step1Title'),
      body: t('step1Body'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5">
          <path d="M4 7h16M4 12h10M4 17h7" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      title: t('step2Title'),
      body: t('step2Body'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5">
          <path d="M4 17 9.5 11.5 13 15l7-8" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M15 7h5v5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
    },
    {
      title: t('step3Title'),
      body: t('step3Body'),
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-5 w-5">
          <rect x="3" y="6" width="18" height="13" rx="3" />
          <path d="M3 10h18M16 14.5h2" strokeLinecap="round" />
        </svg>
      ),
    },
  ];

  return (
    <section aria-labelledby="how-title" className="mt-12">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="kicker">{t('howSub')}</p>
          <h2 id="how-title" className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-2xl">
            {t('howTitle')}
          </h2>
        </div>
        <a
          href="/convert"
          className="btn btn-ghost btn-sm w-fit no-underline"
        >
          {t('heroPrimary')}
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M5 12h13M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      </div>

      <ol className="mt-5 grid gap-3 sm:grid-cols-3">
        {steps.map((step, index) => (
          <li key={step.title} className="panel relative p-5">
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 place-items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--accent)]">
                {step.icon}
              </span>
              <span className="num font-mono text-[11px] font-semibold tracking-[0.14em] text-[color:var(--text-muted)]">
                {t('stepLabel').toUpperCase()} {index + 1}
              </span>
            </div>
            <h3 className="mt-4 text-[15px] font-semibold text-[color:var(--text-primary)]">
              {step.title}
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
              {step.body}
            </p>
            {index < steps.length - 1 && (
              <span
                aria-hidden
                className="absolute -right-3 top-1/2 hidden -translate-y-1/2 text-[color:var(--text-muted)] sm:block"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
