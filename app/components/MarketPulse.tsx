'use client';

import AssetLogo from './AssetLogo';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import {
  CORRIDORS,
  FEATURED_CODES,
  currencyName,
  formatNumber,
  type AssetCode,
  type CurrencyCode,
  type PairQuote,
} from '../lib/fx';
import { mgaRateOf, pairRate, type AnyCurrency } from '../lib/pairs';

interface MarketPulseProps {
  quotes: Record<AssetCode, PairQuote> | null;
  selectedCurrency: CurrencyCode;
  /** When omitted, tapping a card opens that currency's chart page. */
  onSelectCurrency?: (code: CurrencyCode) => void;
  loading: boolean;
  lastUpdated: number | null;
}

export default function MarketPulse({
  quotes,
  selectedCurrency,
  onSelectCurrency,
  loading,
  lastUpdated,
}: MarketPulseProps) {
  const { t, language } = useLanguage();
  const { walletCurrency } = useMarket();
  const displayCode: AnyCurrency =
    walletCurrency === 'MGA' || mgaRateOf(quotes, walletCurrency) > 0
      ? walletCurrency
      : 'MGA';

  return (
    <section id="marche" aria-labelledby="market-title" className="mt-12">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="kicker">{t('marketNote')}</p>
          <h2 id="market-title" className="mt-1.5 text-xl font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-2xl">
            {t('marketTitle')}
          </h2>
          <p className="mt-1 max-w-xl text-[13px] text-[color:var(--text-secondary)]">
            {t('marketSub')}
          </p>
        </div>
        <span className="inline-flex items-center gap-2 text-[11px] text-[color:var(--text-muted)]">
          <span className={`h-1.5 w-1.5 rounded-full ${loading ? 'animate-pulse bg-[color:var(--warning)]' : 'bg-[color:var(--positive)]'}`} />
          {lastUpdated
            ? new Date(lastUpdated).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '—'}
        </span>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {FEATURED_CODES.map((code) => {
          const meta = CORRIDORS.find((c) => c.code === code) ?? CORRIDORS[0];
          const quote = quotes?.[code] ?? null;
          const targetQuote: AnyCurrency = code === displayCode ? 'MGA' : displayCode;
          const pr = pairRate(quotes, code, targetQuote);
          const rateVal = pr?.mid ?? 0;
          const dec =
            rateVal >= 1000
              ? 0
              : rateVal >= 1
                ? targetQuote === 'MGA'
                  ? meta.decimals
                  : 2
                : 4;
          const active = selectedCurrency === code;
          const change = quote?.change24hPct;
          const positive = typeof change === 'number' && change >= 0;

          return (
            <button
              key={code}
              type="button"
              onClick={() =>
                onSelectCurrency
                  ? onSelectCurrency(code)
                  : window.location.assign(`/chart?pair=${code}${targetQuote}`)
              }
              aria-pressed={active}
              className={`group flex flex-col rounded-xl border p-3 text-left transition ${
                active
                  ? 'bg-[color:var(--accent-soft)]'
                  : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] hover:border-[color:var(--border-strong)] hover:bg-[color:var(--bg-elevated)]'
              }`}
              style={
                active
                  ? {
                      borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)',
                      background: 'var(--accent-soft)',
                    }
                  : undefined
              }
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[color:var(--text-primary)]">
                  <AssetLogo code={code} className="h-5 w-5" />
                  {code}
                </span>
                {typeof change === 'number' ? (
                  <span
                    className="num rounded px-1 py-0.5 font-mono text-[10px]"
                    style={{
                      color: positive ? 'var(--positive)' : 'var(--negative)',
                      background: positive
                        ? 'color-mix(in srgb, var(--positive) 12%, transparent)'
                        : 'color-mix(in srgb, var(--negative) 12%, transparent)',
                    }}
                  >
                    {positive ? '+' : ''}
                    {change.toFixed(2)}%
                  </span>
                ) : (
                  <span className="text-[10px] text-[color:var(--text-muted)]">—</span>
                )}
              </div>

              <span className="mt-1 truncate text-[10px] text-[color:var(--text-muted)]">
                {currencyName(meta, language)}
              </span>

              <span className="num mt-2 font-mono text-[15px] font-semibold text-[color:var(--text-primary)]">
                {pr ? formatNumber(rateVal, dec, language) : '—'}
              </span>
              <span className="text-[10px] text-[color:var(--text-muted)]">{targetQuote}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
