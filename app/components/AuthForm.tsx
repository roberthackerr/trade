'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH } from '../lib/fx';
import { WALLET_CURRENCIES, isWalletCurrency, type AnyCurrency } from '../lib/pairs';
import BrandLogo, { BrandWordmark } from './BrandLogo';

async function readResponse(response: Response) {
  const raw = await response.text();
  let data: { error?: string };
  try {
    data = JSON.parse(raw) as { error?: string };
  } catch {
    const plain = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    throw new Error(plain.slice(0, 180) || `Le serveur a renvoyé une réponse invalide (${response.status}).`);
  }
  if (!response.ok) throw new Error(data.error || `Erreur serveur (${response.status}).`);
}

const BENEFITS = [
  {
    key: 'benefit1',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <path d="M4 17 9.5 11.5 13 15l7-8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M15 7h5v5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    key: 'benefit2',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <rect x="6" y="2.5" width="12" height="19" rx="3" />
        <path d="M11 18.5h2" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    key: 'benefit3',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <path d="M12 3 5 6v5c0 4.4 3 8 7 10 4-2 7-5.6 7-10V6l-7-3Z" strokeLinejoin="round" />
        <path d="m9 12 2 2 4-4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
];

type CountryOption = {
  code: string;
  flag: string;
  currency: AnyCurrency;
  names: { mg: string; fr: string; en: string };
};

const COUNTRIES: CountryOption[] = [
  { code: 'MG', flag: '🇲🇬', currency: 'MGA', names: { mg: 'Madagasikara', fr: 'Madagascar', en: 'Madagascar' } },
  { code: 'FR', flag: '🇫🇷', currency: 'EUR', names: { mg: 'Frantsa', fr: 'France', en: 'France' } },
  { code: 'BE', flag: '🇧🇪', currency: 'EUR', names: { mg: 'Belzika', fr: 'Belgique', en: 'Belgium' } },
  { code: 'DE', flag: '🇩🇪', currency: 'EUR', names: { mg: 'Alemaina', fr: 'Allemagne', en: 'Germany' } },
  { code: 'CH', flag: '🇨🇭', currency: 'CHF', names: { mg: 'Soisa', fr: 'Suisse', en: 'Switzerland' } },
  { code: 'US', flag: '🇺🇸', currency: 'USD', names: { mg: 'Etazonia', fr: 'États-Unis', en: 'United States' } },
  { code: 'CA', flag: '🇨🇦', currency: 'CAD', names: { mg: 'Kanada', fr: 'Canada', en: 'Canada' } },
  { code: 'GB', flag: '🇬🇧', currency: 'GBP', names: { mg: 'Royaume-Uni', fr: 'Royaume-Uni', en: 'United Kingdom' } },
  { code: 'AU', flag: '🇦🇺', currency: 'AUD', names: { mg: 'Aostralia', fr: 'Australie', en: 'Australia' } },
  { code: 'JP', flag: '🇯🇵', currency: 'JPY', names: { mg: 'Japana', fr: 'Japon', en: 'Japan' } },
  { code: 'ZA', flag: '🇿🇦', currency: 'ZAR', names: { mg: 'Afrika Atsimo', fr: 'Afrique du Sud', en: 'South Africa' } },
  { code: 'MU', flag: '🇲🇺', currency: 'MUR', names: { mg: 'Maorisy', fr: 'Maurice', en: 'Mauritius' } },
  { code: 'CN', flag: '🇨🇳', currency: 'CNY', names: { mg: 'Sina', fr: 'Chine', en: 'China' } },
];

const COUNTRY_STORAGE_KEY = 'arx-country-v1';
const WALLET_CURRENCY_STORAGE_KEY = 'arx-wallet-currency-v1';

export default function AuthForm({ mode: initialMode = 'login' }: { mode?: 'login' | 'register' }) {
  const { t, language } = useLanguage();
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [countryCode, setCountryCode] = useState('MG');
  const [walletCurrency, setWalletCurrency] = useState<AnyCurrency>('MGA');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    try {
      const savedCountry = window.localStorage.getItem(COUNTRY_STORAGE_KEY);
      const savedCurrency = window.localStorage.getItem(WALLET_CURRENCY_STORAGE_KEY);
      const country = COUNTRIES.find((item) => item.code === savedCountry);
      if (country) {
        setCountryCode(country.code);
        setWalletCurrency(country.currency);
      }
      if (isWalletCurrency(savedCurrency)) setWalletCurrency(savedCurrency);
    } catch {
      // Storage is optional.
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          mode === 'register'
            ? { name, email, password, country: countryCode, walletCurrency }
            : { email, password },
        ),
      });
      await readResponse(response);
      if (mode === 'register') {
        try {
          window.localStorage.setItem(COUNTRY_STORAGE_KEY, countryCode);
          window.localStorage.setItem(WALLET_CURRENCY_STORAGE_KEY, walletCurrency);
        } catch {
          // Storage is optional.
        }
      }
      const params = new URLSearchParams(window.location.search);
      const requested = params.get('next') || '/wallet';
      const next = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/wallet';
      window.location.assign(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connexion impossible. Vérifiez votre réseau puis réessayez.');
    } finally {
      setBusy(false);
    }
  }

  const isLogin = mode === 'login';

  return (
    <main className="auth-shell">
      <div className="mx-auto w-full max-w-4xl">
        <a href="/" className="auth-back">
          <svg viewBox="0 0 24 24" className="mr-1.5 h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M19 12H5M11 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t('returnToMarket')}
        </a>

        <div className="mt-5 grid overflow-hidden rounded-3xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] shadow-[0_28px_90px_-40px_rgba(0,0,0,.8)] lg:grid-cols-[0.95fr_1.05fr]">
          {/* Story panel */}
          <aside
            className="relative hidden flex-col justify-between p-8 lg:flex"
            style={{
              background:
                'linear-gradient(160deg, color-mix(in srgb, var(--accent) 16%, var(--bg-surface)), var(--bg-surface) 60%)',
            }}
          >
            <div aria-hidden className="bg-grid pointer-events-none absolute inset-0 opacity-50" />
            <div className="relative">
              <div className="flex items-center gap-2.5">
                <BrandLogo className="h-9 w-9" />
                <span className="text-sm font-semibold tracking-[0.08em] text-[color:var(--text-primary)]">
                  <BrandWordmark />
                </span>
              </div>

              <h2 className="mt-8 text-2xl font-semibold leading-tight tracking-tight text-[color:var(--text-primary)]">
                {isLogin ? t('authLeadLogin') : t('authLeadRegister')}
              </h2>

              <ul className="mt-7 space-y-4">
                {BENEFITS.map((benefit) => (
                  <li key={benefit.key} className="flex gap-3">
                    <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
                      {benefit.icon}
                    </span>
                    <div>
                      <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">
                        {t(benefit.key)}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[color:var(--text-secondary)]">
                        {t(`${benefit.key}Body`)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <p className="relative mt-8 border-t border-[color:var(--border-subtle)] pt-4 text-[10px] leading-relaxed text-[color:var(--text-muted)]">
              {t('authNote')}
            </p>
          </aside>

          {/* Form panel */}
          <section className="p-6 sm:p-9">
            <p className="kicker">{isLogin ? t('signIn') : t('signUp')}</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-[color:var(--text-primary)]">
              {isLogin ? t('authTitleLogin') : t('authTitleRegister')}
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[color:var(--text-secondary)]">
              {isLogin ? t('authFormLeadLogin') : t('authFormLeadRegister')}
            </p>

            <form onSubmit={submit} className="mt-6 space-y-4">
              {!isLogin && (
                <label className="block">
                  <span className="field-label">{t('authName')}</span>
                  <input
                    autoComplete="name"
                    required
                    minLength={2}
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="field"
                  />
                </label>
              )}

              <label className="block">
                <span className="field-label">{t('authEmail')}</span>
                <input
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="field"
                  placeholder="vous@exemple.mg"
                />
              </label>

              <label className="block">
                <span className="field-label">{t('authPassword')}</span>
                <span className="relative block">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={isLogin ? 'current-password' : 'new-password'}
                    required
                    minLength={isLogin ? 1 : 10}
                    maxLength={200}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="field pr-16"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 text-[11px] font-semibold text-[color:var(--text-muted)] transition hover:text-[color:var(--text-primary)]"
                  >
                    {showPassword ? t('passwordHide') : t('passwordShow')}
                  </button>
                </span>
                {!isLogin && (
                  <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                    {t('authPasswordHint')}
                  </span>
                )}
                {isLogin && (
                  <span className="mt-1.5 block text-right">
                    <a href="/forgot-password" className="text-[12px] font-medium text-[color:var(--accent)] underline">
                      {t('forgotPassword')}
                    </a>
                  </span>
                )}
              </label>

              {!isLogin && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="field-label">{t('authCountry')}</span>
                    <select
                      value={countryCode}
                      onChange={(e) => {
                        const nextCode = e.target.value;
                        setCountryCode(nextCode);
                        const country = COUNTRIES.find((item) => item.code === nextCode);
                        if (country) setWalletCurrency(country.currency);
                      }}
                      className="field"
                    >
                      {COUNTRIES.map((country) => (
                        <option key={country.code} value={country.code}>
                          {country.flag} {country.names[language]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="field-label">{t('authCurrency')}</span>
                    <select
                      value={walletCurrency}
                      onChange={(e) => setWalletCurrency(e.target.value as AnyCurrency)}
                      className="field"
                    >
                      {WALLET_CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {error && (
                <p
                  role="alert"
                  className="rounded-lg border px-3 py-2.5 text-[13px]"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
                    background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {error}
                </p>
              )}
              {notice && (
                <p
                  role="status"
                  className="rounded-lg border px-3 py-2.5 text-[13px]"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--accent) 30%, transparent)',
                    background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {notice}
                </p>
              )}

              <button disabled={busy} className="btn btn-primary w-full">
                {busy ? '…' : isLogin ? t('signIn') : t('signUp')}
              </button>
            </form>

            <p className="mt-5 text-center text-[13px] text-[color:var(--text-secondary)]">
              {isLogin ? t('authNoAccount') : t('authHasAccount')}{' '}
              <button
                type="button"
                onClick={() => {
                  setMode(isLogin ? 'register' : 'login');
                  setError('');
                }}
                className="font-semibold text-[color:var(--accent)]"
              >
                {isLogin ? t('signUp') : t('signIn')}
              </button>
            </p>

            <p className="mt-5 border-t border-[color:var(--border-subtle)] pt-4 text-[10px] leading-relaxed text-[color:var(--text-muted)] lg:hidden">
              {t('authNote')}
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
