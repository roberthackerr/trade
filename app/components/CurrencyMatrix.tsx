'use client';

import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import {
  CORRIDORS,
  CRYPTO_ASSETS,
  MARKET_ASSETS,
  currencyName,
  formatNumber,
  isCryptoCode,
  marketName,
  type AssetCode,
  type CurrencyCode,
  type MarketCategory,
  type PairQuote,
} from '../lib/fx';
import { mgaRateOf, pairRate, type AnyCurrency } from '../lib/pairs';

interface CurrencyMatrixProps {
  quotes: Record<AssetCode, PairQuote> | null;
  /** Highlighted row; omitted when the matrix is pinned to MGA. */
  selectedCurrency?: CurrencyCode | 'MGA';
  /** When omitted, tapping a row opens that currency's chart page. */
  onSelectCurrency?: (code: CurrencyCode) => void;
  /** Restrict the table to these assets (e.g. search filtering). */
  codes?: AssetCode[];
}

interface MatrixRow {
  code: AssetCode;
  flag: string;
  name: string;
  decimals: number;
  category?: MarketCategory;
}

const CATEGORY_KEYS: Record<MarketCategory, string> = {
  stocks: 'catStocks',
  futures: 'catFutures',
  commodities: 'catCommodities',
  funds: 'catFunds',
  bonds: 'catBonds',
  etfs: 'catEtfs',
};

export default function CurrencyMatrix({
  quotes,
  selectedCurrency,
  onSelectCurrency,
  codes,
}: CurrencyMatrixProps) {
  const { t, language } = useLanguage();
  const { walletCurrency } = useMarket();
  const displayCode: AnyCurrency =
    walletCurrency === 'MGA' || mgaRateOf(quotes, walletCurrency) > 0
      ? walletCurrency
      : 'MGA';
  const inverseRef = displayCode === 'MGA' ? 100_000 : 100;
  const allRows: MatrixRow[] = [
    ...CORRIDORS.map((c) => ({
      code: c.code as AssetCode,
      flag: c.flag,
      name: currencyName(c, language),
      decimals: c.decimals,
    })),
    ...CRYPTO_ASSETS.map((c) => ({
      code: c.code as AssetCode,
      flag: c.flag,
      name: language === 'mg' ? c.nameMg : language === 'en' ? c.name : c.nameFr,
      decimals: 0,
    })),
    ...MARKET_ASSETS.map((c) => ({
      code: c.code as AssetCode,
      flag: c.flag,
      name: marketName(c, language),
      decimals: c.decimals,
      category: c.category,
    })),
  ];
  const visible = codes ? allRows.filter((r) => codes.includes(r.code)) : allRows;

  return (
    <div className="panel-flat overflow-hidden">
      <div className="border-b border-[color:var(--border-subtle)] px-4 py-3.5">
        <h3 className="text-sm font-semibold text-[color:var(--text-primary)]">
          {t('corridorsTitle')}
        </h3>
        <p className="mt-0.5 text-[11px] text-[color:var(--text-muted)]">{t('corridorsSub')}</p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[color:var(--border-subtle)] text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">
              <th className="py-2.5 pl-4 pr-3 font-medium">{t('pair')}</th>
              <th className="px-3 py-2.5 text-right font-medium">{displayCode}</th>
              <th className="hidden px-3 py-2.5 text-right font-medium sm:table-cell">
                {t('bid')} / {t('ask')}
              </th>
              <th className="hidden px-3 py-2.5 text-right font-medium md:table-cell">
                {formatNumber(inverseRef, 0, language)} {displayCode}
              </th>
              <th className="py-2.5 pl-3 pr-4 text-right font-medium">{t('changePeriod')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[color:var(--border-subtle)]">
            {visible.map((row) => {
              const q = quotes?.[row.code];
              const targetQuote: AnyCurrency = row.code === displayCode ? 'MGA' : displayCode;
              const pr = pairRate(quotes, row.code, targetQuote);
              const midVal = pr?.mid ?? 0;
              const bidVal = pr?.bid ?? 0;
              const askVal = pr?.ask ?? 0;
              const active = selectedCurrency === row.code;
              const chg = q?.change24hPct;
              const isPos = typeof chg === 'number' && chg >= 0;
              const inverseForRef = targetQuote === displayCode && midVal > 0 ? inverseRef / midVal : 0;
              const crypto = isCryptoCode(row.code);
              const decimals =
                midVal >= 1000
                  ? 0
                  : midVal >= 1
                    ? targetQuote === 'MGA'
                      ? row.decimals
                      : 2
                    : midVal > 0
                      ? 4
                      : row.decimals;

              return (
                <tr
                  key={row.code}
                  onClick={() => {
                    if (onSelectCurrency && !isCryptoCode(row.code)) {
                      onSelectCurrency(row.code as CurrencyCode);
                    } else {
                      window.location.assign(`/chart?pair=${row.code}${targetQuote}`);
                    }
                  }}
                  className={`cursor-pointer transition ${
                    active ? 'bg-[color:var(--accent-soft)]' : 'hover:bg-[color:var(--bg-elevated)]'
                  }`}
                >
                  <td className="py-3 pl-4 pr-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`h-6 w-0.5 rounded-full ${
                          active ? 'bg-[color:var(--accent)]' : 'bg-transparent'
                        }`}
                      />
                      <span className="text-base leading-none">{row.flag}</span>
                      <div className="min-w-0">
                        <div className="font-semibold text-[color:var(--text-primary)]">
                          {row.code}
                          <span className="ml-1 font-normal text-[color:var(--text-muted)]">/{targetQuote}</span>
                        </div>
                        <div className="truncate text-[10px] text-[color:var(--text-muted)]">
                          {row.name}
                          {row.category ? ` · ${t(CATEGORY_KEYS[row.category])}` : ''}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="num px-3 py-3 text-right font-mono font-medium text-[color:var(--text-primary)]">
                    {pr ? formatNumber(midVal, decimals, language) : '—'}
                  </td>
                  <td className="num hidden px-3 py-3 text-right font-mono text-[color:var(--text-secondary)] sm:table-cell">
                    {pr
                      ? `${formatNumber(bidVal, decimals, language)} / ${formatNumber(
                          askVal,
                          decimals,
                          language
                        )}`
                      : '—'}
                  </td>
                  <td className="num hidden px-3 py-3 text-right font-mono text-[color:var(--text-secondary)] md:table-cell">
                    {pr && inverseForRef > 0
                      ? `${formatNumber(
                          inverseForRef,
                          crypto ? 6 : row.code === 'JPY' ? 0 : 2,
                          language
                        )} ${row.code}`
                      : '—'}
                  </td>
                  <td className="num py-3 pl-3 pr-4 text-right font-mono">
                    {typeof chg === 'number' ? (
                      <span
                        style={{ color: isPos ? 'var(--positive)' : 'var(--negative)' }}
                      >
                        {isPos ? '+' : ''}
                        {chg.toFixed(2)}%
                      </span>
                    ) : (
                      <span className="text-[color:var(--text-muted)]">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
