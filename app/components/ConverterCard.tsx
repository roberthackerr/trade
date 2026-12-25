'use client';

import { useMemo, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import {
  CORRIDORS,
  currencyName,
  formatNumber,
  type CurrencyCode,
  type PairQuote,
} from '../lib/fx';

interface ConverterCardProps {
  quotes: Record<CurrencyCode, PairQuote> | null;
  selectedCurrency: CurrencyCode;
  onSelectCurrency: (code: CurrencyCode) => void;
}

type Direction = 'foreign' | 'mga';

/** Indicative desk spread used across the public converter. */
const SPREAD = 0.0025;
const MGA_PRESETS = [50_000, 200_000, 1_000_000, 5_000_000];

export default function ConverterCard({
  quotes,
  selectedCurrency,
  onSelectCurrency,
}: ConverterCardProps) {
  const { t, tf, language } = useLanguage();
  // MGA is the main currency: the converter starts from Ariary
  // and converts toward the selected foreign currency.
  const [direction, setDirection] = useState<Direction>('mga');
  const [amount, setAmount] = useState('1000000');
  const [detailsOpen, setDetailsOpen] = useState(false);

  const meta = useMemo(
    () => CORRIDORS.find((c) => c.code === selectedCurrency) ?? CORRIDORS[0],
    [selectedCurrency]
  );
  const quote = quotes?.[selectedCurrency] ?? null;
  const rate = quote?.rateMga ?? 0;

  const parsed = useMemo(() => {
    const cleaned = amount.replace(/\s/g, '').replace(',', '.');
    const value = Number(cleaned);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }, [amount]);

  const isForeign = direction === 'foreign';

  const bidRate = quote?.bidMga ?? 0;
  const askRate = quote?.askMga ?? 0;

  const calc = useMemo(() => {
    if (!rate || rate <= 0 || parsed <= 0) {
      return { result: 0, feeMga: 0, appliedRate: 0, ready: false };
    }
    // Preview at the REAL snapshot bid/ask (same rates the server executes:
    // selling foreign currency receives the bid, buying it pays the ask),
    // falling back to the fixed indicative spread only when bid/ask are absent.
    if (isForeign) {
      const appliedRate = bidRate > 0 ? bidRate : rate * (1 - SPREAD);
      return {
        result: parsed * appliedRate,
        feeMga: Math.max(0, parsed * (rate - appliedRate)),
        appliedRate,
        ready: true,
      };
    }
    const appliedRate = askRate > 0 ? askRate : rate * (1 + SPREAD);
    const result = parsed / appliedRate;
    return {
      result,
      feeMga: Math.max(0, parsed - result * rate),
      appliedRate,
      ready: true,
    };
  }, [rate, bidRate, askRate, parsed, isForeign]);

  const presets = isForeign ? meta.quickAmounts : MGA_PRESETS;
  const resultDecimals = isForeign ? 0 : meta.decimals;

  function handleDirection(next: Direction) {
    if (next === direction) return;
    setDirection(next);
    setAmount(next === 'foreign' ? '1000' : '1000000');
  }

  return (
    <section
      id="convertisseur"
      className="panel panel-pad relative overflow-hidden"
      aria-labelledby="converter-title"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-28 h-56 w-56 rounded-full blur-3xl"
        style={{ background: 'var(--accent-soft)' }}
      />

      <div className="relative">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="kicker">{t('heroEyebrow')}</p>
            <h2
              id="converter-title"
              className="mt-1.5 text-lg font-semibold tracking-tight text-[color:var(--text-primary)]"
            >
              {t('converterTitle')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[color:var(--text-muted)]">
              {t('converterSub')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleDirection(isForeign ? 'mga' : 'foreign')}
            title={t('swapDirection')}
            aria-label={t('swapDirection')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)] transition hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M7 4v13M7 17l-3-3M7 17l3-3M17 20V7M17 7l-3 3M17 7l3 3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>

        {/* Direction */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-1">
          {(
            [
              { id: 'foreign' as const, label: t('dirForeign') },
              { id: 'mga' as const, label: t('dirMga') },
            ]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => handleDirection(item.id)}
              aria-pressed={direction === item.id}
              className={`min-h-9 rounded-lg px-2 text-[12px] font-semibold transition ${
                direction === item.id
                  ? 'bg-[color:var(--bg-surface)] text-[color:var(--accent)] shadow-sm ring-1 ring-[color:var(--accent)]'
                  : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-secondary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Amount */}
        <div className="mt-4">
          <label htmlFor="converter-amount" className="field-label">
            {t('amountLabel')}
          </label>
          <div className="flex items-stretch overflow-hidden rounded-xl border border-[color:var(--border-strong)] bg-[color:var(--bg-canvas)] transition focus-within:border-[color:var(--accent)] focus-within:shadow-[0_0_0_3px_var(--accent-soft)]">
            <input
              id="converter-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,\s]/g, ''))}
              placeholder="1000"
              className="num w-full bg-transparent px-3.5 py-3 font-mono text-xl font-semibold text-[color:var(--text-primary)] outline-none placeholder:text-[color:var(--text-muted)]"
            />
            <select
              value={selectedCurrency}
              onChange={(e) => onSelectCurrency(e.target.value as CurrencyCode)}
              aria-label={t('currencyLabel')}
              className="border-l border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-3 text-sm font-semibold text-[color:var(--text-primary)] outline-none"
            >
              {CORRIDORS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.code}
                </option>
              ))}
            </select>
          </div>
          <p className="mt-1.5 truncate text-[11px] text-[color:var(--text-muted)]">
            {meta.flag} {currencyName(meta, language)}
          </p>
        </div>

        {/* Quick presets */}
        <div className="mt-3">
          <span className="mb-1.5 block text-[11px] text-[color:var(--text-muted)]">
            {isForeign ? t('quickAmounts') : t('quickAmountsMg')}
          </span>
          <div className="grid grid-cols-4 gap-1.5">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmount(String(preset))}
                className="num rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] py-1.5 font-mono text-[11px] text-[color:var(--text-secondary)] transition hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]"
              >
                {formatNumber(preset, 0, language)}
              </button>
            ))}
          </div>
        </div>

        {/* Result */}
        <div
          className="mt-4 rounded-xl border p-4"
          style={{
            background: 'var(--accent-soft)',
            borderColor: 'color-mix(in srgb, var(--accent) 28%, transparent)',
          }}
          aria-live="polite"
        >
          <p className="text-[11px] font-medium uppercase tracking-wider text-[color:var(--text-secondary)]">
            {isForeign ? t('resultReceive') : t('resultPay')}
          </p>
          <div className="mt-1 flex flex-wrap items-baseline gap-2">
            <span className="num font-mono text-3xl font-semibold tracking-tight text-[color:var(--text-primary)]">
              {calc.ready ? formatNumber(calc.result, resultDecimals, language) : '—'}
            </span>
            <span className="text-sm font-semibold text-[color:var(--text-secondary)]">
              {isForeign ? 'MGA' : selectedCurrency}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] text-[color:var(--text-muted)]">
            {isForeign
              ? tf('rateHint', {
                  code: selectedCurrency,
                  rate: rate > 0 ? formatNumber(rate, meta.decimals, language) : '—',
                })
              : tf('rateHintInverse', {
                  code: selectedCurrency,
                  rate: rate > 0 ? formatNumber(1000 / rate, meta.decimals, language) : '—',
                })}
          </p>
        </div>

        {/* Calculation details */}
        <button
          type="button"
          onClick={() => setDetailsOpen((v) => !v)}
          aria-expanded={detailsOpen}
          className="mt-3 flex w-full items-center justify-between rounded-lg px-1 py-1.5 text-[12px] font-medium text-[color:var(--text-secondary)] transition hover:text-[color:var(--text-primary)]"
        >
          <span>{t('detailToggle')}</span>
          <svg
            viewBox="0 0 24 24"
            className={`h-3.5 w-3.5 transition-transform ${detailsOpen ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {detailsOpen && (
          <div className="rise panel-inset space-y-2 p-3 text-[12px]">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[color:var(--text-muted)]">{t('detailMid')}</span>
              <span className="num font-mono text-[color:var(--text-secondary)]">
                {rate > 0 ? `${formatNumber(rate, meta.decimals, language)} MGA` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[color:var(--text-muted)]">{t('detailApplied')}</span>
              <span className="num font-mono text-[color:var(--text-primary)]">
                {calc.appliedRate > 0 ? `${formatNumber(calc.appliedRate, 2, language)} MGA` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[color:var(--text-muted)]">{t('detailSpread')}</span>
              <span className="num font-mono text-[color:var(--text-secondary)]">
                {calc.ready ? `${formatNumber(calc.feeMga, 0, language)} MGA` : '—'}
              </span>
            </div>
            <p className="border-t border-[color:var(--border-subtle)] pt-2 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
              {t('detailNote')}
            </p>
          </div>
        )}

        {/* Next step */}
        {calc.ready && (
          <div className="mt-4 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-3.5">
            <p className="text-[12px] font-semibold text-[color:var(--text-primary)]">
              {t('nextTitle')}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
              {t('nextBody')}
            </p>
            <a href="/wallet" className="btn btn-primary btn-sm mt-3 w-full no-underline">
              {t('nextCta')}
              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M5 12h13M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
          </div>
        )}
      </div>
    </section>
  );
}
