'use client';

import { useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import SpotChart from './SpotChart';
import CurrencyMatrix from './CurrencyMatrix';
import TradeDesk from './TradeDesk';
import type { AssetCode, CurrencyCode, PairQuote } from '../lib/fx';

interface AdvancedMarketsProps {
  quotes: Record<AssetCode, PairQuote> | null;
  selectedCurrency: CurrencyCode;
  onSelectCurrency: (code: CurrencyCode) => void;
}

type Tab = 'chart' | 'table' | 'simulator';

export default function AdvancedMarkets({
  quotes,
  selectedCurrency,
  onSelectCurrency,
}: AdvancedMarketsProps) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('chart');

  const tabs: { id: Tab; label: string }[] = [
    { id: 'chart', label: t('tabChart') },
    { id: 'table', label: t('tabTable') },
    { id: 'simulator', label: t('tabSimulator') },
  ];

  return (
    <section aria-labelledby="advanced-title" className="mt-12">
      <div className="panel overflow-hidden">
        <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div>
            <span className="badge">{t('advancedBadge')}</span>
            <h2 id="advanced-title" className="mt-2.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)]">
              {t('advancedTitle')}
            </h2>
            <p className="mt-1 max-w-xl text-[13px] text-[color:var(--text-secondary)]">
              {t('advancedSub')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="advanced-content"
            className={`btn ${open ? 'btn-secondary' : 'btn-primary'} btn-sm shrink-0`}
          >
            {open ? t('advancedClose') : t('advancedOpen')}
            <svg
              viewBox="0 0 24 24"
              className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>

        {open && (
          <div id="advanced-content" className="rise border-t border-[color:var(--border-subtle)] p-3 sm:p-5">
            <div
              className="mb-3 flex items-center gap-1 overflow-x-auto rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-1 no-scrollbar"
              role="tablist"
              aria-label={t('advancedTitle')}
            >
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={`tab ${tab === item.id ? 'tab-active' : ''}`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {tab === 'chart' && (
              <SpotChart currency={selectedCurrency} quote={quotes?.[selectedCurrency] ?? null} />
            )}

            {tab === 'table' && (
              <CurrencyMatrix
                quotes={quotes}
                selectedCurrency={selectedCurrency}
                onSelectCurrency={onSelectCurrency}
              />
            )}

            {tab === 'simulator' && (
              <TradeDesk
                quotes={quotes}
                selectedCurrency={selectedCurrency}
                onSelectCurrency={onSelectCurrency}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
