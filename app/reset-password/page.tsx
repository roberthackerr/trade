'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH } from '../lib/fx';

export default function ResetPasswordPage() {
  const { t } = useLanguage();
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('token') ?? '';
    setToken(fromUrl);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    if (newPassword !== confirmPassword) {
      setError(t('passwordMismatch'));
      setBusy(false);
      return;
    }
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      const raw = await response.text();
      let data: { error?: string } | null = null;
      try {
        data = JSON.parse(raw) as { error?: string };
      } catch {
        data = null;
      }
      if (!response.ok) throw new Error(data?.error ?? `Erreur HTTP ${response.status}`);
      setDone(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Réinitialisation impossible.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-10 sm:px-6">
      <section className="panel panel-pad">
        <h1 className="text-xl font-semibold text-[color:var(--text-primary)]">{t('resetTitle')}</h1>
        <p className="mt-2 text-[13px] text-[color:var(--text-secondary)]">{t('resetBody')}</p>

        {done ? (
          <div className="mt-5">
            <p role="status" className="rounded-xl border border-[color:var(--accent)]/40 bg-[color:var(--accent-soft)] px-3 py-2.5 text-sm text-[color:var(--text-primary)]">
              {t('resetDone')}
            </p>
            <a href="/login" className="btn btn-primary mt-4 no-underline">
              {t('signIn')}
            </a>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-5 space-y-3">
            <label className="block">
              <span className="field-label">{t('newPassword')}</span>
              <input
                required
                type="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={200}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="field"
              />
            </label>
            <label className="block">
              <span className="field-label">{t('confirmPassword')}</span>
              <input
                required
                type="password"
                autoComplete="new-password"
                minLength={10}
                maxLength={200}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="field"
              />
            </label>
            {error && (
              <p role="alert" className="rounded-xl border border-[color:var(--negative)]/40 bg-[color:var(--negative)]/10 px-3 py-2.5 text-sm text-[color:var(--negative)]">
                {error}
              </p>
            )}
            <button disabled={busy || !token} className="btn btn-primary w-full">
              {busy ? '…' : t('changePassword')}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
