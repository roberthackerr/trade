'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH, formatNumber } from '../lib/fx';
import { explorerTxUrl, OPERATOR_LABELS, type MobileMoneyOperator } from '../lib/wallet-shared';

type WalletUser = { id: string; email: string; name: string };

type WalletRequest = {
  id: string;
  kind: 'deposit' | 'withdrawal';
  amount: number;
  amount_micro?: number | null;
  currency?: string;
  fee: number;
  net_amount: number;
  operator: string;
  reference: string | null;
  phone: string | null;
  account_name: string | null;
  address?: string | null;
  network?: string | null;
  network_id?: string | null;
  memo?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  rejection_reason: string | null;
  created_at: number;
};

type TradeView = {
  id: string;
  base: string;
  quote: string;
  side: 'buy' | 'sell';
  amount: number;
  quoteAmount: number;
  rate: number;
  totalMga: number;
  createdAt: number;
  expiresAt?: number | null;
  expiryStatus?: 'open' | 'closed' | 'cancelled' | null;
  closeRate?: number | null;
};

type DemoState = {
  balance: number;
  trades?: TradeView[];
};

type Filter = 'all' | 'transfers' | 'trades';

async function readJson<T>(response: Response): Promise<T> {
  const raw = await response.text();
  let data: (T & { error?: string }) | null = null;
  if (response.ok && raw) {
    try {
      data = JSON.parse(raw) as T & { error?: string };
    } catch {
      data = null;
    }
  }
  if (!data) {
    if (response.status === 401) return {} as T;
    throw new Error(`Réponse serveur invalide (${response.status}).`);
  }
  if (!response.ok) throw new Error(data.error ?? `Erreur HTTP ${response.status}`);
  return data;
}

const STATUS_STYLES: Record<WalletRequest['status'], { color: string; bg: string }> = {
  pending: {
    color: 'var(--warning)',
    bg: 'color-mix(in srgb, var(--warning) 12%, transparent)',
  },
  approved: {
    color: 'var(--info)',
    bg: 'color-mix(in srgb, var(--info) 12%, transparent)',
  },
  rejected: {
    color: 'var(--negative)',
    bg: 'color-mix(in srgb, var(--negative) 12%, transparent)',
  },
  paid: {
    color: 'var(--positive)',
    bg: 'color-mix(in srgb, var(--positive) 12%, transparent)',
  },
};

