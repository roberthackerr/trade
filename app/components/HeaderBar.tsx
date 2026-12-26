'use client';

import { useEffect, useState } from 'react';
import { useLanguage, type Language } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { useMarket } from '../contexts/MarketContext';
import {
  API_BASE_PATH,
  FEATURED_CODES,
  formatNumber,
  type AssetCode,
} from '../lib/fx';
import { currencyMeta } from '../lib/pairs';
import { normalizePath } from './AppShell';
import NotificationBell from './NotificationBell';
import BrandLogo, { BrandWordmark } from './BrandLogo';

type SessionUser = {
  id: string;
  email: string;
  name: string;
  is_admin?: number;
  demo_mode?: number;
} | null;

function getAntananarivoStatus() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Indian/Antananarivo',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;

  const hour = Number(map.hour ?? 0);
  const minute = Number(map.minute ?? 0);
  const weekday = map.weekday ?? 'Mon';
  const isWeekday = !['Sat', 'Sun'].includes(weekday);
  const minutesOfDay = hour * 60 + minute;
  // MID Antananarivo interbank window: 08:30 - 15:30 EAT (Mon-Fri)
  const isMidOpen = isWeekday && minutesOfDay >= 510 && minutesOfDay <= 930;

  return { timeStr: `${map.hour}:${map.minute}:${map.second}`, isMidOpen };
}

