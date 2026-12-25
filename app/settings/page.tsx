'use client';

export const dynamic = 'force-dynamic';

import SettingsPanel from '../components/SettingsPanel';
import { useLanguage } from '../contexts/LanguageContext';

export default function SettingsPage() {
  const { t } = useLanguage();
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-[color:var(--text-primary)]">
            {t('settingsTitle')}
          </h1>
          <p className="mt-1 text-[12px] text-[color:var(--text-muted)]">{t('settingsSub')}</p>
        </div>
        <a href="/" className="text-[12px] font-medium text-[color:var(--text-secondary)] no-underline transition hover:text-[color:var(--text-primary)]">
          ← {t('navHome')}
        </a>
      </div>
      <SettingsPanel />
    </main>
  );
}
