'use client';

export const dynamic = 'force-dynamic';

import SettingsPanel from '../components/SettingsPanel';
import { useLanguage } from '../contexts/LanguageContext';

export default function SettingsPage() {
  const { t } = useLanguage();
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em]"
            style={{
              borderColor: 'color-mix(in srgb, var(--accent) 28%, transparent)',
              background: 'var(--accent-soft)',
              color: 'var(--accent)',
            }}
          >
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
            {t('settingsHeaderBadge')}
          </span>
          <h1 className="mt-2 text-[24px] font-bold tracking-[-0.02em] text-[color:var(--text-primary)] sm:text-[28px]">
            {t('settingsTitle')}
          </h1>
          <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
            {t('settingsSub')}
          </p>
        </div>
        <a
          href="/"
          className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3 py-2 text-[12px] font-semibold text-[color:var(--text-secondary)] no-underline transition hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]"
        >
          ← {t('navHome')}
        </a>
      </div>
      <SettingsPanel />
    </main>
  );
}
