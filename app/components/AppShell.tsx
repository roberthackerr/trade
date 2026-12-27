'use client';

import { useEffect, useState, type ReactNode } from 'react';
import HeaderBar from './HeaderBar';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import { API_BASE_PATH } from '../lib/fx';
import type { SiteSettings } from '../lib/site-shared';

/** Normalize a pathname for route matching ( `/markets/` → `/markets`, `/` stays `/`). */
export function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, '') || '/';
}

function Icon({ d, extra }: { d: string; extra?: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
      {extra}
    </svg>
  );
}

export default function AppShell({ children }: { children: ReactNode }) {
  const { t } = useLanguage();
  const { selectedCurrency } = useMarket();
  const [path, setPath] = useState('/');
  const [site, setSite] = useState<SiteSettings | null>(null);

  useEffect(() => {
    let active = true;
    const loadSite = () => {
      fetch(`${API_BASE_PATH}/api/site`, { cache: 'no-store' })
        .then(async (res) =>
          res.ok ? ((await res.json()) as { site?: SiteSettings }) : null,
        )
        .then((data) => {
          if (active && data?.site) setSite(data.site);
        })
        .catch(() => {
          // Banner is optional; the rest of the app keeps working.
        });
    };
    loadSite();
    const id = window.setInterval(loadSite, 60_000);
    window.addEventListener('arx-site-changed', loadSite);
    return () => {
      active = false;
      window.clearInterval(id);
      window.removeEventListener('arx-site-changed', loadSite);
    };
  }, []);

  useEffect(() => {
    const sync = () => setPath(normalizePath(window.location.pathname));
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  // Full-screen pages keep their own layout (no header, no tab bar).
  if (path.startsWith('/login') || path.startsWith('/register') || path.startsWith('/admin')) {
    return <>{children}</>;
  }

  const tabs = [
    {
      href: '/',
      label: t('navHome'),
      match: '/',
      icon: <Icon d="M3 10.5 12 3l9 7.5" extra={<path d="M5 9.5V21h14V9.5M9.5 21v-6h5v6" />} />,
    },
    {
      href: '/leaderboard',
      label: t('navLeaderboard'),
      match: '/leaderboard',
      icon: (
        <Icon
          d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z"
          extra={<path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />}
        />
      ),
    },
    {
      href: '/markets',
      label: t('navMarkets'),
      match: '/markets',
      icon: <Icon d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
    },
    {
      href: `/chart?pair=${selectedCurrency}`,
      label: t('navChart'),
      match: '/chart',
      icon: <Icon d="M3 3v18h18" extra={<path d="m7 14 4-4 3 3 5-6" />} />,
    },
    {
      href: '/bot',
      label: t('navBot'),
      match: '/bot',
      icon: (
        <Icon
          d="M12 8V5m-3 0h6M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z"
          extra={
            <>
              <path d="M9 13v1.5M15 13v1.5" />
              <path d="M9.5 17h5" />
            </>
          }
        />
      ),
    },
    {
      href: '/wallet',
      label: t('navWallet'),
      match: '/wallet',
      icon: (
        <Icon
          d="M3.5 7.5A2.5 2.5 0 0 1 6 5h11a2 2 0 0 1 2 2v1"
          extra={
            <>
              <rect x="3.5" y="7.5" width="17" height="11.5" rx="2.5" />
              <path d="M16 13.2h2" />
            </>
          }
        />
      ),
    },
  ];

  const footerLinks = [
    { href: '/leaderboard', label: t('navLeaderboard') },
    { href: '/markets', label: t('navMarkets') },
    { href: `/chart?pair=${selectedCurrency}`, label: t('navChart') },
    { href: `/convert?pair=${selectedCurrency}`, label: t('navConvert') },
    { href: '/bot', label: t('navBot') },
    { href: '/wallet', label: t('navWallet') },
    { href: '/settings', label: t('navSettings') },
    { href: '/learn', label: t('navLearn') },
  ];

  const announcementActive = !!site?.announcementActive && site.announcementText.trim().length > 0;
  const announcementColor =
    site?.announcementLevel === 'warning'
      ? '#f59e0b'
      : site?.announcementLevel === 'success'
        ? 'var(--positive)'
        : 'var(--accent)';

  return (
    <div className="min-h-screen">
      <HeaderBar />

      {announcementActive && (
        <div
          role="status"
          className="border-b px-4 py-2 text-center text-[12px] font-semibold sm:px-6"
          style={{
            borderColor: `color-mix(in srgb, ${announcementColor} 30%, transparent)`,
            background: `color-mix(in srgb, ${announcementColor} 12%, var(--bg-surface))`,
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="mr-2 inline-block h-2 w-2 rounded-full align-middle"
            style={{ background: announcementColor }}
          />
          {site?.announcementText}
        </div>
      )}

      <div className="app-bottom-pad">{children}</div>

      {/* Minimal footer */}
      <footer className="hidden border-t border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] md:block">
        <div className="mx-auto flex max-w-[1240px] flex-col items-start justify-between gap-3 px-4 py-5 sm:flex-row sm:items-center sm:px-6">
          <p className="max-w-md text-[11px] leading-relaxed text-[color:var(--text-muted)]">
            {t('disclaimer')}
          </p>
          <nav className="flex flex-wrap gap-x-4 gap-y-1.5 text-[12px]" aria-label="Footer">
            {footerLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-[color:var(--text-secondary)] no-underline transition hover:text-[color:var(--text-primary)]"
              >
                {link.label}
              </a>
            ))}
          </nav>
        </div>
      </footer>

      {/* Mobile tab bar */}
      <nav
        className="tabbar fixed inset-x-0 bottom-0 z-40 border-t border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/95 backdrop-blur-xl md:hidden"
        aria-label="Navigation mobile"
      >
        <div className="mx-auto grid max-w-lg grid-cols-6">
          {tabs.map((tab) => {
            const active =
              path === tab.match ||
              (tab.match === '/leaderboard' && path === '/classement') ||
              (tab.match !== '/' && path.startsWith(`${tab.match}/`));
            return (
              <a
                key={tab.match}
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={`flex min-w-0 flex-col items-center gap-1 px-0.5 pb-2 pt-2.5 text-[10px] font-semibold no-underline transition ${
                  active ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-muted)]'
                }`}
              >
                <span
                  className={`grid h-7 w-11 place-items-center rounded-full transition ${
                    active ? 'bg-[color:var(--accent-soft)]' : ''
                  }`}
                >
                  {tab.icon}
                </span>
                <span className="mobile-tab-label max-w-full truncate">{tab.label}</span>
              </a>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
