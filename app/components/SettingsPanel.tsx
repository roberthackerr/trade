'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useLanguage, type Language } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { API_BASE_PATH, formatNumber, type AssetCode } from '../lib/fx';
import { WALLET_CURRENCIES, type AnyCurrency } from '../lib/pairs';
import { useMarket } from '../contexts/MarketContext';
import { prepareKycPhoto } from '../lib/image-compress';

type SettingsUser = { id: string; email: string; name: string; isAdmin: boolean };

interface DemoHolding {
  currency: string;
  amount: number;
  avgRateMga: number | null;
}

interface DemoTrade {
  id: string;
  side: 'buy' | 'sell';
  base: string;
  quote: string;
  amount: number;
  createdAt: number;
}

interface DemoSettings {
  initialBalance: number;
  balance: number;
  balances: Record<string, number>;
  holdings: DemoHolding[];
  trades: DemoTrade[];
}

type KycSide = 'front' | 'back' | 'selfie';
type KycDocumentRef = { publicId: string; url: string };

interface KycInfo {
  legalName: string;
  birthDate: string;
  nationality: string;
  documentType: string;
  documentLast4: string;
  status: string;
  reviewerNote: string | null;
  submittedAt: number;
  updatedAt: number;
  reviewedAt: number | null;
  documents?: Record<KycSide, KycDocumentRef | null>;
}

const KYC_SIDES: { id: KycSide; labelKey: string }[] = [
  { id: 'front', labelKey: 'kycPhotoFront' },
  { id: 'back', labelKey: 'kycPhotoBack' },
  { id: 'selfie', labelKey: 'kycPhotoSelfie' },
];

interface SettingsPayload {
  user: SettingsUser | null;
  preferences: { demoMode: boolean };
  demo: DemoSettings | null;
}

async function readJson<T>(response: Response): Promise<T> {
  const raw = await response.text();
  let data: (T & { error?: string }) | null = null;
  try {
    data = JSON.parse(raw) as T & { error?: string };
  } catch {
    data = null;
  }
  if (!data) throw new Error(`Réponse serveur invalide (${response.status}).`);
  if (!response.ok) throw new Error(data.error ?? `Erreur HTTP ${response.status}`);
  return data;
}

