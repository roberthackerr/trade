'use client';

import { useLanguage } from '../contexts/LanguageContext';

export default function HelpSection() {
  const { t } = useLanguage();

  const faqs = [
    { q: t('faq1q'), a: t('faq1a') },
    { q: t('faq2q'), a: t('faq2a') },
    { q: t('faq3q'), a: t('faq3a') },
    { q: t('faq4q'), a: t('faq4a') },
    { q: t('faq5q'), a: t('faq5a') },
  ];

  return (
    <section id="aide" aria-labelledby="help-title" className="mt-12 grid gap-6 lg:grid-cols-[0.85fr_1.15fr]">
      <div>
        <p className="kicker">{t('helpSub')}</p>
        <h2 id="help-title" className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-2xl">
          {t('helpTitle')}
        </h2>
        <p className="mt-3 max-w-sm text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
          {t('helpNote')}
        </p>
        <a href="/wallet" className="btn btn-secondary btn-sm mt-4 no-underline">
          {t('navWallet')}
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M5 12h13M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      </div>

      <div className="space-y-2">
        {faqs.map((faq) => (
          <details key={faq.q} className="group panel-flat overflow-hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3.5 text-[13px] font-medium text-[color:var(--text-primary)] transition hover:bg-[color:var(--bg-elevated)] [&::-webkit-details-marker]:hidden">
              <span>{faq.q}</span>
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4 shrink-0 text-[color:var(--text-muted)] transition-transform group-open:rotate-45"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M12 5v14M5 12h14" strokeLinecap="round" />
              </svg>
            </summary>
            <p className="border-t border-[color:var(--border-subtle)] px-4 py-3.5 text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
              {faq.a}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