export default function WalletHistoryPanel() {
  const { t, language } = useLanguage();
  const [user, setUser] = useState<WalletUser | null | undefined>(undefined);
  const [requests, setRequests] = useState<WalletRequest[]>([]);
  const [trades, setTrades] = useState<TradeView[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const userSeenRef = useRef(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const me = await readJson<{ user?: WalletUser | null }>(
        await fetch(`${API_BASE_PATH}/api/auth/me`, { cache: 'no-store' }),
      );
      if (!me?.user) {
        userSeenRef.current = false;
        setUser(null);
        setLoading(false);
        return;
      }
      userSeenRef.current = true;
      setUser(me.user);
      const data = await readJson<{
        requests?: WalletRequest[];
        trades?: TradeView[];
        demoMode?: boolean;
        demo?: DemoState | null;
      }>(await fetch(`${API_BASE_PATH}/api/wallet`, { cache: 'no-store' }));
      const activeDemo = data.demoMode === true && !!data.demo;
      setDemoMode(activeDemo);
      setRequests(data.requests ?? []);
      setTrades(activeDemo ? data.demo?.trades ?? [] : data.trades ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impossible de charger l’historique.');
      // Transient failure before we know the session: retry instead of
      // rendering a signed-out/empty history.
      if (!userSeenRef.current) window.setTimeout(() => setRetryTick((n) => n + 1), 2500);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, retryTick]);

  const statusLabels: Record<WalletRequest['status'], string> = useMemo(
    () => ({
      pending: t('wStatusPending'),
      approved: t('wStatusApproved'),
      rejected: t('wStatusRejected'),
      paid: t('wStatusPaid'),
    }),
    [t],
  );

  const pendingTransfers = requests.filter((r) => r.status === 'pending').length;
  const dateLocale = language === 'en' ? 'en-GB' : 'fr-FR';

  const filters: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: t('wHistoryFilterAll'), count: requests.length + trades.length },
    { id: 'transfers', label: t('wHistoryFilterTransfers'), count: requests.length },
    { id: 'trades', label: t('wHistoryFilterTrades'), count: trades.length },
  ];

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-12 w-40 animate-pulse rounded-xl bg-[color:var(--bg-elevated)]" />
        <div className="h-44 w-full animate-pulse rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]" />
        <div className="h-64 w-full animate-pulse rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]" />
      </div>
    );
  }

  if (user === null) {
    return (
      <section className="panel panel-pad mx-auto max-w-lg text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5M12 7v5l3 2" />
          </svg>
        </span>
        <h2 className="mt-4 text-xl font-semibold text-[color:var(--text-primary)]">{t('wLoginTitle')}</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[color:var(--text-secondary)]">
          {t('wLoginBody')}
        </p>
        <a href="/login?next=%2Fwallet%2Fhistory" className="btn btn-primary mt-6 no-underline">
          {t('wLoginCta')}
        </a>
      </section>
    );
  }

  const showTransfers = filter === 'all' || filter === 'transfers';
  const showTrades = filter === 'all' || filter === 'trades';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a
          href="/wallet"
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[color:var(--text-secondary)] no-underline transition hover:text-[color:var(--text-primary)]"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
          {t('navWallet')}
        </a>
        <button
          type="button"
          onClick={() => void load()}
          className="btn btn-secondary btn-sm"
        >
          {t('wSync')}
        </button>
      </div>

      <section className="panel-flat flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight text-[color:var(--text-primary)] sm:text-xl">
            {t('wHistory')}
          </h1>
          <p className="mt-0.5 text-[12px] text-[color:var(--text-muted)]">{t('wHistorySub')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2.5 py-1 font-medium text-[color:var(--text-secondary)]">
            {requests.length} {t('wHistoryFilterTransfers')}
          </span>
          {pendingTransfers > 0 && (
            <span
              className="rounded-full px-2.5 py-1 font-semibold"
              style={{
                color: 'var(--warning)',
                background: 'color-mix(in srgb, var(--warning) 12%, transparent)',
              }}
            >
              {pendingTransfers} × {t('wStatusPending')}
            </span>
          )}
          {demoMode && (
            <span
              className="rounded-full px-2.5 py-1 font-mono text-[10px] font-black uppercase tracking-wider"
              style={{ background: 'color-mix(in srgb, #f59e0b 18%, transparent)', color: '#f59e0b' }}
            >
              {t('demoBadge')}
            </span>
          )}
        </div>
      </section>

      {error && (
        <p
          role="alert"
          className="rounded-xl border px-3 py-2.5 text-sm"
          style={{
            borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
            background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
            color: 'var(--text-primary)',
          }}
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={t('wHistory')}>
        {filters.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={filter === item.id}
            onClick={() => setFilter(item.id)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition ${
              filter === item.id
                ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
            }`}
          >
            {item.label}
            <span className="num font-mono text-[10px] opacity-70">{item.count}</span>
          </button>
        ))}
      </div>

      {showTransfers && (
        <section className="panel rise overflow-hidden">
          <div className="border-b border-[color:var(--border-subtle)] px-5 py-3.5">
            <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">
              {t('wHistoryFilterTransfers')}
            </h2>
          </div>
          {requests.length === 0 ? (
            <p className="p-5 text-sm text-[color:var(--text-muted)]">{t('wNoRequests')}</p>
          ) : (
            <ul className="divide-y divide-[color:var(--border-subtle)]">
              {requests.map((item) => {
                const style = STATUS_STYLES[item.status];
                const isCrypto = item.operator === 'crypto';
                return (
                  <li
                    key={item.id}
                    className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl"
                        style={{
                          background:
                            item.kind === 'deposit'
                              ? 'color-mix(in srgb, var(--positive) 14%, transparent)'
                              : 'color-mix(in srgb, var(--negative) 12%, transparent)',
                          color: item.kind === 'deposit' ? 'var(--positive)' : 'var(--negative)',
                        }}
                      >
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          {item.kind === 'deposit' ? (
                            <path d="M12 5v14m-6-6 6 6 6-6" />
                          ) : (
                            <path d="M12 19V5m-6 6 6-6 6 6" />
                          )}
                        </svg>
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[color:var(--text-primary)]">
                          {isCrypto
                            ? `${item.kind === 'deposit' ? t('cryptoDeposit') : t('cryptoWithdraw')} · ${item.currency ?? ''}`
                            : `${item.kind === 'deposit' ? t('wDeposit') : t('wWithdraw')} · ${
                                OPERATOR_LABELS[item.operator as MobileMoneyOperator] ?? item.operator
                              }`}
                        </p>
                        <p className="mt-1 truncate text-[11px] text-[color:var(--text-muted)]">
                          {new Date(item.created_at * 1000).toLocaleString(dateLocale)}
                          {item.network ? ` · ${item.network}` : ''}
                          {item.reference ? ` · ${item.reference}` : ''}
                          {item.phone ? ` · ${item.phone}` : ''}
                        </p>
                        {item.address && (
                          <p className="mt-1 break-all font-mono text-[11px] text-[color:var(--text-muted)]">
                            {item.address}
                            {item.memo ? ` · ${item.memo}` : ''}
                          </p>
                        )}
                        {isCrypto && item.kind === 'withdrawal' && item.status === 'paid' && item.reference &&
                          explorerTxUrl(item.network_id ?? item.network, item.reference) && (
                          <p className="mt-1 text-[11px]">
                            <a
                              href={explorerTxUrl(item.network_id ?? item.network, item.reference) ?? undefined}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-[color:var(--accent)] underline"
                            >
                              {t('cryptoExplorer')} ↗
                            </a>
                          </p>
                        )}
                        {item.rejection_reason && (
                          <p className="mt-1 text-[11px] text-[color:var(--negative)]">
                            {item.rejection_reason}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-4 pl-12 sm:justify-end sm:pl-0">
                      <p className="num font-mono text-sm text-[color:var(--text-secondary)]">
                        {item.currency && item.currency !== 'MGA' && item.amount_micro
                          ? `${formatNumber(
                              item.amount_micro / 1_000_000,
                              item.amount_micro / 1_000_000 >= 100 ? 2 : 4,
                              language,
                            )} ${item.currency}`
                          : `${formatNumber(item.amount, 0, language)} Ar`}
                      </p>
                      <span
                        className="rounded-full px-2.5 py-1 text-[11px] font-medium"
                        style={{ color: style.color, background: style.bg }}
                      >
                        {statusLabels[item.status]}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {showTrades && (
        <section className="panel rise overflow-hidden">
          <div className="border-b border-[color:var(--border-subtle)] px-5 py-3.5">
            <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
              {t('tradeHistory')}
              {demoMode && (
                <span
                  className="rounded-md px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wider"
                  style={{ background: 'color-mix(in srgb, #f59e0b 18%, transparent)', color: '#f59e0b' }}
                >
                  {t('demoBadge')}
                </span>
              )}
            </h2>
          </div>
          {trades.length === 0 ? (
            <p className="p-5 text-sm text-[color:var(--text-muted)]">{t('wHistoryEmpty')}</p>
          ) : (
            <ul className="divide-y divide-[color:var(--border-subtle)]">
              {trades.map((trade) => (
                <li
                  key={trade.id}
                  className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[color:var(--text-primary)]">
                      <span style={{ color: trade.side === 'buy' ? 'var(--positive)' : 'var(--negative)' }}>
                        {trade.side === 'buy' ? t('buyTrade') : t('sellTrade')}
                      </span>{' '}
                      {formatNumber(trade.amount, trade.amount >= 100 ? 0 : 2, language)} {trade.base}
                      {' / '}
                      {trade.quote}
                    </p>
                    <p className="mt-0.5 text-[11px] text-[color:var(--text-muted)]">
                      {new Date(trade.createdAt * 1000).toLocaleString(dateLocale)}
                      {' · '}
                      1 {trade.base} = {formatNumber(trade.rate, trade.rate >= 100 ? 2 : 4, language)} {trade.quote}
                    </p>
                    {trade.expiresAt && trade.expiryStatus && (
                      <p className="mt-0.5 text-[11px] font-semibold text-[color:var(--text-muted)]">
                        ⏱ {t('durationExpires')}{' '}
                        {new Date(trade.expiresAt * 1000).toLocaleString(dateLocale)}
                        {' · '}
                        {trade.expiryStatus === 'closed'
                          ? `${t('expiryAutoClosed')}${trade.closeRate ? ` @ ${formatNumber(trade.closeRate, trade.closeRate >= 100 ? 2 : 4, language)} ${trade.quote}` : ''}`
                          : trade.expiryStatus === 'cancelled'
                            ? t('expiryCancelled')
                            : t('durationNone')}
                      </p>
                    )}
                  </div>
                  <p className="num font-mono text-sm text-[color:var(--text-secondary)]">
                    {trade.side === 'buy' ? '−' : '+'}
                    {formatNumber(trade.quoteAmount, trade.quote === 'MGA' ? 0 : 2, language)} {trade.quote}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {((showTransfers && requests.length === 0) || (showTrades && trades.length === 0)) &&
        filter !== 'all' && (
          <p className="panel-flat px-4 py-3 text-[12px] text-[color:var(--text-muted)]">
            {t('wHistoryEmpty')}
          </p>
        )}
    </div>
  );
}
