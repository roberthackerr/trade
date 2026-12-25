'use client';

export const dynamic = 'force-dynamic';

import GuideSection from '../components/GuideSection';
import HelpSection from '../components/HelpSection';
import HowItWorks from '../components/HowItWorks';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';

type QuickAction = {
  href: string;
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
      label: t('navChart'),
      hint: t('heroPrimary'),
      tone: 'bg-emerald-400/15 text-emerald-300 border-emerald-300/25',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
          <path d="M3 3v18h18" />
          <path d="m7 14 4-4 3 3 5-6" />
        </svg>
      ),
    },
    {
      href: '/bot',
      label: t('navBot'),
      hint: t('jStep2Body'),
      tone: 'bg-sky-400/15 text-sky-300 border-sky-300/25',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
          <path d="M12 8V5m-3 0h6M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z" />
          <path d="M9 13v1.5M15 13v1.5M9.5 17h5" />
        </svg>
      ),
    },
    {
      href: '/wallet',
      label: t('navWallet'),
      hint: t('jStep4Body'),
      tone: 'bg-amber-400/15 text-amber-300 border-amber-300/25',
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
          <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h11a2 2 0 0 1 2 2v1" />
          <rect x="3.5" y="7.5" width="17" height="11.5" rx="2.5" />
          <path d="M16 13.2h2" />
        </svg>
      ),
    },
  ];

  return (
    <main className="mx-auto max-w-[1100px] px-4 pb-10 pt-5 sm:px-6 sm:pt-7">
      {/* Visual hero */}
      <section
        className="relative overflow-hidden rounded-[26px] border border-white/10 text-white shadow-xl"
        style={{
          background:
            'radial-gradient(85% 130% at 100% 0%, rgba(56,189,248,0.22), transparent 55%), radial-gradient(70% 110% at 0% 100%, rgba(52,211,153,0.18), transparent 55%), linear-gradient(135deg,#0b1917 0%,#101319 60%,#0c1420 100%)',
        }}
      >
        <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 h-52 w-52 rounded-full border border-white/10" />
        <div className="relative p-6 sm:p-8">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1 text-[11px] font-semibold text-white/80 backdrop-blur">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
            {t('navLearn')}
          </p>
          <h1 className="mt-4 max-w-2xl text-[clamp(1.6rem,3.6vw,2.4rem)] font-black leading-tight tracking-[-0.02em]">
            <span className="bg-[linear-gradient(92deg,#ffffff_25%,#a7f3d0_60%,#7dd3fc_100%)] bg-clip-text text-transparent">
              {t('helpTitle')}
            </span>
          </h1>
          <p className="mt-2 max-w-xl text-[14px] leading-relaxed text-white/65">
            {t('howSub')}
          </p>

          <div className="mt-6 grid gap-2.5 sm:grid-cols-3">
            {actions.map((action) => (
              <a
                key={action.href}
                href={action.href}
                className="group flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.06] p-3.5 no-underline backdrop-blur transition hover:border-white/25 hover:bg-white/[0.11]"
              >
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${action.tone}`}>
                  {action.icon}
                </span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-bold text-white">{action.label}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-white/55">{action.hint}</span>
                </span>
                <span className="ml-auto text-white/40 transition group-hover:translate-x-0.5 group-hover:text-white">
                  →
                </span>
              </a>
            ))}
          </div>
        </div>
      </section>

      <HowItWorks />
      <GuideSection />
      <HelpSection />
    </main>
  );
}