export default function HeaderBar() {
  const { language, setLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { quotes, loading, lastUpdated, refresh, selectedCurrency } = useMarket();
  const [clock, setClock] = useState<{ timeStr: string; isMidOpen: boolean } | null>(null);
  // undefined = still loading, null = signed out
  const [user, setUser] = useState<SessionUser | undefined>(undefined);
  const [path, setPath] = useState('/');

  useEffect(() => {
    setClock(getAntananarivoStatus());
    const id = setInterval(() => setClock(getAntananarivoStatus()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    setPath(normalizePath(window.location.pathname));
    const onPop = () => setPath(normalizePath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    let active = true;
    let retryTimer: number | undefined;
    const loadUser = async (attempt = 0) => {
      try {
        const res = await fetch(`${API_BASE_PATH}/api/auth/me`, { cache: 'no-store' });
        if (!active) return;
        if (res.status === 401) {
          setUser(null);
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as { user?: SessionUser } | null;
        if (active) setUser(payload?.user ?? null);
      } catch {
        if (!active) return;
        // Only an explicit 401 signs the user out. On network/5xx hiccups keep
        // the last known session state and retry shortly.
        if (attempt < 4) {
          retryTimer = window.setTimeout(() => void loadUser(attempt + 1), 1500 * (attempt + 1));
        }
      }
    };
    void loadUser();
    const onFocus = () => void loadUser();
    const onDemoChange = (event: Event) => {
      const detail = (event as CustomEvent<{ demoMode?: boolean }>).detail;
      if (typeof detail?.demoMode === 'boolean') {
        setUser((prev) => (prev ? { ...prev, demo_mode: detail.demoMode ? 1 : 0 } : prev));
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('arx-demo-mode-changed', onDemoChange);
    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('arx-demo-mode-changed', onDemoChange);
    };
  }, []);

  const updatedLabel = lastUpdated
    ? new Date(lastUpdated).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

  const languages: { code: Language; label: string }[] = [
    { code: 'mg', label: 'MG' },
    { code: 'fr', label: 'FR' },
    { code: 'en', label: 'EN' },
  ];

  const navItems = [
    { href: '/', label: t('navHome'), match: '/' },
    { href: '/markets', label: t('navMarkets'), match: '/markets' },
    { href: `/chart?pair=${selectedCurrency}`, label: t('navChart'), match: '/chart' },
    { href: `/convert?pair=${selectedCurrency}`, label: t('navConvert'), match: '/convert' },
    { href: '/learn', label: t('navLearn'), match: '/learn' },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)]/90 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-2 px-3 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
        {/* Brand */}
        <a href="/" className="flex shrink-0 items-center gap-2 no-underline sm:gap-3">
          <BrandLogo className="h-8 w-8 sm:h-9 sm:w-9" />
          <span className="leading-tight">
            <span className="block text-[15px] font-semibold tracking-[0.02em] text-[color:var(--text-primary)]">
              <BrandWordmark />
            </span>
            <span className="hidden text-[11px] text-[color:var(--text-muted)] sm:block">{t('brandSub')}</span>
          </span>
        </a>

        {/* Primary navigation (desktop) */}
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Navigation principale">
          {navItems.map((item) => {
            const active = path === item.match;
            return (
              <a
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`rounded-lg px-3 py-2 text-[13px] font-medium no-underline transition ${
                  active
                    ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                    : 'text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Controls */}
        <div className="flex items-center gap-1 sm:gap-2">
          {user?.demo_mode === 1 && (
            <a
              href="/settings"
              title={t('demoActiveBanner')}
              className="flex h-9 items-center gap-1.5 rounded-lg px-2 font-mono text-[10px] font-black uppercase tracking-wider no-underline transition"
              style={{
                background: 'color-mix(in srgb, #f59e0b 16%, transparent)',
                color: '#f59e0b',
                border: '1px solid color-mix(in srgb, #f59e0b 35%, transparent)',
              }}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400 pulse-dot" />
              {t('demoBadge')}
            </a>
          )}
          <NotificationBell />
          <a
            href="/settings"
            aria-label={t('navSettings')}
            title={t('navSettings')}
            className="grid h-8 w-8 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)] no-underline transition hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)] sm:h-9 sm:w-9"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
            </svg>
          </a>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Activer le thème clair' : 'Activer le thème sombre'}
            title={theme === 'dark' ? 'Thème clair' : 'Thème sombre'}
            className="grid h-8 w-8 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)] transition hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)] sm:h-9 sm:w-9"
          >
            {theme === 'dark' ? (
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="12" cy="12" r="4.2" />
                <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" strokeLinecap="round" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" strokeLinejoin="round" />
              </svg>
            )}
          </button>

          <div className="flex items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-0.5" role="group" aria-label="Langue">
            {languages.map((item) => {
              const active = language === item.code;
              return (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => setLanguage(item.code)}
                  aria-pressed={active}
                  className={`rounded-md px-1.5 py-1 text-[10px] font-semibold tracking-wide transition sm:px-2 sm:py-1.5 sm:text-[11px] ${
                    active
                      ? 'bg-[color:var(--text-primary)] text-[color:var(--bg-canvas)]'
                      : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Auth actions */}
          <div className="hidden items-center gap-2 sm:flex">
            {user === undefined ? (
              <span aria-hidden className="h-9 w-20" />
            ) : user ? (
              <>
                <a href="/wallet" className="btn btn-secondary btn-sm no-underline">
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[10px] font-bold text-[color:var(--accent)]">
                    {user.name.trim().charAt(0).toUpperCase() || 'A'}
                  </span>
                  {t('myAccount')}
                </a>
                {user.is_admin === 1 && (
                  <a href="/admin" className="btn btn-primary btn-sm no-underline">
                    Admin
                  </a>
                )}
              </>
            ) : (
              <>
                <a href="/login" className="btn btn-ghost btn-sm no-underline">
                  {t('signIn')}
                </a>
                <a href="/register" className="btn btn-primary btn-sm no-underline">
                  {t('signUp')}
                </a>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Rate ticker — tap a rate to open its chart page */}
      <div className={`${path === '/bot' ? 'hidden sm:block' : ''} border-t border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]`}>
        <div className="mx-auto flex max-w-[1240px] items-center gap-1 px-2 sm:px-5">
          <div className="flex flex-1 items-center gap-1 overflow-x-auto py-1.5 no-scrollbar">
            {([
              ...FEATURED_CODES,
              'BTC',
              'ETH',
              'AAPL',
              'NVDA',
              'XAU',
              'SPY',
            ] as AssetCode[]).map((code) => {
              const q = quotes?.[code];
              const meta = currencyMeta(code);
              const metaDecimals =
                meta && 'decimals' in meta && typeof meta.decimals === 'number'
                  ? meta.decimals
                  : q && q.rateMga >= 1000
                    ? 0
                    : 2;
              const active = selectedCurrency === code && path === '/chart';
              const chg = q?.change24hPct;
              const isPos = typeof chg === 'number' && chg >= 0;
              return (
                <a
                  key={code}
                  href={`/chart?pair=${code}MGA`}
                  className={`flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs no-underline transition ${
                    active
                      ? 'bg-[color:var(--accent-soft)] text-[color:var(--text-primary)]'
                      : 'text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)]'
                  }`}
                >
                  <span className="font-semibold tracking-wide">{code}</span>
                  <span className="num font-mono text-[color:var(--text-primary)]">
                    {q ? formatNumber(q.rateMga, metaDecimals, language) : '—'}
                  </span>
                  {typeof chg === 'number' && (
                    <span
                      className={`num font-mono text-[11px] ${
                        isPos ? 'text-[color:var(--positive)]' : 'text-[color:var(--negative)]'
                      }`}
                    >
                      {isPos ? '+' : ''}
                      {chg.toFixed(2)}%
                    </span>
                  )}
                </a>
              );
            })}
          </div>

          <div className="hidden items-center gap-2 pl-3 lg:flex">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                clock?.isMidOpen ? 'bg-[color:var(--positive)] pulse-dot' : 'bg-[color:var(--text-muted)]'
              }`}
            />
            <span className="text-[11px] text-[color:var(--text-muted)]">
              {clock?.isMidOpen ? t('marketOpen') : t('marketAfterHours')}
            </span>
            <span className="num font-mono text-[11px] text-[color:var(--text-secondary)]">
              {clock?.timeStr ?? '--:--:--'} EAT
            </span>
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              title={t('refresh')}
              className="flex items-center gap-1.5 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-2 py-1 text-[11px] text-[color:var(--text-secondary)] transition hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)] disabled:opacity-50"
            >
              <svg
                viewBox="0 0 24 24"
                className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.9"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" strokeLinecap="round" />
                <path d="M21 3v6h-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="num font-mono">{updatedLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
