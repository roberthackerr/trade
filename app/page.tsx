'use client';

import AssetLogo from './components/AssetLogo';
import bitcoinPhoto from './assets/images/bitcoin.jpg';
import goldPhoto from './assets/images/gold.jpg';
import marketsPhoto from './assets/images/markets.jpg';
import moneyPhoto from './assets/images/money.jpg';
import usdPhoto from './assets/images/usd100.jpg';
import BrandLogo from './components/BrandLogo';
import MarketPulse from './components/MarketPulse';
import { useLanguage } from './contexts/LanguageContext';
import { useMarket } from './contexts/MarketContext';
import { formatNumber, type AssetCode } from './lib/fx';
import { mgaRateOf, pairRate, type AnyCurrency } from './lib/pairs';

function Sparkline({ up }: { up: boolean }) {
  const points = up
    ? '0,29 18,25 36,27 54,19 72,21 90,12 108,14 126,6'
    : '0,7 18,12 36,9 54,17 72,14 90,23 108,20 126,29';
  return (
    <svg viewBox="0 0 126 36" preserveAspectRatio="none" className="h-9 w-full" aria-hidden>
      <polyline
        points={points}
        fill="none"
        stroke={up ? '#34d399' : '#fb7185'}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChangePill({ value }: { value: number | null | undefined }) {
  const up = (value ?? 0) >= 0;
  return (
    <span
      className={`num rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
        up ? 'bg-emerald-400/15 text-emerald-300' : 'bg-rose-400/15 text-rose-300'
      }`}
    >
      {up ? '+' : ''}
      {(value ?? 0).toFixed(2)}%
    </span>
  );
}

const HERO_LOGOS: AssetCode[] = ['BTC', 'ETH', 'SOL', 'USD', 'EUR', 'GBP'];

export default function Home() {
  const { t, language } = useLanguage();
  const {
    quotes,
    loading,
    error,
    lastUpdated,
    refresh,
    selectedCurrency,
    pairBase,
    pairQuote,
    walletCurrency,
  } = useMarket();

  const displayCurrency: AnyCurrency =
    walletCurrency === 'MGA' || mgaRateOf(quotes, walletCurrency) > 0 ? walletCurrency : 'MGA';

  const journey = [
    { n: 1, title: t('jStep1Title'), body: t('jStep1Body'), href: '/markets' },
    {
      n: 2,
      title: t('jStep2Title'),
      body: t('jStep2Body'),
      href: `/chart?pair=${pairBase}${pairQuote}`,
    },
    {
      n: 3,
      title: t('jStep3Title'),
      body: t('jStep3Body'),
      href: `/convert?pair=${selectedCurrency}`,
    },
    { n: 4, title: t('jStep4Title'), body: t('jStep4Body'), href: '/wallet' },
  ];

  const pairChangePct = (base: AnyCurrency, quote: AnyCurrency): number | null => {
    if (base === 'MGA') return 0;
    const baseChg = base === quote ? 0 : quotes?.[base as AssetCode]?.change24hPct;
    const quoteChg =
      quote === 'MGA' ? 0 : quote === base ? 0 : quotes?.[quote as AssetCode]?.change24hPct;
    if (typeof baseChg !== 'number' || typeof quoteChg !== 'number') return null;
    return ((1 + baseChg / 100) / (1 + quoteChg / 100) - 1) * 100;
  };

  const fmtPairRate = (base: AnyCurrency, quote: AnyCurrency): string => {
    const rate = pairRate(quotes, base, quote)?.mid;
    if (!rate || !(rate > 0)) return '—';
    const decimals = rate >= 1000 ? 0 : rate >= 1 ? 2 : 4;
    return formatNumber(rate, decimals, language);
  };

  const mainPair = { base: 'BTC' as AssetCode, quote: displayCurrency };
  const secondPair =
    displayCurrency === 'USD'
      ? { base: 'XAU' as AssetCode, quote: 'USD' as AnyCurrency }
      : { base: 'USD' as AssetCode, quote: displayCurrency };
  const thirdPair = { base: 'ETH' as AssetCode, quote: displayCurrency };

  const cardHref = (base: AnyCurrency, quote: AnyCurrency) =>
    `/chart?pair=${encodeURIComponent(`${base}${quote}`)}`;

  const logoHref = (code: AssetCode) => {
    if (code === displayCurrency) return cardHref(code, 'MGA');
    return cardHref(code, displayCurrency);
  };

  const photoCards = [
    {
      key: 'bitcoin',
      photo: bitcoinPhoto.src,
      code: 'BTC',
      title: t('homeImgBitcoin'),
      sub: t('homeImgBitcoinSub'),
      href: cardHref('BTC', displayCurrency),
    },
    {
      key: 'dollar',
      photo: usdPhoto.src,
      code: 'USD',
      title: t('homeImgDollar'),
      sub: t('homeImgDollarSub'),
      href: cardHref('USD', displayCurrency === 'USD' ? 'MGA' : displayCurrency),
    },
    {
      key: 'currencies',
      photo: moneyPhoto.src,
      code: 'EUR',
      title: t('homeImgCurrencies'),
      sub: t('homeImgCurrenciesSub'),
      href: '/markets',
    },
    {
      key: 'gold',
      photo: goldPhoto.src,
      code: 'XAU',
      title: t('homeImgGold'),
      sub: t('homeImgGoldSub'),
      href: cardHref('XAU', 'USD'),
    },
  ];

  return (
    <main className="mx-auto max-w-[1240px] px-4 pb-10 sm:px-6">
      {/* NRBTrade Master hero banner */}
      <section
        className="hero-banner relative mt-4 overflow-hidden rounded-[28px] border border-white/10 text-white shadow-2xl sm:mt-6"
        style={{
          background:
            'radial-gradient(90% 120% at 85% 0%, rgba(52,211,153,0.28), transparent 55%), radial-gradient(70% 100% at 0% 100%, rgba(14,165,233,0.20), transparent 55%), linear-gradient(135deg,#0b1917 0%,#101319 55%,#0c1420 100%)',
        }}
      >
        <div aria-hidden className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full border border-white/10" />
        <div aria-hidden className="pointer-events-none absolute -bottom-28 -left-16 h-64 w-64 rounded-full border border-white/[0.07]" />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-300/60 to-transparent" />

        <div className="relative grid items-center gap-8 p-6 sm:p-10 lg:grid-cols-[1.08fr_0.92fr]">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-[11px] font-semibold tracking-wide text-white/85 backdrop-blur">
              <BrandLogo className="h-5 w-5 rounded-md" />
              <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--positive)] pulse-dot" />
              {t('heroEyebrow')}
            </p>
            <h1 className="mt-5 max-w-xl bg-[linear-gradient(92deg,#ffffff_20%,#a7f3d0_55%,#7dd3fc_100%)] bg-clip-text text-[clamp(2rem,4.6vw,3.4rem)] font-black leading-[1.04] tracking-[-0.03em] text-transparent">
              {t('heroTitle')}
            </h1>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a
                href={`/chart?pair=${pairBase}${pairQuote}`}
                className="btn btn-primary no-underline px-6 py-3 text-[15px] font-bold shadow-[0_16px_36px_-12px_rgba(16,185,129,0.7)]"
              >
                {t('heroPrimary')}
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M5 12h13M13 6l6 6-6 6" />
                </svg>
              </a>
              <a
                href="/markets"
                className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/[0.06] px-6 py-3 text-[15px] font-semibold text-white no-underline backdrop-blur transition hover:bg-white/[0.12]"
              >
                {t('navMarkets')}
              </a>
            </div>

            {/* Global asset marks */}
            <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.04] p-2.5 backdrop-blur">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-white/45">
                  {t('heroGlobalAssets')}
                </span>
                {HERO_LOGOS.map((code) => (
                  <a
                    key={code}
                    href={logoHref(code)}
                    className="group flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] py-1 pl-1 pr-2.5 no-underline transition hover:border-emerald-300/40 hover:bg-white/[0.10]"
                    title={`${code}/${code === displayCurrency ? 'MGA' : displayCurrency}`}
                  >
                    <AssetLogo code={code} className="h-5 w-5" />
                    <span className="font-mono text-[10px] font-bold text-white/75 group-hover:text-white">
                      {code}
                    </span>
                  </a>
                ))}
              </div>
            </div>

          </div>

          <div className="relative space-y-3">
            <a
              href={cardHref(mainPair.base, mainPair.quote)}
              className="home-main-market-card group relative block min-h-[190px] overflow-hidden rounded-3xl border border-white/15 p-5 shadow-xl no-underline transition hover:border-emerald-300/40"
            >
              <img
                src={bitcoinPhoto.src}
                alt=""
                className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-105"
              />
              <div className="home-main-market-overlay absolute inset-0 bg-gradient-to-tr from-[#07110f]/95 via-[#07110f]/70 to-transparent" />
              <div className="relative z-10 flex h-full flex-col justify-between gap-6">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 rounded-full border border-white/15 bg-black/25 px-2.5 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-white/80 backdrop-blur">
                    <AssetLogo code={mainPair.base} className="h-5 w-5" />
                    {mainPair.base} / {mainPair.quote}
                  </span>
                  <ChangePill value={pairChangePct(mainPair.base, mainPair.quote)} />
                </div>
                <div>
                  <p className="num font-mono text-[clamp(1.8rem,3.2vw,2.5rem)] font-black leading-none tabular-nums text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)]">
                    {fmtPairRate(mainPair.base, mainPair.quote)}
                    <span className="ml-1.5 text-sm font-semibold text-white/65">{mainPair.quote}</span>
                  </p>
                  <div className="mt-2 max-w-[190px]">
                    <Sparkline up={(pairChangePct(mainPair.base, mainPair.quote) ?? 0) >= 0} />
                  </div>
                </div>
              </div>
            </a>

            <div className="grid grid-cols-2 gap-3">
              {[thirdPair, secondPair].map((pair) => {
                const smallPhoto =
                  pair.base === 'XAU'
                    ? goldPhoto.src
                    : pair.base === 'USD' || pair.base === 'EUR'
                      ? usdPhoto.src
                      : marketsPhoto.src;
                return (
                  <a
                    key={`${pair.base}-${pair.quote}`}
                    href={cardHref(pair.base, pair.quote)}
                    className="group relative overflow-hidden rounded-3xl border border-[color:var(--border-subtle)] p-4 backdrop-blur-xl transition hover:border-[color:var(--border-strong)] no-underline"
                  >
                    {smallPhoto ? (
                      <>
                        <img src={smallPhoto} alt="" className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-105" />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#060d12]/95 via-[#060d12]/70 to-[#060d12]/35" />
                      </>
                    ) : (
                      <div className="absolute inset-0 bg-[color:var(--bg-surface)] transition group-hover:bg-[color:var(--bg-hover)]" />
                    )}
                    <div className="relative z-10">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]">
                          <AssetLogo code={pair.base} className="h-5 w-5" />
                          {pair.base} / {pair.quote}
                        </span>
                        <ChangePill value={pairChangePct(pair.base, pair.quote)} />
                      </div>
                      <p className="num mt-2 truncate font-mono text-lg font-extrabold tabular-nums text-[color:var(--text-primary)]">
                        {fmtPairRate(pair.base, pair.quote)}
                        <span className="ml-1 text-[11px] font-semibold text-[color:var(--text-muted)]">{pair.quote}</span>
                      </p>
                    </div>
                  </a>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-4 py-2.5 text-[12px] font-bold text-[color:var(--text-secondary)]">
              <span className="flex items-center gap-2">
                <span aria-hidden>⚡</span>
                100x · ⏱ 15s
              </span>
              <span className="font-mono text-[color:var(--text-muted)]">{displayCurrency}</span>
            </div>
          </div>
        </div>
      </section>

      {error && !quotes && (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
          style={{
            borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
            background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
            color: 'var(--text-secondary)',
          }}
        >
          <span>
            {t('errorRate')} <span className="text-[color:var(--text-muted)]">{t('retryHint')}</span>
          </span>
          <button type="button" onClick={refresh} className="btn btn-secondary btn-sm">
            {t('retry')}
          </button>
        </div>
      )}

      {/* Guided path: 4 pages, in order */}
      <section aria-labelledby="journey-title" className="mt-10">
        <h2 id="journey-title" className="kicker">
          {t('journeyTitle')}
        </h2>
        <div className="mt-3 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          {journey.map((step) => (
            <a
              key={step.n}
              href={step.href}
              className="panel-flat group block p-3.5 no-underline transition hover:border-[color:var(--border-strong)]"
            >
              <span className="grid h-8 w-8 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[13px] font-bold text-[color:var(--accent)]">
                {step.n}
              </span>
              <span className="mt-2.5 block text-[13px] font-semibold text-[color:var(--text-primary)]">
                {step.title}
              </span>
            </a>
          ))}
        </div>
      </section>

      {/* Real-world market visuals */}
      <section aria-labelledby="visual-markets-title" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="visual-markets-title" className="kicker">{t('homeImgTitle')}</h2>
          <a href="/markets" className="btn btn-ghost btn-sm no-underline">
            {t('viewAll')} →
          </a>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {photoCards.map((card) => (
            <a
              key={card.key}
              href={card.href}
              className="photo-card group relative block h-48 overflow-hidden rounded-3xl border border-[color:var(--border-subtle)] no-underline shadow-lg sm:h-56"
            >
              <img
                src={card.photo}
                alt={card.title}
                loading="lazy"
                className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-110"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/5" />
              <div className="relative z-10 flex h-full flex-col justify-between p-4">
                <span className="grid h-9 w-9 place-items-center rounded-xl border border-white/20 bg-black/30 backdrop-blur">
                  <AssetLogo code={card.code} className="h-6 w-6" />
                </span>
                <span>
                  <span className="block text-[15px] font-extrabold text-white">{card.title}</span>
                  <span className="mt-0.5 block text-[11px] font-medium text-white/65">{card.sub}</span>
                </span>
              </div>
            </a>
          ))}
        </div>

        {/* Wide global-markets visual */}
        <a
          href="/markets"
          className="photo-card group relative mt-3 block h-52 overflow-hidden rounded-3xl border border-[color:var(--border-subtle)] no-underline shadow-lg sm:h-64"
        >
          <img
            src={marketsPhoto.src}
            alt={t('homeImgMarkets')}
            loading="lazy"
            className="absolute inset-0 h-full w-full object-cover transition duration-700 group-hover:scale-105"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/45 to-black/10" />
          <div className="relative z-10 flex h-full flex-col justify-end p-5 sm:p-6">
            <span className="grid h-9 w-9 place-items-center rounded-xl border border-white/20 bg-black/30 backdrop-blur">
              <AssetLogo code="ETH" className="h-6 w-6" />
            </span>
            <span className="mt-3 block text-xl font-extrabold text-white sm:text-2xl">
              {t('homeImgMarkets')}
            </span>
            <span className="mt-1 block max-w-md text-[12.5px] font-medium text-white/70">
              {t('homeImgMarketsSub')}
            </span>
            <span className="mt-3 inline-flex w-fit items-center gap-1.5 rounded-full border border-white/25 bg-black/35 px-3 py-1.5 text-[11px] font-bold text-white backdrop-blur transition group-hover:border-emerald-300/50">
              {t('viewAll')}
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M5 12h13M13 6l6 6-6 6" />
              </svg>
            </span>
          </div>
        </a>
      </section>

      {/* Watchlist: tap a rate to open its chart */}
      <MarketPulse
        quotes={quotes}
        selectedCurrency={selectedCurrency}
        loading={loading}
        lastUpdated={lastUpdated}
      />

      <div className="mt-6 flex justify-end">
        <a href="/markets" className="btn btn-secondary btn-sm no-underline">
          {t('viewAll')}
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M5 12h13M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </a>
      </div>
    </main>
  );
}
