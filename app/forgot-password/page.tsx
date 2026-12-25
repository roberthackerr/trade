'use client';

import { FormEvent, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH } from '../lib/fx';

export default function ForgotPasswordPage() {
  const { t } = useLanguage();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const raw = await response.text();
      let data: { error?: string } | null = null;
      try {
        data = JSON.parse(raw) as { error?: string };
      } catch {
        data = null;
      }
      if (!response.ok) throw new Error(data?.error ?? `Erreur HTTP ${response.status}`);
      setSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Envoi impossible.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-10 sm:px-6">
      <section className="panel panel-pad">
        <h1 className="text-xl font-semibold text-[color:var(--text-primary)]">{t('forgotTitle')}</h1>
        <p className="mt-3 text-sm leading-relaxed text-[color:var(--text-secondary)]">
          {t('forgotBody')}
        </p>

        {sent ? (
          <div className="mt-5 space-y-4">
            <p
              role="status"
              className="rounded-xl border border-[color:var(--accent)]/40 bg-[color:var(--accent-soft)] px-3 py-2.5 text-sm text-[color:var(--text-primary)]"
            >
              {t('forgotSent')}
            </p>
            <div className="flex flex-wrap gap-2">
              <a href="/login" className="btn btn-primary no-underline">
                {t('signIn')}
              </a>
              <button
                type="button"
                onClick={() => setSent(false)}
                className="btn btn-secondary"
              >
                {t('forgotSend')}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-5 space-y-3">
            <label className="block">
              <span className="field-label">{t('forgotEmail')}</span>
              <input
                required
                type="email"
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="field"
                placeholder="vous@exemple.com"
              />
            </label>
            {error && (
              <p
                role="alert"
                className="rounded-xl border border-[color:var(--negative)]/40 bg-[color:var(--negative)]/10 px-3 py-2.5 text-sm text-[color:var(--negative)]"
              >
                {error}
              </p>
            )}
            <button type="submit" disabled={busy} className="btn btn-primary w-full disabled:opacity-50">
              {busy ? t('forgotSending') : t('forgotSend')}
            </button>
            <p className="text-center text-[12px] text-[color:var(--text-muted)]">
              <a href="/login" className="underline">
                {t('signIn')}
              </a>
            </p>
          </form>
        )}
      </section>
    </main>
  );
}
