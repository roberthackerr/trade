'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '../contexts/LanguageContext';
import { useNotifications, type AppNotification } from '../contexts/NotificationContext';
import { useMarket } from '../contexts/MarketContext';
import { formatNumber } from '../lib/fx';
import { fromMga, mgaRateOf, type AnyCurrency } from '../lib/pairs';

function NotificationTypeIcon({ type }: { type: string }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.1,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'h-3.5 w-3.5',
    'aria-hidden': true,
  };
  if (type === 'gain') {
    return (
      <svg {...common}>
        <path d="M4 16.5 9.5 11l3.5 3.5L20 7" />
        <path d="M15 7h5v5" />
      </svg>
    );
  }
  if (type === 'loss') {
    return (
      <svg {...common}>
        <path d="M4 7.5 9.5 13l3.5-3.5L20 17" />
        <path d="M15 17h5v-5" />
      </svg>
    );
  }
  if (type === 'deposit') {
    return (
      <svg {...common}>
        <path d="M12 4v11m0 0 4-4m-4 4-4-4" />
        <path d="M4 19h16" />
      </svg>
    );
  }
  if (type === 'withdrawal_paid' || type === 'withdrawal_approved') {
    return (
      <svg {...common}>
        <path d="M12 15V4m0 0 4 4m-4-4L8 8" />
        <path d="M4 19h16" />
      </svg>
    );
  }
  if (type.includes('rejected')) {
    return (
      <svg {...common}>
        <path d="M12 7v6M12 16.5v.5" />
        <circle cx="12" cy="12" r="8.5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
      <path d="M10 20a2 2 0 0 0 4 0" />
    </svg>
  );
}

function iconStyle(type: string): { background: string; color: string } {
  if (type === 'gain') {
    return {
      background: 'color-mix(in srgb, var(--positive) 18%, transparent)',
      color: 'var(--positive)',
    };
  }
  if (type === 'loss' || type.includes('rejected')) {
    return {
      background: 'color-mix(in srgb, var(--negative) 16%, transparent)',
      color: 'var(--negative)',
    };
  }
  return { background: 'var(--accent-soft)', color: 'var(--accent)' };
}

export default function NotificationBell() {
  const { t, language } = useLanguage();
  const { notifications, unread, authed, markAllRead, refresh } = useNotifications();
  const { quotes, walletCurrency } = useMarket();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!authed) return null;

  const dateLocale = language === 'en' ? 'en-GB' : language === 'mg' ? 'fr-MG' : 'fr-FR';
  const formatDate = (seconds: number) =>
    new Date(seconds * 1000).toLocaleString(dateLocale, {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      void refresh();
      if (unread > 0) void markAllRead();
    }
  };

  const row = (item: AppNotification) => {
    // Equivalent in the user's own wallet currency (older notifications may
    // have been stored in USD / the pair's quote currency).
    let equivalent: string | null = null;
    if (
      typeof item.amount_micro === 'number' &&
      item.currency &&
      item.currency !== walletCurrency
    ) {
      const units = item.amount_micro / 1_000_000;
      const rateMga = mgaRateOf(quotes, item.currency as AnyCurrency);
      if (rateMga > 0) {
        const converted = fromMga(Math.abs(units) * rateMga, quotes, walletCurrency);
        const dec =
          walletCurrency === 'MGA'
            ? 0
            : Math.abs(converted) >= 1000
              ? 0
              : Math.abs(converted) >= 1
                ? 2
                : 6;
        equivalent = `≈ ${units >= 0 ? '+' : '−'}${formatNumber(converted, dec, language)} ${walletCurrency}`;
      }
    }
    const content = (
      <>
        <span
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full"
          style={iconStyle(item.type)}
        >
          <NotificationTypeIcon type={item.type} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold text-[color:var(--text-primary)]">
              {item.title}
            </span>
            {item.is_read === 0 && (
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-[color:var(--accent)]" />
            )}
          </span>
          {item.body && (
            <span className="mt-0.5 block text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
              {item.body}
            </span>
          )}
          {equivalent && (
            <span className="num mt-0.5 block font-mono text-[11px] font-semibold text-[color:var(--accent)]">
              {equivalent}
            </span>
          )}
          <span className="num mt-1 block font-mono text-[10px] text-[color:var(--text-muted)]">
            {formatDate(item.created_at)}
          </span>
        </span>
      </>
    );
    const className =
      'flex items-start gap-2.5 px-4 py-3 transition hover:bg-[color:var(--bg-hover)] no-underline';
    const safeLink =
      item.link && item.link.startsWith('/') && !item.link.startsWith('//') ? item.link : null;
    return safeLink ? (
      <a key={item.id} href={safeLink} className={className} onClick={() => setOpen(false)}>
        {content}
      </a>
    ) : (
      <div key={item.id} className={className}>
        {content}
      </div>
    );
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-label={t('notifications')}
        aria-expanded={open}
        title={t('notifications')}
        className={`relative grid h-8 w-8 place-items-center rounded-lg border transition sm:h-9 sm:w-9 ${
          open
            ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
            : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]'
        }`}
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
          <path d="M10 20a2 2 0 0 0 4 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-1.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#ef4444] px-1 text-[10px] font-bold text-white shadow">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open &&
        mounted &&
        createPortal(
          <>
            <button
              type="button"
              aria-label={t('wClose')}
              className="fixed inset-0 z-[90] cursor-default bg-black/55 backdrop-blur-[2px]"
              onClick={() => setOpen(false)}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('notifications')}
              className="rise fixed left-1/2 top-1/2 z-[95] flex max-h-[82vh] w-[min(92vw,420px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-3xl border border-[color:var(--border-strong)] bg-[color:var(--bg-elevated)] shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-[color:var(--border-subtle)] px-4 py-3">
                <p className="text-sm font-semibold text-[color:var(--text-primary)]">
                  {t('notifications')}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={unread === 0}
                    onClick={() => void markAllRead()}
                    className="text-[11px] font-semibold text-[color:var(--accent)] transition hover:underline disabled:opacity-40"
                  >
                    {t('markAllRead')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label={t('wClose')}
                    className="grid h-7 w-7 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-secondary)] transition hover:text-[color:var(--text-primary)]"
                  >
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                </div>
              </div>
              {notifications.length === 0 ? (
                <p className="px-4 py-10 text-center text-[12px] text-[color:var(--text-muted)]">
                  {t('noNotifications')}
                </p>
              ) : (
                <div className="min-h-0 flex-1 divide-y divide-[color:var(--border-subtle)] overflow-y-auto">
                  {notifications.map(row)}
                </div>
              )}
              <a
                href="/wallet/history"
                onClick={() => setOpen(false)}
                className="block border-t border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-4 py-2.5 text-center text-[12px] font-semibold text-[color:var(--accent)] no-underline transition hover:underline"
              >
                {t('wHistory')}
              </a>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}
