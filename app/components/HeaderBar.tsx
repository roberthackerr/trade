'use client';

import { useEffect, useRef, useState } from 'react';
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
import { avatarUrlFor } from '../lib/profile-shared';
import { normalizePath } from './AppShell';
import NotificationBell from './NotificationBell';
import BrandLogo, { BrandWordmark } from './BrandLogo';

type SessionUser = {
  id: string;
  email: string;
  name: string;
  username?: string | null;
  avatar_updated_at?: number | null;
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

type MenuIconName =
  | 'wallet'
  | 'history'
  | 'settings'
  | 'admin'
  | 'bot'
  | 'chart'
  | 'markets'
  | 'convert'
  | 'learn'
  | 'trophy'
  | 'sun'
  | 'moon'
  | 'globe'
  | 'logout';

function MenuIcon({ name, className = 'h-4 w-4' }: { name: MenuIconName; className?: string }) {
  const common = {
    viewBox: '0 0 24 24',
    className,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  switch (name) {
    case 'wallet':
      return (
        <svg {...common}>
          <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h11a2 2 0 0 1 2 2v1" />
          <rect x="3.5" y="7.5" width="17" height="11.5" rx="2.5" />
          <path d="M16 13.2h2" />
        </svg>
      );
    case 'history':
      return (
        <svg {...common}>
          <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
          <path d="M3.5 4.5V9H8" />
          <path d="M12 7.5V12l3 1.8" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
        </svg>
      );
    case 'admin':
      return (
        <svg {...common}>
          <path d="M12 3 5 6v5c0 4.4 3 8 7 10 4-2 7-5.6 7-10V6l-7-3Z" />
          <path d="m9.5 12.2 1.8 1.8 3.5-3.8" />
        </svg>
      );
    case 'bot':
      return (
        <svg {...common}>
          <rect x="4" y="7" width="16" height="12" rx="3" />
          <path d="M9 3v4M15 3v4M9 12h.01M15 12h.01M9 16h6" />
        </svg>
      );
    case 'chart':
      return (
        <svg {...common}>
          <path d="M4 19V5M4 19h16" />
          <path d="m7 15 3.5-4 3 2.5L18 8" />
        </svg>
      );
    case 'markets':
      return (
        <svg {...common}>
          <path d="M4 6h16M4 12h16M4 18h16" />
          <circle cx="8" cy="6" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="10" cy="18" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'convert':
      return (
        <svg {...common}>
          <path d="M4 8h14M14 4l4 4-4 4" />
          <path d="M20 16H6M10 12l-4 4 4 4" />
        </svg>
      );
    case 'learn':
      return (
        <svg {...common}>
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" />
          <path d="M4 19a2.5 2.5 0 0 1 2.5-2.5H20" />
        </svg>
      );
    case 'trophy':
      return (
        <svg {...common}>
          <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
          <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
        </svg>
      );
    case 'sun':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4.2" />
          <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
        </svg>
      );
    case 'moon':
      return (
        <svg {...common}>
          <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />
        </svg>
      );
    case 'globe':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3c2.6 2.5 2.6 15.5 0 18M12 3c-2.6 2.5-2.6 15.5 0 18" />
        </svg>
      );
    case 'logout':
      return (
        <svg {...common}>
          <path d="M9 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H9" />
          <path d="M15 8l4 4-4 4M19 12H9" />
        </svg>
      );
  }
}

function matchesNavPath(match: string, path: string): boolean {
  if (path === match) return true;
  return match === '/leaderboard' && path === '/classement';
}

export default function HeaderBar() {
  const { language, setLanguage, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { quotes, loading, lastUpdated, refresh, selectedCurrency } = useMarket();
  const [clock, setClock] = useState<{ timeStr: string; isMidOpen: boolean } | null>(null);
  // undefined = still loading, null = signed out
  const [user, setUser] = useState<SessionUser | undefined>(undefined);
  const [path, setPath] = useState('/');
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const langMenuRef = useRef<HTMLDivElement>(null);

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
    const onProfileChange = () => void loadUser();
    window.addEventListener('focus', onFocus);
    window.addEventListener('arx-demo-mode-changed', onDemoChange);
    window.addEventListener('arx-profile-changed', onProfileChange);
    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('arx-demo-mode-changed', onDemoChange);
      window.removeEventListener('arx-profile-changed', onProfileChange);
    };
  }, []);

  const updatedLabel = lastUpdated
    ? new Date(lastUpdated).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

  useEffect(() => {
    if (!userMenuOpen && !langMenuOpen) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (userMenuOpen && target && !userMenuRef.current?.contains(target)) {
        setUserMenuOpen(false);
      }
      if (langMenuOpen && target && !langMenuRef.current?.contains(target)) {
        setLangMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setUserMenuOpen(false);
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [userMenuOpen, langMenuOpen]);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch(`${API_BASE_PATH}/api/auth/logout`, {
        method: 'POST',
        credentials: 'same-origin',
      });
    } catch {
      // Even if the network hiccups, send the user to a clean signed-out page.
    }
    setUser(null);
    setUserMenuOpen(false);
    setSigningOut(false);
    window.location.assign('/');
  }

  const languages: { code: Language; label: string; name: string }[] = [
    { code: 'mg', label: 'MG', name: 'Malagasy' },
    { code: 'fr', label: 'FR', name: 'Français' },
    { code: 'en', label: 'EN', name: 'English' },
  ];
  const avatarInitial =
    user?.name.trim().charAt(0).toUpperCase() ||
    user?.email.trim().charAt(0).toUpperCase() ||
    'A';
  const avatarUrl = user ? avatarUrlFor(user.id, user.avatar_updated_at) : null;

  const navItems = [
    { href: '/', label: t('navHome'), match: '/' },
    { href: '/leaderboard', label: t('navLeaderboard'), match: '/leaderboard' },
    { href: '/markets', label: t('navMarkets'), match: '/markets' },
    { href: `/chart?pair=${selectedCurrency}`, label: t('navChart'), match: '/chart' },
    { href: `/convert?pair=${selectedCurrency}`, label: t('navConvert'), match: '/convert' },
    { href: '/learn', label: t('navLearn'), match: '/learn' },
  ];

  const accountMenuLinks: { href: string; label: string; desc: string; icon: MenuIconName; match: string }[] = [
    { href: '/wallet', label: t('navWallet'), desc: t('menuWalletDesc'), icon: 'wallet', match: '/wallet' },
    { href: '/wallet/history', label: t('navHistory'), desc: t('menuHistoryDesc'), icon: 'history', match: '/wallet/history' },
    { href: '/settings', label: t('navSettings'), desc: t('menuSettingsDesc'), icon: 'settings', match: '/settings' },
    ...(user?.is_admin === 1
      ? [{ href: '/admin', label: 'Admin', desc: t('menuAdminDesc'), icon: 'admin' as const, match: '/admin' }]
      : []),
  ];
  const tradingMenuLinks: { href: string; label: string; desc: string; icon: MenuIconName; match: string }[] = [
    { href: '/leaderboard', label: t('navLeaderboard'), desc: t('menuLeaderboardDesc'), icon: 'trophy', match: '/leaderboard' },
    { href: '/bot', label: t('navBot'), desc: t('menuBotDesc'), icon: 'bot', match: '/bot' },
    { href: `/chart?pair=${selectedCurrency}`, label: t('navChart'), desc: t('menuChartDesc'), icon: 'chart', match: '/chart' },
    { href: '/markets', label: t('navMarkets'), desc: t('menuMarketsDesc'), icon: 'markets', match: '/markets' },
    { href: `/convert?pair=${selectedCurrency}`, label: t('navConvert'), desc: t('navConvert'), icon: 'convert', match: '/convert' },
    { href: '/learn', label: t('navLearn'), desc: t('menuLearnDesc'), icon: 'learn', match: '/learn' },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)]/90 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1240px] items-center justify-between gap-1.5 px-2 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
        {/* Brand */}
        <a href="/" className="flex shrink-0 items-center gap-1.5 no-underline sm:gap-3">
          <BrandLogo className="h-7 w-7 sm:h-9 sm:w-9" />
          <span className="leading-tight">
            <span className="block text-[14px] font-semibold tracking-[0.02em] text-[color:var(--text-primary)] sm:text-[15px]">
              <BrandWordmark />
            </span>
            <span className="hidden text-[11px] text-[color:var(--text-muted)] sm:block">{t('brandSub')}</span>
          </span>
        </a>

        {/* Primary navigation (desktop) */}
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Navigation principale">
          {navItems.map((item) => {
            const active = matchesNavPath(item.match, path);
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
        <div className="flex items-center gap-0.5 sm:gap-2">
          {user?.demo_mode === 1 && (
            <a
              href="/settings"
              title={t('demoActiveBanner')}
              className="hidden h-9 items-center gap-1.5 rounded-lg px-2 font-mono text-[10px] font-black uppercase tracking-wider no-underline transition md:flex"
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

          {/* Language dropdown */}
          <div ref={langMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setLangMenuOpen((open) => !open);
                setUserMenuOpen(false);
              }}
              aria-label={t('settingsLanguage')}
              title={t('settingsLanguage')}
              aria-haspopup="menu"
              aria-expanded={langMenuOpen}
              className={`flex h-8 items-center gap-1 rounded-lg border px-1.5 text-[10px] font-bold transition sm:h-9 sm:px-2 sm:text-[11px] ${
                langMenuOpen
                  ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                  : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)] hover:text-[color:var(--text-primary)]'
              }`}
            >
              <span className="num font-mono">{language.toUpperCase()}</span>
              <svg
                viewBox="0 0 24 24"
                className={`h-3 w-3 transition-transform ${langMenuOpen ? 'rotate-180' : ''}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            {langMenuOpen && (
              <div
                role="menu"
                aria-label={t('settingsLanguage')}
                className="absolute right-0 top-full z-50 mt-1.5 w-40 overflow-hidden rounded-xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] p-1 shadow-2xl"
              >
                {languages.map((item) => {
                  const active = language === item.code;
                  return (
                    <button
                      key={item.code}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => {
                        setLanguage(item.code);
                        setLangMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-semibold transition ${
                        active
                          ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                          : 'text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]'
                      }`}
                    >
                      <span>{item.name}</span>
                      <span className="num font-mono text-[9.5px] opacity-75">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* User avatar menu (mobile & web) or auth actions when signed out */}
          {user === undefined ? (
            <span aria-hidden className="h-8 w-8 sm:h-9 sm:w-9" />
          ) : user ? (
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setUserMenuOpen((open) => !open);
                  setLangMenuOpen(false);
                }}
                aria-label={t('userMenu')}
                title={user.username ? `@${user.username}` : user.name}
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
                className={`relative grid h-8 w-8 place-items-center rounded-full border transition sm:h-9 sm:w-9 ${
                  userMenuOpen
                    ? 'border-[color:var(--accent)] ring-2 ring-[color:var(--accent-soft)]'
                    : 'border-[color:var(--border-strong)] hover:border-[color:var(--accent)]'
                }`}
              >
                <span className="grid h-full w-full place-items-center overflow-hidden rounded-full bg-[linear-gradient(145deg,#34d399_0%,#059669_58%,#0284c7_125%)] text-[12px] font-black text-white sm:text-[13px]">
                  {avatarUrl ? (
                    <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    avatarInitial
                  )}
                </span>
                {user.demo_mode === 1 && (
                  <span
                    aria-hidden
                    className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[color:var(--bg-canvas)] bg-amber-400"
                  />
                )}
              </button>
              {userMenuOpen && (
                <div
                  role="menu"
                  aria-label={t('userMenu')}
                  className="absolute right-0 top-full z-50 mt-2 flex max-h-[calc(100dvh-5rem)] w-[min(20rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] shadow-2xl"
                >
                  <div className="relative shrink-0 overflow-hidden border-b border-[color:var(--border-subtle)] px-3.5 py-3">
                    <div
                      aria-hidden
                      className="pointer-events-none absolute -right-8 -top-12 h-32 w-32 rounded-full blur-2xl"
                      style={{ background: 'color-mix(in srgb, var(--accent) 26%, transparent)' }}
                    />
                    <div
                      aria-hidden
                      className="pointer-events-none absolute -bottom-16 left-8 h-24 w-24 rounded-full blur-2xl"
                      style={{ background: 'rgba(56, 189, 248, 0.16)' }}
                    />
                    <div className="relative flex items-center gap-3">
                      <span className="relative h-11 w-11 shrink-0">
                        <span className="grid h-full w-full place-items-center overflow-hidden rounded-full bg-[linear-gradient(145deg,#34d399_0%,#059669_58%,#0284c7_125%)] text-[14px] font-black text-white shadow-lg">
                          {avatarUrl ? (
                            <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                          ) : (
                            avatarInitial
                          )}
                        </span>
                        <span
                          aria-hidden
                          className={`absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[color:var(--bg-surface)] ${
                            user.demo_mode === 1 ? 'bg-amber-400' : 'bg-[color:var(--positive)]'
                          }`}
                        />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13.5px] font-bold text-[color:var(--text-primary)]">
                          {user.name}
                        </p>
                        {user.username && (
                          <p className="truncate font-mono text-[11px] font-semibold text-[color:var(--accent)]">
                            @{user.username}
                          </p>
                        )}
                        <p className="truncate text-[11px] text-[color:var(--text-muted)]">
                          {user.email}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <span
                            className="rounded-md px-1.5 py-0.5 font-mono text-[8.5px] font-black uppercase tracking-wider"
                            style={{
                              background:
                                user.demo_mode === 1
                                  ? 'color-mix(in srgb, #f59e0b 18%, transparent)'
                                  : 'var(--accent-soft)',
                              color: user.demo_mode === 1 ? '#f59e0b' : 'var(--accent)',
                            }}
                          >
                            {user.demo_mode === 1 ? t('demoBadge') : t('settingsAccountTypeReal')}
                          </span>
                          <span className="rounded-md bg-[color:var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[8.5px] font-black uppercase tracking-wider text-[color:var(--text-muted)]">
                            {user.is_admin === 1 ? t('settingsRoleAdmin') : t('settingsRoleMember')}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
                    <p className="px-2 pb-1 pt-1 text-[9.5px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                      {t('menuAccountSection')}
                    </p>
                    {accountMenuLinks.map((item) => {
                      const active = matchesNavPath(item.match, path);
                      return (
                        <a
                          key={item.href}
                          href={item.href}
                          role="menuitem"
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setUserMenuOpen(false)}
                          className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5 no-underline transition ${
                            active
                              ? 'bg-[color:var(--accent-soft)]'
                              : 'hover:bg-[color:var(--bg-hover)]'
                          }`}
                        >
                          <span
                            className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${
                              active
                                ? 'border-[color:var(--accent)]/30 bg-[color:var(--bg-surface)] text-[color:var(--accent)]'
                                : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)]'
                            }`}
                          >
                            <MenuIcon name={item.icon} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              className={`block truncate text-[12.5px] font-semibold ${
                                active
                                  ? 'text-[color:var(--accent)]'
                                  : 'text-[color:var(--text-primary)]'
                              }`}
                            >
                              {item.label}
                            </span>
                            <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-[color:var(--text-muted)]">
                              {item.desc}
                            </span>
                          </span>
                        </a>
                      );
                    })}

                    <div className="my-1.5 h-px bg-[color:var(--border-subtle)]" />
                    <p className="px-2 pb-1 pt-0.5 text-[9.5px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                      {t('menuTradingSection')}
                    </p>
                    {tradingMenuLinks.map((item) => {
                      const active = matchesNavPath(item.match, path);
                      return (
                        <a
                          key={item.href}
                          href={item.href}
                          role="menuitem"
                          aria-current={active ? 'page' : undefined}
                          onClick={() => setUserMenuOpen(false)}
                          className={`flex items-center gap-2.5 rounded-xl px-2 py-1.5 no-underline transition ${
                            active
                              ? 'bg-[color:var(--accent-soft)]'
                              : 'hover:bg-[color:var(--bg-hover)]'
                          }`}
                        >
                          <span
                            className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${
                              active
                                ? 'border-[color:var(--accent)]/30 bg-[color:var(--bg-surface)] text-[color:var(--accent)]'
                                : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)]'
                            }`}
                          >
                            <MenuIcon name={item.icon} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span
                              className={`block truncate text-[12.5px] font-semibold ${
                                active
                                  ? 'text-[color:var(--accent)]'
                                  : 'text-[color:var(--text-primary)]'
                              }`}
                            >
                              {item.label}
                            </span>
                            <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-[color:var(--text-muted)]">
                              {item.desc}
                            </span>
                          </span>
                        </a>
                      );
                    })}

                    <div className="my-1.5 h-px bg-[color:var(--border-subtle)]" />
                    <p className="px-2 pb-1 pt-0.5 text-[9.5px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                      {t('menuPreferencesSection')}
                    </p>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={theme === 'light'}
                      onClick={toggleTheme}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition hover:bg-[color:var(--bg-hover)]"
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)]">
                        <MenuIcon name={theme === 'dark' ? 'moon' : 'sun'} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12.5px] font-semibold text-[color:var(--text-primary)]">
                          {t('settingsTheme')}
                        </span>
                        <span className="mt-0.5 block text-[10.5px] leading-tight text-[color:var(--text-muted)]">
                          {theme === 'dark' ? t('themeDark') : t('themeLight')}
                        </span>
                      </span>
                      <span
                        aria-hidden
                        className={`relative h-5 w-9 shrink-0 rounded-full border transition ${
                          theme === 'light'
                            ? 'border-[color:var(--accent)]/40 bg-[color:var(--accent)]'
                            : 'border-[color:var(--border-strong)] bg-[color:var(--bg-elevated)]'
                        }`}
                      >
                        <span
                          className={`absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-white shadow transition-all ${
                            theme === 'light' ? 'left-[18px]' : 'left-[3px]'
                          }`}
                        />
                      </span>
                    </button>
                    <div className="flex items-center gap-2.5 rounded-xl px-2 py-1.5">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-secondary)]">
                        <MenuIcon name="globe" />
                      </span>
                      <span className="min-w-0 flex-1 text-[12.5px] font-semibold text-[color:var(--text-primary)]">
                        {t('settingsLanguage')}
                      </span>
                      <div
                        role="group"
                        aria-label={t('settingsLanguage')}
                        className="flex shrink-0 items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-0.5"
                      >
                        {languages.map((item) => {
                          const active = language === item.code;
                          return (
                            <button
                              key={item.code}
                              type="button"
                              role="menuitemradio"
                              aria-checked={active}
                              onClick={() => {
                                setLanguage(item.code);
                                setUserMenuOpen(false);
                              }}
                              className={`rounded-md px-2 py-1 font-mono text-[10px] font-bold transition ${
                                active
                                  ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                                  : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                              }`}
                            >
                              {item.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 border-t border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)]/50 p-1.5">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={signingOut}
                      onClick={() => void handleSignOut()}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-[12.5px] font-semibold text-[color:var(--negative)] transition hover:bg-[color:var(--bg-hover)] disabled:opacity-50"
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[color:var(--negative)]/20 bg-[color:var(--negative)]/10">
                        <MenuIcon name="logout" />
                      </span>
                      {signingOut ? '…' : t('signOut')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <a
                href="/login"
                className="inline-flex h-8 items-center rounded-lg bg-[color:var(--accent)] px-2.5 text-[10.5px] font-bold text-[color:var(--accent-ink)] no-underline transition hover:brightness-110 sm:h-9 sm:px-3 sm:text-[12px]"
              >
                {t('signIn')}
              </a>
              <span className="hidden sm:inline-flex">
                <a href="/register" className="btn btn-primary btn-sm no-underline">
                  {t('signUp')}
                </a>
              </span>
            </div>
          )}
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
