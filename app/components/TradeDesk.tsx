'use client';

import { useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import {
  CORRIDORS,
  currencyName,
  formatNumber,
  type CurrencyCode,
  type PairQuote,
} from '../lib/fx';

interface TradeDeskProps {
  quotes: Record<CurrencyCode, PairQuote> | null;
  selectedCurrency: CurrencyCode;
  onSelectCurrency: (code: CurrencyCode) => void;
}

type Side = 'BUY' | 'SELL';
type ChannelId = 'mid' | 'swift' | 'mobile' | 'cash';

interface SavedQuote {
  id: string;
  currency: CurrencyCode;
  side: Side;
  foreignAmount: number;
  mgaTotal: number;
  lockedRate: number;
  channel: ChannelId;
  createdAt: number;
}

const CHANNEL_SPREADS: Record<ChannelId, { ratio: number; key: string }> = {
  mid: { ratio: 0.0025, key: 'channelMid' },
  swift: { ratio: 0.0065, key: 'channelSwift' },
  mobile: { ratio: 0.012, key: 'channelMobile' },
  cash: { ratio: 0.009, key: 'channelCash' },
};

const STORAGE_KEY = 'arx-mga-blotter-v1';

export default function TradeDesk({
  quotes,
  selectedCurrency,
  onSelectCurrency,
}: TradeDeskProps) {
  const { t, language } = useLanguage();
  const [side, setSide] = useState<Side>('BUY');
  const [channel, setChannel] = useState<ChannelId>('mid');
  const [amountInput, setAmountInput] = useState<string>('1000');
  const [savedQuotes, setSavedQuotes] = useState<SavedQuote[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedQuote[];
        if (Array.isArray(parsed)) setSavedQuotes(parsed);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const persistQuotes = (next: SavedQuote[]) => {
    setSavedQuotes(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  };

  const meta = useMemo(
    () => CORRIDORS.find((c) => c.code === selectedCurrency) ?? CORRIDORS[0],
    [selectedCurrency]
  );

  const quote = quotes?.[selectedCurrency] ?? null;
  const parsedAmount = Math.max(0, Number(amountInput.replace(/[^\d.]/g, '')) || 0);
  const spreadRatio = CHANNEL_SPREADS[channel].ratio;

  const calculation = useMemo(() => {
    if (!quote || quote.rateMga <= 0) {
      return { spot: 0, deskRate: 0, spreadMga: 0, netMga: 0 };
    }

    const spot = quote.rateMga;
    // BUY foreign: you pay slightly above spot. SELL foreign: you receive slightly below spot.
    const deskRate = side === 'BUY' ? spot * (1 + spreadRatio) : spot * (1 - spreadRatio);
    const midTotal = parsedAmount * spot;
    const netMga = parsedAmount * deskRate;
    const spreadMga = Math.abs(netMga - midTotal);

    return { spot, deskRate, spreadMga, netMga };
  }, [quote, parsedAmount, side, spreadRatio]);

  const handleSaveQuote = () => {
    if (!quote || parsedAmount <= 0 || calculation.deskRate <= 0) return;

    const item: SavedQuote = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      currency: selectedCurrency,
      side,
      foreignAmount: parsedAmount,
      mgaTotal: calculation.netMga,
      lockedRate: calculation.deskRate,
      channel,
      createdAt: Date.now(),
    };

    persistQuotes([item, ...savedQuotes].slice(0, 12));
    setToast(t('quoteSaved'));
    setTimeout(() => setToast(null), 2200);
  };

  return (
    <div className="panel-flat p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[color:var(--border-subtle)] pb-3">
        <div>
          <h3 className="text-sm font-semibold tracking-wide text-[color:var(--text-primary)]">
            {t('deskTitle')}
          </h3>
          <p className="mt-0.5 text-[11px] text-[color:var(--text-muted)]">{t('deskSub')}</p>
        </div>
        <span className="badge">{currencyName(meta, language)}</span>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
        {/* Form side */}
        <div>
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-1">
            <button
              type="button"
              onClick={() => setSide('BUY')}
              aria-pressed={side === 'BUY'}
              className={`min-h-9 rounded-lg px-2 text-[12px] font-semibold transition ${
                side === 'BUY'
                  ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                  : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
              }`}
            >
              {t('buyForeign')} {selectedCurrency}
            </button>
            <button
              type="button"
              onClick={() => setSide('SELL')}
              aria-pressed={side === 'SELL'}
              className={`min-h-9 rounded-lg px-2 text-[12px] font-semibold transition ${
                side === 'SELL'
                  ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                  : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
              }`}
            >
              {t('sellForeign')} {selectedCurrency}
            </button>
          </div>

          <div className="mt-3">
            <label htmlFor="sim-amount" className="field-label">
              {t('amount')}
            </label>
            <div className="flex items-stretch overflow-hidden rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] focus-within:border-[color:var(--accent)]">
              <input
                id="sim-amount"
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value.replace(/[^\d.]/g, ''))}
                className="num w-full bg-transparent px-3 py-2.5 font-mono text-base text-[color:var(--text-primary)] outline-none placeholder:text-[color:var(--text-muted)]"
                placeholder="1000"
              />
              <select
                value={selectedCurrency}
                onChange={(e) => onSelectCurrency(e.target.value as CurrencyCode)}
                aria-label={t('selectCurrency')}
                className="border-l border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-2.5 text-xs font-semibold text-[color:var(--text-primary)] outline-none"
              >
                {CORRIDORS.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-3">
            <span className="mb-1.5 block text-[11px] text-[color:var(--text-muted)]">
              {t('quickAmounts')}
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {meta.quickAmounts.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setAmountInput(String(preset))}
                  className="num rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] py-1.5 font-mono text-[11px] text-[color:var(--text-secondary)] transition hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]"
                >
                  {formatNumber(preset, 0, language)}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3">
            <label htmlFor="settlement-channel" className="field-label">
              {t('settlementChannel')}
            </label>
            <select
              id="settlement-channel"
              value={channel}
              onChange={(e) => setChannel(e.target.value as ChannelId)}
              className="field text-[13px]"
            >
              {(Object.keys(CHANNEL_SPREADS) as ChannelId[]).map((id) => (
                <option key={id} value={id}>
                  {t(CHANNEL_SPREADS[id].key)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Result side */}
        <div className="flex flex-col">
          <div className="panel-inset space-y-2 p-3 text-[12px]">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[color:var(--text-muted)]">{t('midMarketRef')}</span>
              <span className="num font-mono text-[color:var(--text-secondary)]">
                {quote ? `${formatNumber(calculation.spot, meta.decimals, language)} MGA` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[color:var(--text-muted)]">{t('indicativeRate')}</span>
              <span className="num font-mono text-[color:var(--text-primary)]">
                {quote ? `${formatNumber(calculation.deskRate, meta.decimals, language)} MGA` : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[color:var(--text-muted)]">{t('estimatedFee')}</span>
              <span className="num font-mono text-[color:var(--text-secondary)]">
                {quote ? `${formatNumber(calculation.spreadMga, 0, language)} MGA` : '—'}
              </span>
            </div>
            <div className="border-t border-[color:var(--border-subtle)] pt-2.5">
              <p className="text-[11px] text-[color:var(--text-secondary)]">
                {side === 'BUY' ? t('youPay') : t('youReceive')}
              </p>
              <p className="num mt-0.5 font-mono text-2xl font-semibold text-[color:var(--text-primary)]">
                {quote ? `${formatNumber(calculation.netMga, 0, language)} MGA` : '—'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSaveQuote}
            disabled={!quote || parsedAmount <= 0}
            className="btn btn-primary mt-3 w-full"
          >
            {t('saveQuote')}
          </button>

          {toast && (
            <p className="mt-2 text-center text-[11px] text-[color:var(--accent)]" role="status">
              {toast}
            </p>
          )}

          <p className="mt-auto pt-3 text-[10px] leading-relaxed text-[color:var(--text-muted)]">
            {t('detailNote')}
          </p>
        </div>
      </div>

      {/* Saved simulations */}
      <details className="mt-4 border-t border-[color:var(--border-subtle)] pt-3">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[12px] font-medium text-[color:var(--text-secondary)] [&::-webkit-details-marker]:hidden">
          <span>
            {t('blotterTitle')}
            {savedQuotes.length > 0 ? ` (${savedQuotes.length})` : ''}
          </span>
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>

        <div className="mt-3">
          {savedQuotes.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[color:var(--border-subtle)] px-3 py-4 text-center text-[11px] text-[color:var(--text-muted)]">
              {t('blotterEmpty')}
            </p>
          ) : (
            <div className="space-y-2">
              {savedQuotes.map((item) => {
                const liveSpot = quotes?.[item.currency]?.rateMga ?? null;
                const diffPct =
                  liveSpot && item.lockedRate > 0
                    ? ((liveSpot - item.lockedRate) / item.lockedRate) *
                      100 *
                      (item.side === 'BUY' ? 1 : -1)
                    : null;
                const isGain = typeof diffPct === 'number' && diffPct >= 0;

                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectCurrency(item.currency)}
                    className="block w-full rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-2.5 text-left text-xs transition hover:border-[color:var(--border-strong)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <span className="rounded border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-medium text-[color:var(--text-secondary)]">
                          {item.side === 'BUY' ? t('buyForeign') : t('sellForeign')}
                        </span>
                        <span className="num font-medium text-[color:var(--text-primary)]">
                          {formatNumber(item.foreignAmount, 0, language)} {item.currency}
                        </span>
                      </span>
                      <span className="num font-mono text-[color:var(--text-secondary)]">
                        {formatNumber(item.mgaTotal, 0, language)} MGA
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[10px] text-[color:var(--text-muted)]">
                      <span className="num font-mono">
                        @{formatNumber(item.lockedRate, 2, language)}
                      </span>
                      {typeof diffPct === 'number' && (
                        <span
                          className="num font-mono"
                          style={{ color: isGain ? 'var(--positive)' : 'var(--negative)' }}
                        >
                          {isGain ? '+' : ''}
                          {diffPct.toFixed(2)}%
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => persistQuotes([])}
                className="mt-1 text-[11px] text-[color:var(--text-muted)] transition hover:text-[color:var(--text-primary)]"
              >
                {t('clearBlotter')}
              </button>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
