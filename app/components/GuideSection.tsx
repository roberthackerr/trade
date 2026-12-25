'use client';

import { useLanguage } from '../contexts/LanguageContext';

export default function GuideSection() {
  const { t } = useLanguage();

  const sections = [
    { title: t('guideS1Title'), body: t('guideS1Body') },
    { title: t('guideS2Title'), body: t('guideS2Body') },
    { title: t('guideS3Title'), body: t('guideS3Body') },
    { title: t('guideS4Title'), body: t('guideS4Body') },
    { title: t('guideS5Title'), body: t('guideS5Body') },
    { title: t('guideS6Title'), body: t('guideS6Body') },
    { title: t('guideS7Title'), body: t('guideS7Body') },
    { title: t('guideS8Title'), body: t('guideS8Body') },
  ];

  return (
    <section aria-labelledby="guide-title" className="mt-12">
      <p className="kicker">{t('guideSub')}</p>
      <h2
        id="guide-title"
        className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-2xl"
      >
        {t('guideTitle')}
      </h2>

      <div className="mt-5 space-y-2">
        {sections.map((section, index) => (
          <details
            key={section.title}
            className="group panel-flat overflow-hidden"
            open={index === 0}
          >
            <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 text-[13.5px] font-semibold text-[color:var(--text-primary)] transition hover:bg-[color:var(--bg-elevated)] [&::-webkit-details-marker]:hidden">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] font-mono text-[11px] font-bold text-[color:var(--accent)]">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1">{section.title}</span>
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
              {section.body}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
