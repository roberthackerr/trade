'use client';

export const dynamic = 'force-dynamic';

import { FormEvent, useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH } from '../lib/fx';
import BrandLogo, { BrandWordmark } from '../components/BrandLogo';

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

export default function LoginPage() {
  const { t } = useLanguage();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      await readResponse(response);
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

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12 sm:px-6">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]">
            <BrandLogo className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-black text-[color:var(--text-primary)]">{t('authTitleLogin')}</h1>
          <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">{t('authFormLeadLogin')}</p>
        </div>

        <div className="panel p-6">
          <form onSubmit={submit} className="space-y-4">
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
                  autoComplete="current-password"
                  required
                  minLength={1}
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
              <div className="mt-1.5 flex justify-end">
                <a href="/forgot-password" className="text-[12px] font-medium text-[color:var(--accent)] hover:underline">
                  {t('forgotPassword')}
                </a>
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
              {busy ? '…' : t('signIn')}
            </button>
          </form>

          <p className="mt-4 text-center text-[13px] text-[color:var(--text-secondary)]">
            {t('authNoAccount')}{' '}
            <a
              href={nextPath !== '/wallet' ? `/register?next=${encodeURIComponent(nextPath)}` : '/register'}
              className="font-semibold text-[color:var(--accent)] hover:underline"
            >
              {t('signUp')}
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