export default function SettingsPanel() {
  const { t, language, setLanguage } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const { walletCurrency, setWalletCurrency, quotes } = useMarket();
  const [user, setUser] = useState<SettingsUser | null | undefined>(undefined);
  const [demoMode, setDemoMode] = useState(false);
  const [demo, setDemo] = useState<DemoSettings | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [sessionsBusy, setSessionsBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [kyc, setKyc] = useState<KycInfo | null>(null);
  const [kycBusy, setKycBusy] = useState(false);
  const [kycError, setKycError] = useState('');
  const [kycNotice, setKycNotice] = useState('');
  const [kycUploading, setKycUploading] = useState<KycSide | null>(null);
  const [kycDocs, setKycDocs] = useState<Record<KycSide, KycDocumentRef | null>>({
    front: null,
    back: null,
    selfie: null,
  });
  const [kycForm, setKycForm] = useState({
    legalName: '',
    birthDate: '',
    nationality: '',
    documentType: 'national_id',
    documentNumber: '',
    consent: false,
  });

  const load = useCallback(async (attempt = 0) => {
    try {
      const response = await fetch(`${API_BASE_PATH}/api/settings`, { cache: 'no-store' });
      if (response.status === 401) {
        setUser(null);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await readJson<SettingsPayload>(response);
      setUser(data.user);
      if (data.user) setNameInput(data.user.name);
      setDemoMode(data.user ? data.preferences.demoMode === true : false);
      setDemo(data.user ? data.demo : null);
      if (!data.user) return;
      try {
        const kycResponse = await fetch(`${API_BASE_PATH}/api/kyc`, { cache: 'no-store' });
        if (kycResponse.ok) {
          const kycData = await readJson<{ kyc: KycInfo | null }>(kycResponse);
          setKyc(kycData.kyc);
          const existingKyc = kycData.kyc;
          setKycDocs({
            front: existingKyc?.documents?.front ?? null,
            back: existingKyc?.documents?.back ?? null,
            selfie: existingKyc?.documents?.selfie ?? null,
          });
          setKycForm((form) => ({
            ...form,
            legalName: existingKyc?.legalName || form.legalName || data.user?.name || '',
            birthDate: existingKyc?.birthDate ?? form.birthDate,
            nationality: existingKyc?.nationality ?? form.nationality,
            documentType: existingKyc?.documentType ?? form.documentType,
          }));
        }
      } catch {
        setKyc(null);
      }
    } catch (cause) {
      // Keep the previous/pending state on transient 5xx/network failures and
      // retry — only an explicit 401 signs the user out.
      if (attempt < 3) {
        window.setTimeout(() => void load(attempt + 1), 1200 * (attempt + 1));
        return;
      }
      setUser((current) => (current === undefined ? null : current));
      setError(cause instanceof Error ? cause.message : 'Chargement impossible.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!confirmReset) return;
    const id = window.setTimeout(() => setConfirmReset(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmReset]);

  async function savePreferences(payload: { demoMode?: boolean; resetDemo?: boolean }) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await readJson<SettingsPayload>(response);
      setUser(data.user);
      setDemoMode(data.preferences.demoMode);
      setDemo(data.demo);
      if (payload.resetDemo) setNotice(t('demoResetDone'));
      else if (payload.demoMode === true) setNotice(t('demoModeEnabledToast'));
      else if (payload.demoMode === false) setNotice(t('demoModeDisabledToast'));
      else setNotice(t('settingsSaved'));
      window.dispatchEvent(
        new CustomEvent('arx-demo-mode-changed', {
          detail: { demoMode: data.preferences.demoMode },
        }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Enregistrement impossible.');
    } finally {
      setBusy(false);
      setConfirmReset(false);
    }
  }

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = nameInput.trim();
    if (trimmed.length < 2) {
      setError(t('profileName') + ' : 2+');
      return;
    }
    setSavingName(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await readJson<SettingsPayload>(response);
      setUser(data.user);
      if (data.user) setNameInput(data.user.name);
      setNotice(t('profileSaved'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Enregistrement impossible.');
    } finally {
      setSavingName(false);
    }
  }

  async function revokeOtherSessions() {
    setSessionsBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/logout-others`, {
        method: 'POST',
      });
      await readJson(response);
      setNotice(t('sessionsRevoked'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Déconnexion impossible.');
    } finally {
      setSessionsBusy(false);
    }
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeleteError('');
    if (deleteConfirm.trim().toUpperCase() !== 'SUPPRIMER') {
      setDeleteError(t('deleteAccountPhraseError'));
      return;
    }
    if (!deletePassword) {
      setDeleteError(t('deleteAccountPasswordRequired'));
      return;
    }
    setDeleteBusy(true);
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/delete-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: deletePassword, confirm: deleteConfirm }),
      });
      await readJson(response);
      window.location.assign('/');
    } catch (cause) {
      setDeleteError(cause instanceof Error ? cause.message : 'Suppression impossible.');
      setDeleteBusy(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (newPassword !== confirmPassword) {
      setError(t('passwordMismatch'));
      return;
    }
    setPasswordBusy(true);
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      await readJson(response);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(t('passwordChanged'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Changement impossible.');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function uploadKycPhoto(side: KycSide, file: File | null) {
    if (!file) return;
    setKycError('');
    setKycNotice('');
    if (file.size > 25 * 1024 * 1024) {
      setKycError(t('kycPhotoTooBig'));
      return;
    }
    setKycUploading(side);
    try {
      const prepared = await prepareKycPhoto(file);
      if (prepared.size > 8 * 1024 * 1024) {
        throw new Error(t('kycPhotoTooBig'));
      }
      const body = new FormData();
      body.append('side', side);
      body.append('file', prepared, prepared.name || `${side}.jpg`);
      const response = await fetch(`${API_BASE_PATH}/api/kyc/upload`, {
        method: 'POST',
        body,
      });
      const data = await readJson<{ side: KycSide; publicId: string; url: string }>(response);
      setKycDocs((prev) => ({ ...prev, [side]: { publicId: data.publicId, url: data.url } }));
    } catch (cause) {
      setKycError(cause instanceof Error ? cause.message : t('kycPhotoError'));
    } finally {
      setKycUploading(null);
    }
  }

  async function submitKyc(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setKycBusy(true);
    setKycError('');
    setKycNotice('');
    try {
      if (!kycDocs.front) throw new Error(t('kycPhotoFrontRequired'));
      if (kycForm.documentType !== 'passport' && !kycDocs.back) {
        throw new Error(t('kycPhotoBackRequired'));
      }
      if (!kycDocs.selfie) throw new Error(t('kycPhotoSelfieRequired'));
      const response = await fetch(`${API_BASE_PATH}/api/kyc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...kycForm,
          documents: {
            front: kycDocs.front,
            back: kycDocs.back,
            selfie: kycDocs.selfie,
          },
        }),
      });
      const data = await readJson<{ kyc: KycInfo }>(response);
      setKyc(data.kyc);
      setKycDocs({
        front: data.kyc.documents?.front ?? kycDocs.front,
        back: data.kyc.documents?.back ?? kycDocs.back,
        selfie: data.kyc.documents?.selfie ?? kycDocs.selfie,
      });
      setKycForm((form) => ({ ...form, documentNumber: '', consent: false }));
      setNotice(t('kycSent'));
    } catch (cause) {
      setKycError(cause instanceof Error ? cause.message : 'Envoi impossible.');
    } finally {
      setKycBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await fetch(`${API_BASE_PATH}/api/auth/logout`, { method: 'POST' });
      setUser(null);
      setKyc(null);
    } catch {
      setError('Déconnexion impossible.');
    } finally {
      setBusy(false);
    }
  }

  if (user === undefined) {
    return (
      <div className="panel panel-pad space-y-3">
        <div className="h-4 w-32 animate-pulse rounded bg-[color:var(--bg-elevated)]" />
        <div className="h-12 w-full animate-pulse rounded-xl bg-[color:var(--bg-elevated)]" />
        <div className="h-24 w-full animate-pulse rounded-xl bg-[color:var(--bg-elevated)]" />
      </div>
    );
  }

  if (!user) {
    return (
      <section className="panel panel-pad mx-auto max-w-lg text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
          </svg>
        </span>
        <h2 className="mt-4 text-xl font-semibold text-[color:var(--text-primary)]">
          {t('settingsSignInTitle')}
        </h2>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[color:var(--text-secondary)]">
          {t('settingsSignInBody')}
        </p>
        <a href="/login?next=%2Fsettings" className="btn btn-primary mt-6 no-underline">
          {t('signIn')}
        </a>
      </section>
    );
  }

  const languages: { code: Language; label: string }[] = [
    { code: 'mg', label: 'MG' },
    { code: 'fr', label: 'FR' },
    { code: 'en', label: 'EN' },
  ];

  const holdingsValue = (demo?.holdings ?? []).reduce((sum, h) => {
    const rate =
      h.currency === 'MGA'
        ? 1
        : quotes?.[h.currency as AssetCode]?.bidMga ?? h.avgRateMga ?? 0;
    return sum + (demo?.balances[h.currency] ?? h.amount) * rate;
  }, 0);
  const demoTotal = (demo?.balance ?? 0) + holdingsValue;
  const pnlPct =
    demo && demo.initialBalance > 0
      ? ((demoTotal - demo.initialBalance) / demo.initialBalance) * 100
      : null;

  return (
    <div className="space-y-4">
      {/* Account */}
      <section className="panel panel-pad">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[color:var(--accent)] text-lg font-bold text-[color:var(--accent-ink)]">
              {user.name.trim().charAt(0).toUpperCase() || 'A'}
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-[15px] font-semibold text-[color:var(--text-primary)]">
                {user.name}
              </h2>
              <p className="truncate text-[12px] text-[color:var(--text-muted)]">{user.email}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {user.isAdmin && (
              <a href="/admin" className="btn btn-secondary btn-sm no-underline">
                Admin
              </a>
            )}
            <a
              href={`${API_BASE_PATH}/api/account/export`}
              className="btn btn-secondary btn-sm no-underline"
            >
              {t('exportData')}
            </a>
            <button
              type="button"
              disabled={busy}
              onClick={() => void signOut()}
              className="btn btn-ghost btn-sm"
            >
              {t('signOut')}
            </button>
          </div>
        </div>
        <form onSubmit={saveName} className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="block flex-1">
            <span className="field-label">{t('profileName')}</span>
            <input
              type="text"
              minLength={2}
              maxLength={60}
              autoComplete="name"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              className="field"
            />
          </label>
          <button
            type="submit"
            disabled={savingName || busy || nameInput.trim() === user.name || nameInput.trim().length < 2}
            className="btn btn-primary btn-sm disabled:opacity-40"
          >
            {savingName ? '…' : t('profileSave')}
          </button>
        </form>
      </section>

      {/* Account security */}
      <section className="panel panel-pad" aria-label={t('securityTitle')}>
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3 5 6v5c0 4.4 3 8 7 10 4-2 7-5.6 7-10V6l-7-3Z" />
              <path d="M9.5 12.2 11.3 14l3.5-3.8" />
            </svg>
          </span>
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[color:var(--text-primary)]">
              {t('securityTitle')}
            </h2>
            <p className="mt-0.5 text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
              {t('securityHint')}
            </p>
          </div>
        </div>
        <form onSubmit={changePassword} className="mt-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="field-label">{t('currentPassword')}</span>
              <input
                required
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="field"
              />
            </label>
            <label className="block">
              <span className="field-label">{t('newPassword')}</span>
              <input
                required
                type="password"
                autoComplete="new-password"
                minLength={10}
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
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="field"
              />
            </label>
          </div>
          <button
            type="submit"
            disabled={passwordBusy}
            className="btn btn-primary btn-sm disabled:opacity-50"
          >
            {passwordBusy ? '…' : t('changePassword')}
          </button>
        </form>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--border-subtle)] pt-3">
          <p className="max-w-md text-[11px] leading-relaxed text-[color:var(--text-muted)]">
            {t('sessionsHint')}
          </p>
          <button
            type="button"
            disabled={sessionsBusy}
            onClick={() => void revokeOtherSessions()}
            className="btn btn-secondary btn-sm disabled:opacity-50"
          >
            {sessionsBusy ? '…' : t('sessionsRevoke')}
          </button>
        </div>
      </section>

      {/* Optional KYC identity verification */}
      <section className="panel panel-pad" aria-label={t('kycTitle')}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-[color:var(--text-primary)]">
                {t('kycTitle')}
              </h2>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                style={{
                  background:
                    kyc?.status === 'verified'
                      ? 'color-mix(in srgb, var(--positive) 14%, transparent)'
                      : kyc?.status === 'rejected'
                        ? 'color-mix(in srgb, var(--negative) 12%, transparent)'
                        : kyc
                          ? 'color-mix(in srgb, #f59e0b 16%, transparent)'
                          : 'var(--bg-elevated)',
                  color:
                    kyc?.status === 'verified'
                      ? 'var(--positive)'
                      : kyc?.status === 'rejected'
                        ? 'var(--negative)'
                        : kyc
                          ? '#f59e0b'
                          : 'var(--text-muted)',
                }}
              >
                {!kyc
                  ? t('kycStatusNone')
                  : kyc.status === 'verified'
                    ? t('kycStatusVerified')
                    : kyc.status === 'rejected'
                      ? t('kycStatusRejected')
                      : t('kycStatusPending')}
              </span>
            </div>
            <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
              {t('kycDesc')}
            </p>
          </div>
        </div>

        {kyc?.status === 'rejected' && kyc.reviewerNote && (
          <p
            role="alert"
            className="mt-3 rounded-xl border px-3 py-2.5 text-sm"
            style={{
              borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
              background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
              color: 'var(--text-primary)',
            }}
          >
            {kyc.reviewerNote}
          </p>
        )}

        {kyc?.status === 'verified' ? (
          <div className="panel-inset mt-4 grid gap-1.5 p-3.5 text-[12px] sm:grid-cols-2">
            <p><span className="text-[color:var(--text-muted)]">{t('kycLegalName')} : </span>{kyc.legalName}</p>
            <p><span className="text-[color:var(--text-muted)]">{t('kycDob')} : </span>{kyc.birthDate}</p>
            <p><span className="text-[color:var(--text-muted)]">{t('kycNationality')} : </span>{kyc.nationality}</p>
            <p>
              <span className="text-[color:var(--text-muted)]">{t('kycDocType')} : </span>
              ••••{kyc.documentLast4}
            </p>
          </div>
        ) : (
          <form onSubmit={submitKyc} className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="field-label">{t('kycLegalName')}</span>
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  autoComplete="name"
                  value={kycForm.legalName}
                  onChange={(e) => setKycForm((f) => ({ ...f, legalName: e.target.value }))}
                  className="field"
                />
              </label>
              <label className="block">
                <span className="field-label">{t('kycDob')}</span>
                <input
                  required
                  type="date"
                  value={kycForm.birthDate}
                  onChange={(e) => setKycForm((f) => ({ ...f, birthDate: e.target.value }))}
                  className="field"
                />
              </label>
              <label className="block">
                <span className="field-label">{t('kycNationality')}</span>
                <input
                  required
                  minLength={2}
                  maxLength={60}
                  value={kycForm.nationality}
                  onChange={(e) => setKycForm((f) => ({ ...f, nationality: e.target.value }))}
                  className="field"
                />
              </label>
              <label className="block">
                <span className="field-label">{t('kycDocType')}</span>
                <select
                  value={kycForm.documentType}
                  onChange={(e) => setKycForm((f) => ({ ...f, documentType: e.target.value }))}
                  className="field"
                >
                  <option value="national_id">{t('kycDocNationalId')}</option>
                  <option value="passport">{t('kycDocPassport')}</option>
                  <option value="driving_license">{t('kycDocLicense')}</option>
                </select>
              </label>
            </div>
            <div className="space-y-2">
              <p className="field-label">{t('kycPhotosTitle')}</p>
              <p className="text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                {t('kycPhotosHint')}
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {KYC_SIDES.map((slot) => {
                  const optional = slot.id === 'back' && kycForm.documentType === 'passport';
                  const doc = kycDocs[slot.id];
                  const uploading = kycUploading === slot.id;
                  return (
                    <div
                      key={slot.id}
                      className="relative overflow-hidden rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)]"
                    >
                      <div className="flex aspect-[4/3] items-center justify-center bg-[color:var(--bg-surface)]">
                        {doc ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={doc.url}
                            alt={t(slot.labelKey)}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span className="px-2 text-center text-[11px] text-[color:var(--text-muted)]">
                            {uploading ? t('kycPhotoUploading') : t('kycPhotoEmpty')}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1 p-2">
                        <p className="text-[11px] font-semibold text-[color:var(--text-primary)]">
                          {t(slot.labelKey)}
                          {optional && (
                            <span className="ml-1 font-normal text-[color:var(--text-muted)]">
                              ({t('kycPhotoOptional')})
                            </span>
                          )}
                        </p>
                        <label
                          className={`btn btn-secondary btn-sm block cursor-pointer text-center text-[11px] ${
                            uploading || kycBusy ? 'pointer-events-none opacity-50' : ''
                          }`}
                        >
                          {uploading
                            ? t('kycPhotoUploading')
                            : doc
                              ? t('kycPhotoChange')
                              : t('kycPhotoChoose')}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            className="sr-only"
                            disabled={uploading || kycBusy}
                            onChange={(e) => {
                              const file = e.target.files?.[0] ?? null;
                              e.target.value = '';
                              void uploadKycPhoto(slot.id, file);
                            }}
                          />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                {t('kycPhotosPrivacy')}
              </p>
            </div>
            <label className="block">
              <span className="field-label">{t('kycDocNumber')}</span>
              <input
                required
                minLength={5}
                maxLength={30}
                autoComplete="off"
                inputMode="text"
                value={kycForm.documentNumber}
                onChange={(e) => setKycForm((f) => ({ ...f, documentNumber: e.target.value }))}
                className="field num font-mono"
              />
              <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                {t('kycDocHint')}
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
              <input
                required
                type="checkbox"
                checked={kycForm.consent}
                onChange={(e) => setKycForm((f) => ({ ...f, consent: e.target.checked }))}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
              />
              <span>{t('kycConsent')}</span>
            </label>
            {kycError && (
              <p
                role="alert"
                className="rounded-xl border px-3 py-2.5 text-sm"
                style={{
                  borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
                  background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
                  color: 'var(--text-primary)',
                }}
              >
                {kycError}
              </p>
            )}
            <button type="submit" disabled={kycBusy} className="btn btn-primary btn-sm disabled:opacity-50">
              {kycBusy ? '…' : t('kycSubmit')}
            </button>
          </form>
        )}
      </section>

      {/* Demo mode */}
      <section className="panel panel-pad" aria-label={t('demoModeTitle')}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold text-[color:var(--text-primary)]">
                {t('demoModeTitle')}
              </h2>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                style={{
                  background: demoMode
                    ? 'color-mix(in srgb, #f59e0b 16%, transparent)'
                    : 'var(--bg-elevated)',
                  color: demoMode ? '#f59e0b' : 'var(--text-muted)',
                }}
              >
                {demoMode ? t('demoStateOn') : t('demoStateOff')}
              </span>
            </div>
            <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
              {t('demoModeDesc')}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={demoMode}
            aria-label={t('demoModeTitle')}
            disabled={busy}
            onClick={() => void savePreferences({ demoMode: !demoMode })}
            className={`relative h-8 w-14 shrink-0 rounded-full border transition disabled:opacity-50 ${
              demoMode
                ? 'border-amber-400/50 bg-amber-400/80'
                : 'border-[color:var(--border-strong)] bg-[color:var(--bg-elevated)]'
            }`}
            style={demoMode ? { background: '#f59e0b' } : undefined}
          >
            <span
              className={`absolute top-1/2 h-6 w-6 -translate-y-1/2 rounded-full bg-white shadow transition-all ${
                demoMode ? 'left-[26px]' : 'left-[3px]'
              }`}
            />
          </button>
        </div>

        {demoMode && demo && (
          <div
            className="mt-4 rounded-2xl border p-3.5"
            style={{
              borderColor: 'color-mix(in srgb, #f59e0b 32%, transparent)',
              background: 'color-mix(in srgb, #f59e0b 7%, transparent)',
            }}
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                  {t('demoVirtualBalance')}
                </p>
                <p className="num mt-1 font-mono text-2xl font-semibold tracking-tight text-[color:var(--text-primary)]">
                  {formatNumber(demo.balance, 0, language)} Ar
                </p>
                {pnlPct !== null && (
                  <p
                    className="num mt-0.5 font-mono text-[11px] font-semibold"
                    style={{ color: pnlPct >= 0 ? 'var(--positive)' : 'var(--negative)' }}
                  >
                    {pnlPct >= 0 ? '+' : ''}
                    {pnlPct.toFixed(2)}% · {formatNumber(demoTotal, 0, language)} Ar
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={busy || demo.trades.length === 0}
                onClick={() => {
                  if (!confirmReset) {
                    setConfirmReset(true);
                    return;
                  }
                  void savePreferences({ resetDemo: true });
                }}
                className="btn btn-secondary btn-sm disabled:opacity-40"
              >
                {confirmReset ? t('demoResetConfirm') : t('resetPaper')}
              </button>
            </div>
            <p className="mt-2 text-[11px] text-[color:var(--text-muted)]">
              {t('paperDemoNote')}
              {demo.trades.length > 0 &&
                ` · ${demo.trades.length} ${t('demoTradesCount')}`}
            </p>
          </div>
        )}
      </section>

      {/* Appearance & language */}
      <section className="panel panel-pad" aria-label={t('settingsAppearance')}>
        <h2 className="text-[15px] font-semibold text-[color:var(--text-primary)]">
          {t('settingsAppearance')}
        </h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="panel-inset flex items-center justify-between gap-3 p-3">
            <span className="text-[12px] font-medium text-[color:var(--text-secondary)]">
              {t('settingsLanguage')}
            </span>
            <div className="flex items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-0.5" role="group" aria-label={t('settingsLanguage')}>
              {languages.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  aria-pressed={language === item.code}
                  onClick={() => setLanguage(item.code)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                    language === item.code
                      ? 'bg-[color:var(--text-primary)] text-[color:var(--bg-canvas)]'
                      : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="panel-inset flex items-center justify-between gap-3 p-3">
            <span className="text-[12px] font-medium text-[color:var(--text-secondary)]">
              {t('settingsTheme')}
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              className="btn btn-secondary btn-sm"
            >
              {theme === 'dark' ? t('themeLight') : t('themeDark')}
            </button>
          </div>
          <div className="panel-inset flex items-center justify-between gap-3 p-3">
            <span className="text-[12px] font-medium text-[color:var(--text-secondary)]">
              {t('walletCurrency')}
            </span>
            <select
              value={walletCurrency}
              aria-label={t('walletCurrency')}
              onChange={(event) => {
                const code = event.target.value as AnyCurrency;
                if (!WALLET_CURRENCIES.includes(code)) return;
                setWalletCurrency(code);
                setNotice(t('settingsSaved'));
              }}
              className="field num !w-auto py-1 font-mono text-[11px]"
            >
              {WALLET_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Data & account deletion */}
      <section
        className="panel panel-pad"
        aria-label={t('dangerZone')}
        style={{
          borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
        }}
      >
        <div className="flex items-start gap-3">
          <span
            className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl"
            style={{
              background: 'color-mix(in srgb, var(--negative) 12%, transparent)',
              color: 'var(--negative)',
            }}
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 9v4" />
              <path d="M12 17h.01" />
              <path d="M10.3 3.6 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z" />
            </svg>
          </span>
          <div className="min-w-0">
            <h2
              className="text-[15px] font-semibold"
              style={{ color: 'var(--negative)' }}
            >
              {t('dangerZone')}
            </h2>
            <p className="mt-0.5 max-w-xl text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
              {t('deleteAccountDesc')}
            </p>
            <p className="mt-1.5 max-w-xl text-[11px] leading-relaxed text-[color:var(--text-muted)]">
              {t('exportDataHint')}
            </p>
          </div>
        </div>

        {!deleteOpen ? (
          <button
            type="button"
            onClick={() => {
              setDeleteOpen(true);
              setDeleteError('');
            }}
            className="btn btn-sm mt-4 border"
            style={{
              borderColor: 'color-mix(in srgb, var(--negative) 45%, transparent)',
              background: 'color-mix(in srgb, var(--negative) 10%, transparent)',
              color: 'var(--negative)',
            }}
          >
            {t('deleteAccountButton')}
          </button>
        ) : (
          <form onSubmit={deleteAccount} className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="field-label">{t('deleteAccountPassword')}</span>
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(event) => setDeletePassword(event.target.value)}
                  className="field"
                />
              </label>
              <label className="block">
                <span className="field-label">{t('deleteAccountConfirmLabel')}</span>
                <input
                  required
                  type="text"
                  autoComplete="off"
                  autoCapitalize="characters"
                  placeholder="SUPPRIMER"
                  value={deleteConfirm}
                  onChange={(event) => setDeleteConfirm(event.target.value)}
                  className="field num font-mono uppercase"
                />
              </label>
            </div>
            {deleteError && (
              <p
                role="alert"
                className="rounded-xl border px-3 py-2 text-[12px]"
                style={{
                  borderColor: 'color-mix(in srgb, var(--negative) 35%, transparent)',
                  background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
                  color: 'var(--text-primary)',
                }}
              >
                {deleteError}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={deleteBusy || !deletePassword || deleteConfirm.trim().toUpperCase() !== 'SUPPRIMER'}
                className="btn btn-sm text-white disabled:opacity-45"
                style={{ background: 'var(--negative)' }}
              >
                {deleteBusy ? t('deleteAccountDeleting') : t('deleteAccountSubmit')}
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => {
                  setDeleteOpen(false);
                  setDeletePassword('');
                  setDeleteConfirm('');
                  setDeleteError('');
                }}
                className="btn btn-secondary btn-sm disabled:opacity-45"
              >
                {t('deleteAccountCancel')}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Feedback */}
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
      {notice && (
        <p
          role="status"
          className="rounded-xl border px-3 py-2.5 text-sm"
          style={{
            borderColor: 'color-mix(in srgb, var(--accent) 30%, transparent)',
            background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
            color: 'var(--text-primary)',
          }}
        >
          {notice}
        </p>
      )}

      {/* Shortcuts */}
      <section className="panel panel-pad">
        <div className="flex flex-wrap items-center gap-2">
          <a href="/chart" className="btn btn-primary btn-sm no-underline">
            {t('settingsGoChart')}
          </a>
          <a href="/wallet" className="btn btn-secondary btn-sm no-underline">
            {t('settingsGoWallet')}
          </a>
        </div>
        <p className="mt-3 text-[11px] text-[color:var(--text-muted)]">
          {t('settingsSecurityNote')}
        </p>
      </section>
    </div>
  );
}
