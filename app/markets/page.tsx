'use client';

import { useMemo, useState } from 'react';
import CurrencyMatrix from '../components/CurrencyMatrix';
import StepGuide from '../components/StepGuide';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import {
  CORRIDORS,
  CRYPTO_ASSETS,
  MARKET_ASSETS,
  MARKET_CATEGORIES,
  currencyName,
  marketName,
  type AssetCode,
  type MarketCategory,
} from '../lib/fx';

type MarketTab = 'all' | 'fiat' | 'crypto' | MarketCategory;

const MARKET_TABS: { id: MarketTab; key: string }[] = [
  { id: 'all', key: 'catAll' },
  { id: 'fiat', key: 'catFiat' },
  { id: 'crypto', key: 'catCrypto' },
  ...MARKET_CATEGORIES.map((c) => ({
    id: c as MarketTab,
    key: `cat${c.charAt(0).toUpperCase()}${c.slice(1)}`,
  })),
];

export default function MarketsPage() {
  const { t, language } = useLanguage();
  const { quotes } = useMarket();
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<MarketTab>('all');

  const codes = useMemo<AssetCode[]>(() => {
    const q = query.trim().toLowerCase();
    const fiat = CORRIDORS.filter((c) =>
      `${c.code} ${currencyName(c, language)} ${c.name} ${c.nameFr} ${c.nameMg}`
        .toLowerCase()
        .includes(q)
    ).map((c) => c.code as AssetCode);
    const crypto = CRYPTO_ASSETS.filter((c) =>
      `${c.code} ${c.name} ${c.nameFr} ${c.nameMg}`.toLowerCase().includes(q)
    ).map((c) => c.code as AssetCode);
    const markets = MARKET_ASSETS.filter((c) =>
      `${c.code} ${marketName(c, language)} ${c.name} ${c.nameFr} ${c.nameMg} ${c.category}`
        .toLowerCase()
        .includes(q)
    ).map((c) => c.code as AssetCode);

    if (tab === 'fiat') return fiat;
    if (tab === 'crypto') return crypto;
    if (tab !== 'all') {
      return MARKET_ASSETS.filter((c) => c.category === tab)
        .filter((c) =>
          `${c.code} ${marketName(c, language)} ${c.name} ${c.nameFr} ${c.nameMg}`
            .toLowerCase()
            .includes(q)
        )
        .map((c) => c.code as AssetCode);
    }
    return [...fiat, ...crypto, ...markets];
  }, [query, language, tab]);

  return (
    <main className="mx-auto max-w-[1240px] px-4 pb-10 pt-6 sm:px-6 sm:pt-8">
      <StepGuide
        step={1}
        title={t('marketTitle')}
        hint={t('marketsHint')}
        nextHref="/chart?pair=USDMGA"
        nextLabel={t('navChart')}
      />

      <div className="mt-4">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('marketsSearch')}
          aria-label={t('marketsSearch')}
          className="field"
        />
      </div>

      <div className="no-scrollbar mt-3 flex items-center gap-1.5 overflow-x-auto pb-1">
        {MARKET_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            aria-pressed={tab === item.id}
            className={`h-8 shrink-0 rounded-full border px-3 text-[12px] font-semibold transition ${
              tab === item.id
                ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
            }`}
          >
            {t(item.key)}
          </button>
        ))}
      </div>

      <div className="mt-4">
        <CurrencyMatrix quotes={quotes} codes={codes} />
      </div>
    </main>
  );
}
