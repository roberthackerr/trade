'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH } from '../lib/fx';
import { WALLET_CURRENCIES, isWalletCurrency, type AnyCurrency } from '../lib/pairs';
import { USERNAME_PATTERN } from '../lib/profile-shared';
import BrandLogo from '../components/BrandLogo';

export const dynamic = 'force-dynamic';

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

export default function RegisterPage() {
  const { t, language } = useLanguage();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [countryCode, setCountryCode] = useState('MG');
  const [walletCurrency, setWalletCurrency] = useState<AnyCurrency>('MGA');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nextPath, setNextPath] = useState('/wallet');

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('next');
    if (requested && requested.startsWith('/') && !requested.startsWith('//')) {
      setNextPath(requested);
    }
  }, []);

  const STRENGTH_KEYS = ['authStrength1', 'authStrength2', 'authStrength3', 'authStrength4'] as const;
  const STRENGTH_COLORS = ['#f43f5e', '#f59e0b', '#38bdf8', '#10b981'];
  const passwordStrength = (() => {
    if (!password) return 0;
    let score = 0;
    if (password.length >= 10) score += 1;
    if (password.length >= 14) score += 1;
    const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
    if (classes >= 3) score += 1;
    if (password.length >= 20 || (password.length >= 12 && classes === 4)) score += 1;
    return Math.min(4, Math.max(1, score));
  })();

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
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (cleanName.length < 2 || cleanName.length > 80) {
      setError(t('authNameInvalid'));
      return;
    }
    const cleanUsername = username.trim().toLowerCase();
    if (cleanUsername && !USERNAME_PATTERN.test(cleanUsername)) {
      setError(t('authUsernameInvalid'));
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 254) {
      setError(t('authEmailInvalid'));
      return;
    }
    if (password.length < 10) {
      setError(t('authPasswordShort'));
      return;
    }
    if (password !== confirmPassword) {
      setError(t('authPasswordMismatch'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          username: cleanUsername || undefined,
          email: cleanEmail,
          password,
          country: countryCode,
          walletCurrency,
        }),
      });
      await readResponse(response);
      try {
        window.localStorage.setItem(COUNTRY_STORAGE_KEY, countryCode);
        window.localStorage.setItem(WALLET_CURRENCY_STORAGE_KEY, walletCurrency);
      } catch {
        // Storage is optional.
      }
      const params = new URLSearchParams(window.location.search);
      const requested = params.get('next') || '/wallet';
      const next = requested.startsWith('/') && !requested.startsWith('//') ? requested : '/wallet';
      window.location.assign(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Inscription impossible. Vérifiez votre réseau puis réessayez.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12 sm:px-6">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]">
            <BrandLogo className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-black text-[color:var(--text-primary)]">{t('authTitleRegister')}</h1>
          <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">{t('authFormLeadRegister')}</p>
        </div>

        <div className="panel p-6">
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="field-label">{t('authName')}</label>
              <input
                autoComplete="name"
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="field"
              />
            </div>

            <div>
              <label className="field-label" htmlFor="register-username">{t('profileUsername')}</label>
              <span className="relative block">
                <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] text-[color:var(--text-muted)]">@</span>
                <input
                  id="register-username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  minLength={3}
                  maxLength={20}
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase())}
                  className="field"
                  style={{ paddingLeft: 36 }}
                  placeholder="votre_pseudo"
                />
              </span>
              <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                {t('profileUsernameHint')}
              </span>
            </div>

            <div>
              <label className="field-label">{t('authEmail')}</label>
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
            </div>

            <div>
              <label className="field-label">{t('authPassword')}</label>
              <span className="relative block">
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={10}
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
              <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                {t('authPasswordHint')}
              </span>
              {password && (
                <span className="mt-1.5 flex items-center gap-2" aria-live="polite">
                  <span className="flex gap-1">
                    {[1, 2, 3, 4].map((i) => (
                      <span
                        key={i}
                        className="h-1.5 w-8 rounded-full transition-colors"
                        style={{
                          background:
                            i <= passwordStrength
                              ? STRENGTH_COLORS[passwordStrength - 1]
                              : 'var(--bg-hover)',
                        }}
                      />
                    ))}
                  </span>
                  <span className="text-[11px] font-semibold text-[color:var(--text-secondary)]">
                    {t('authStrength')} · {t(STRENGTH_KEYS[passwordStrength - 1])}
                  </span>
                </span>
              )}
            </div>

            <div>
              <label className="field-label">{t('authConfirmPassword')}</label>
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={10}
                maxLength={200}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="field"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label">{t('authCountry')}</label>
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
              </div>
              <div>
                <label className="field-label">{t('authCurrency')}</label>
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
              </div>
            </div>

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

            <button disabled={busy} className="btn btn-primary w-full">
              {busy ? '…' : t('signUp')}
            </button>
          </form>

          <p className="mt-4 text-center text-[13px] text-[color:var(--text-secondary)]">
            {t('authHasAccount')}{' '}
            <a
              href={nextPath !== '/wallet' ? `/login?next=${encodeURIComponent(nextPath)}` : '/login'}
              className="font-semibold text-[color:var(--accent)] hover:underline"
            >
              {t('signIn')}
            </a>
          </p>
        </div>

        <div className="mt-4 text-center">
          <a href="/" className="text-[12px] text-[color:var(--text-muted)] hover:text-[color:var(--text-secondary)]">
            ← {t('returnToMarket')}
          </a>
        </div>
      </div>
    </main>
  );
}
