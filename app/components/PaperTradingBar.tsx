'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { formatNumber, type CurrencyCode, type PairQuote } from '../lib/fx';

const STORAGE_KEY = 'arx-paper-v1';
const INITIAL_BALANCE_MGA = 10_000_000;
const FEE_RATE = 0.0025; // 0.25 %, same indicative spread as the desk

interface Holding {
  qty: number;
  avgRate: number; // MGA paid per foreign unit
}

interface PaperTrade {
  id: string;
  side: 'buy' | 'sell';
  code: CurrencyCode;
  qty: number; // foreign units
  rate: number; // MGA per foreign unit applied
  totalMga: number;
  at: number;
}

interface PaperState {
  balanceMga: number;
  holdings: Partial<Record<CurrencyCode, Holding>>;
  trades: PaperTrade[];
}

const DEFAULT_STATE: PaperState = {
  balanceMga: INITIAL_BALANCE_MGA,
  holdings: {},
  trades: [],
};

interface PaperTradingBarProps {
  foreign: CurrencyCode;
  quote: PairQuote | null;
  quotes: Record<CurrencyCode, PairQuote> | null;
  liveDir?: 'up' | 'down' | 'flat';
}

export default function PaperTradingBar({
  foreign,
  quote,
  quotes,
  liveDir = 'flat',
}: PaperTradingBarProps) {
  const { t, tf, language } = useLanguage();
  const [paper, setPaper] = useState<PaperState>(DEFAULT_STATE);
  const [loaded, setLoaded] = useState(false);
  const [sheet, setSheet] = useState<'buy' | 'sell' | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [defaultBuyMga, setDefaultBuyMga] = useState<number>(1_000_000);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PaperState;
        if (parsed && typeof parsed.balanceMga === 'number') setPaper({ ...DEFAULT_STATE, ...parsed });
      }
    } catch {
      // Start from the default demo balance.
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(paper));
    } catch {
      // Persistence is best-effort.
    }
  }, [paper, loaded]);

  useEffect(() => () => {
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
  }, []);

  const holding = paper.holdings[foreign] ?? { qty: 0, avgRate: 0 };
  const bid = quote?.bidMga ?? 0;
  const ask = quote?.askMga ?? 0;

  const portfolio = useMemo(() => {
    let holdingsValue = 0;
    for (const [code, h] of Object.entries(paper.holdings)) {
      const rate = quotes?.[code as CurrencyCode]?.rateMga ?? h?.avgRate ?? 0;
      holdingsValue += (h?.qty ?? 0) * rate;
    }
    const total = paper.balanceMga + holdingsValue;
    const pnlPct = INITIAL_BALANCE_MGA > 0 ? ((total - INITIAL_BALANCE_MGA) / INITIAL_BALANCE_MGA) * 100 : 0;
    return { total, pnlPct, holdingsValue };
  }, [paper, quotes]);

  const parsedAmount = useMemo(() => {
    const v = Number(amountInput.replace(/[^\d.]/g, ''));
    return Number.isFinite(v) && v > 0 ? v : 0;
  }, [amountInput]);

  const calc = useMemo(() => {
    if (sheet === 'buy') {
      const feeMga = parsedAmount * FEE_RATE;
      const netMga = parsedAmount - feeMga;
      return { rate: ask, feeMga, receive: ask > 0 ? netMga / ask : 0, receiveCode: foreign, valid: parsedAmount > 0 && ask > 0 && parsedAmount <= paper.balanceMga };
    }
    const grossMga = parsedAmount * bid;
    const feeMga = grossMga * FEE_RATE;
    return { rate: bid, feeMga, receive: grossMga - feeMga, receiveCode: 'MGA', valid: parsedAmount > 0 && bid > 0 && parsedAmount <= holding.qty };
  }, [sheet, parsedAmount, ask, bid, paper.balanceMga, holding.qty, foreign]);

  function openSheet(side: 'buy' | 'sell') {
    setSheet(side);
    if (side === 'buy') setAmountInput(String(defaultBuyMga));
    else setAmountInput(holding.qty > 0 ? String(Math.floor(holding.qty * 0.25 * 100) / 100) : '');
  }

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
  }

  function execute() {
    if (!sheet || !calc.valid) return;
    const now = Date.now();
    const trade: PaperTrade = {
      id: `${now}-${Math.random().toString(36).slice(2, 6)}`,
      side: sheet,
      code: foreign,
      qty: sheet === 'buy' ? calc.receive : parsedAmount,
      rate: calc.rate,
      totalMga: sheet === 'buy' ? parsedAmount : calc.receive,
      at: now,
    };
    setPaper((prev) => {
      const next: PaperState = {
        balanceMga: prev.balanceMga,
        holdings: { ...prev.holdings },
        trades: [trade, ...prev.trades].slice(0, 20),
      };
      const current = next.holdings[foreign] ?? { qty: 0, avgRate: 0 };
      if (sheet === 'buy') {
        const newQty = current.qty + trade.qty;
        next.holdings[foreign] = {
          qty: newQty,
          avgRate: newQty > 0 ? (current.qty * current.avgRate + trade.qty * ask) / newQty : 0,
        };
        next.balanceMga = prev.balanceMga - parsedAmount;
      } else {
        const newQty = Math.max(0, current.qty - parsedAmount);
        if (newQty <= 0.000001) delete next.holdings[foreign];
        else next.holdings[foreign] = { ...current, qty: newQty };
        next.balanceMga = prev.balanceMga + calc.receive;
      }
      return next;
    });
    setSheet(null);
    showToast(t('orderDone'));
  }

  function resetDemo() {
    setPaper(DEFAULT_STATE);
    setSheet(null);
    showToast(t('resetPaper'));
  }

  const pnlPositive = portfolio.pnlPct >= 0;
  const mid = quote?.rateMga ?? (bid > 0 && ask > 0 ? (bid + ask) / 2 : 0);
  const dirColor =
    liveDir === 'up'
      ? 'var(--positive)'
      : liveDir === 'down'
        ? 'var(--negative)'
        : 'var(--text-primary)';
  const fmtMga = (v: number) => formatNumber(v, 0, language);

  return (
    <>
      {/* Bottom trading bar: prominent Current Trade value + default size + SELL / BUY */}
      <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 space-y-1.5 sm:inset-x-4">
        <div className="pointer-events-auto overflow-hidden rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)]/92 shadow-2xl backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
            <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto">
              <span className="flex h-7 items-center gap-1.5 rounded-lg bg-[color:var(--accent-soft)] px-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[color:var(--accent)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--accent)] pulse-dot" />
                {t('currentTrade')}
              </span>
              <span
                key={`${mid}`}
                className="price-flash num rounded px-1 font-mono text-[18px] font-extrabold tracking-tight sm:text-[22px]"
                style={{ color: dirColor }}
              >
                {liveDir === 'up' ? '▲ ' : liveDir === 'down' ? '▼ ' : ''}
                {mid > 0 ? formatNumber(mid, 2, language) : '—'}
              </span>
              <span className="text-[11px] font-bold text-[color:var(--text-muted)]">MGA</span>
            </div>

            <div className="flex w-full items-center justify-end gap-1.5 sm:w-auto">
              <span className="hidden text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)] sm:inline">
                {t('defaultTrade')}
              </span>
              <div className="flex items-center gap-0.5 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-0.5">
                {[500_000, 1_000_000, 5_000_000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDefaultBuyMga(preset)}
                    aria-pressed={defaultBuyMga === preset}
                    className={`num rounded-full px-2 py-1 font-mono text-[10px] font-bold transition ${
                      defaultBuyMga === preset
                        ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                        : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                    }`}
                  >
                    {preset >= 1_000_000 ? `${preset / 1_000_000}M` : `${preset / 1000}K`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)]/45 px-3 py-1 text-[10px] sm:px-4">
            <span className="truncate font-semibold text-[color:var(--text-primary)]">
              {t('paperPortfolio')} · {fmtMga(portfolio.total)} MGA
              <span className="ml-2 font-mono font-normal text-[color:var(--text-muted)]">
                ({t('defaultTrade')}: {fmtMga(defaultBuyMga)} MGA)
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="num hidden font-mono text-[color:var(--text-muted)] min-[420px]:inline">
                {foreign} {formatNumber(holding.qty, holding.qty >= 100 ? 0 : 2, language)}
              </span>
              <span
                className="num font-mono font-bold"
                style={{ color: pnlPositive ? 'var(--positive)' : 'var(--negative)' }}
              >
                {pnlPositive ? '+' : ''}
                {portfolio.pnlPct.toFixed(2)}%
              </span>
            </span>
          </div>
        </div>

        <div className="pointer-events-auto grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => openSheet('sell')}
            disabled={!loaded}
            className="flex h-[60px] flex-col items-center justify-center rounded-2xl border border-rose-400/35 text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
            style={{
              background: 'linear-gradient(180deg,#f43f5e 0%,#e11d48 55%,#be123c 100%)',
              boxShadow: '0 10px 28px -8px rgba(225,29,72,0.65), 0 1px 0 rgba(255,255,255,0.22) inset',
            }}
          >
            <span className="flex items-center gap-1.5 text-[16px] font-black uppercase tracking-wider leading-none sm:text-[17px]">
              <span>▼</span>
              {t('sellForeign')} {foreign}
            </span>
            <span className="num mt-1 font-mono text-[12px] font-bold tracking-tight opacity-95">
              {bid > 0 ? `${formatNumber(bid, 2, language)} MGA` : '—'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => openSheet('buy')}
            disabled={!loaded}
            className="flex h-[60px] flex-col items-center justify-center rounded-2xl border border-emerald-300/35 text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
            style={{
              background: 'linear-gradient(180deg,#10b981 0%,#059669 55%,#047857 100%)',
              boxShadow: '0 10px 28px -8px rgba(16,185,129,0.65), 0 1px 0 rgba(255,255,255,0.22) inset',
            }}
          >
            <span className="flex items-center gap-1.5 text-[16px] font-black uppercase tracking-wider leading-none sm:text-[17px]">
              <span>▲</span>
              {t('buyForeign')} {foreign}
            </span>
            <span className="num mt-1 font-mono text-[12px] font-bold tracking-tight opacity-95">
              {ask > 0 ? `${formatNumber(ask, 2, language)} MGA` : '—'}
            </span>
          </button>
        </div>
      </div>

      {/* Success toast */}
      {toast && (
        <div className="pointer-events-none absolute inset-x-0 top-[104px] z-[95] flex justify-center px-4">
          <p className="rounded-full bg-[color:var(--accent)] px-4 py-2 text-[12px] font-bold text-[color:var(--accent-ink)] shadow-xl" role="status">
            ✓ {toast}
          </p>
        </div>
      )}

      {/* Order sheet */}
      {sheet && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
          <button type="button" aria-label="Close" onClick={() => setSheet(null)} className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
          <div className="rise relative max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-5 sm:rounded-3xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  className="text-lg font-bold"
                  style={{ color: sheet === 'buy' ? '#2dd4bf' : '#fb7185' }}
                >
                  {sheet === 'buy' ? `${t('buyForeign')} ${foreign}` : `${t('sellForeign')} ${foreign}`}
                </h2>
                <p className="mt-0.5 text-[11px] text-[color:var(--text-muted)]">{t('paperDemoNote')}</p>
              </div>
              <button
                type="button"
                onClick={() => setSheet(null)}
                aria-label="Close"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[color:var(--border-subtle)] text-[color:var(--text-secondary)]"
              >
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>

            {/* Account snapshot */}
            <div className="mt-4 grid grid-cols-3 gap-1.5 text-center">
              <div className="panel-inset px-2 py-2">
                <p className="text-[9px] uppercase tracking-wider text-[color:var(--text-muted)]">{t('wBalance')}</p>
                <p className="num mt-0.5 truncate font-mono text-[12px] font-semibold text-[color:var(--text-primary)]">
                  {fmtMga(paper.balanceMga)}
                </p>
              </div>
              <div className="panel-inset px-2 py-2">
                <p className="text-[9px] uppercase tracking-wider text-[color:var(--text-muted)]">{foreign}</p>
                <p className="num mt-0.5 truncate font-mono text-[12px] font-semibold text-[color:var(--text-primary)]">
                  {formatNumber(holding.qty, holding.qty >= 100 ? 0 : 2, language)}
                </p>
              </div>
              <div className="panel-inset px-2 py-2">
                <p className="text-[9px] uppercase tracking-wider text-[color:var(--text-muted)]">P&L</p>
                <p
                  className="num mt-0.5 truncate font-mono text-[12px] font-semibold"
                  style={{ color: pnlPositive ? 'var(--positive)' : 'var(--negative)' }}
                >
                  {pnlPositive ? '+' : ''}
                  {portfolio.pnlPct.toFixed(2)}%
                </p>
              </div>
            </div>

            {/* Amount */}
            <div className="mt-4">
              <label htmlFor="paper-amount" className="field-label">
                {sheet === 'buy' ? t('wAmount') : tf('amountForeign', { code: foreign })}
              </label>
              <input
                id="paper-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value.replace(/[^\d.]/g, ''))}
                className="field num font-mono text-lg font-semibold"
                placeholder={sheet === 'buy' ? '1000000' : formatNumber(holding.qty, 2, language)}
              />
              <div className="mt-2 grid grid-cols-4 gap-1.5">
                {sheet === 'buy'
                  ? [100_000, 500_000, 1_000_000, 5_000_000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmountInput(String(preset))}
                        className="num rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] py-1.5 font-mono text-[11px] text-[color:var(--text-secondary)]"
                      >
                        {fmtMga(preset)}
                      </button>
                    ))
                  : [25, 50, 75, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setAmountInput(String(Math.floor(holding.qty * (pct / 100) * 100) / 100))}
                        className="num rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] py-1.5 font-mono text-[11px] text-[color:var(--text-secondary)]"
                      >
                        {pct}%
                      </button>
                    ))}
              </div>
            </div>

            {/* Summary */}
            <div className="panel-inset mt-4 space-y-1.5 p-3 text-[12px]">
              <div className="flex justify-between gap-3">
                <span className="text-[color:var(--text-muted)]">{t('indicativeRate')}</span>
                <span className="num font-mono text-[color:var(--text-primary)]">
                  {calc.rate > 0 ? `${formatNumber(calc.rate, 2, language)} MGA` : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[color:var(--text-muted)]">{t('estimatedFee')}</span>
                <span className="num font-mono text-[color:var(--text-secondary)]">
                  {parsedAmount > 0 ? `${fmtMga(calc.feeMga)} MGA` : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-3 border-t border-[color:var(--border-subtle)] pt-1.5">
                <span className="text-[color:var(--text-muted)]">{t(sheet === 'buy' ? 'youReceive' : 'youReceive')} ({calc.receiveCode})</span>
                <span className="num font-mono font-semibold text-[color:var(--text-primary)]">
                  {parsedAmount > 0
                    ? `${formatNumber(calc.receive, calc.receiveCode === 'MGA' ? 0 : 2, language)} ${calc.receiveCode}`
                    : '—'}
                </span>
              </div>
            </div>

            {!calc.valid && parsedAmount > 0 && (
              <p className="mt-2 text-center text-[12px] font-medium" style={{ color: 'var(--negative)' }} role="alert">
                {sheet === 'buy' ? t('insufficientMga') : t('insufficientForeign')}
              </p>
            )}

            <button
              type="button"
              onClick={execute}
              disabled={!calc.valid}
              className="mt-4 h-[50px] w-full rounded-2xl text-[15px] font-bold text-white shadow-lg transition active:scale-[0.99] disabled:opacity-40"
              style={{
                background: sheet === 'buy'
                  ? 'linear-gradient(180deg,#0d9488,#0f766e)'
                  : 'linear-gradient(180deg,#f0524f,#d92d20)',
              }}
            >
              {sheet === 'buy' ? `${t('buyForeign')} ${foreign}` : `${t('sellForeign')} ${foreign}`}
            </button>

            {paper.trades.length > 0 && (
              <div className="mt-4 border-t border-[color:var(--border-subtle)] pt-3">
                {paper.trades.slice(0, 3).map((trade) => (
                  <p key={trade.id} className="num flex justify-between py-0.5 font-mono text-[11px] text-[color:var(--text-muted)]">
                    <span style={{ color: trade.side === 'buy' ? 'var(--positive)' : 'var(--negative)' }}>
                      {trade.side === 'buy' ? t('buyForeign') : t('sellForeign')} {trade.code}
                    </span>
                    <span>
                      {formatNumber(trade.qty, 2, language)} @{formatNumber(trade.rate, 2, language)}
                    </span>
                  </p>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={resetDemo}
              className="mt-3 w-full text-center text-[11px] text-[color:var(--text-muted)] transition hover:text-[color:var(--text-primary)]"
            >
              {t('resetPaper')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
