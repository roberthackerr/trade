'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLanguage, type Language } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import { API_BASE_PATH, formatNumber, type AssetCode } from '../lib/fx';
import { WALLET_CURRENCIES, type AnyCurrency } from '../lib/pairs';
import { useMarket } from '../contexts/MarketContext';
import { prepareAvatarPhoto, prepareKycPhoto } from '../lib/image-compress';
import { AVATAR_MAX_BYTES, normalizeUsername } from '../lib/profile-shared';

type SettingsUser = {
  id: string;
  email: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  isAdmin: boolean;
};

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


type SettingsSection = 'profile' | 'security' | 'appearance' | 'demo' | 'kyc' | 'danger';

type SettingsIconName =
  | 'profile'
  | 'shield'
  | 'sliders'
  | 'flask'
  | 'id'
  | 'database'
  | 'check'
  | 'download'
  | 'logout'
  | 'wallet'
  | 'chart'
  | 'history'
  | 'learn'
  | 'markets'
  | 'warning'
  | 'mail'
  | 'reset'
  | 'lock'
  | 'bot';

function SettingsIcon({
  name,
  className = 'h-4 w-4',
}: {
  name: SettingsIconName;
  className?: string;
}) {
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
    case 'profile':
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
        </svg>
      );
    case 'shield':
      return (
        <svg {...common}>
          <path d="M12 3 5 6v5c0 4.4 3 8 7 10 4-2 7-5.6 7-10V6l-7-3Z" />
          <path d="m9.5 12.2 1.8 1.8 3.5-3.8" />
        </svg>
      );
    case 'sliders':
      return (
        <svg {...common}>
          <path d="M4 7h8M18 7h2M4 17h2M12 17h8" />
          <circle cx="15" cy="7" r="2.2" />
          <circle cx="9" cy="17" r="2.2" />
        </svg>
      );
    case 'flask':
      return (
        <svg {...common}>
          <path d="M9 3h6M10 3v6l-5 8a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-8V3" />
          <path d="M7 15h10" />
        </svg>
      );
    case 'id':
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <circle cx="8.5" cy="11" r="2" />
          <path d="M5.5 16a3 3 0 0 1 6 0M14 10h4M14 14h3" />
        </svg>
      );
    case 'database':
      return (
        <svg {...common}>
          <ellipse cx="12" cy="6" rx="8" ry="3" />
          <path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="m5 12.5 4.5 4.5L19 7.5" />
        </svg>
      );
    case 'download':
      return (
        <svg {...common}>
          <path d="M12 3v12M7.5 10.5 12 15l4.5-4.5" />
          <path d="M4 19h16" />
        </svg>
      );
    case 'logout':
      return (
        <svg {...common}>
          <path d="M9 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H9" />
          <path d="M15 8l4 4-4 4M19 12H9" />
        </svg>
      );
    case 'wallet':
      return (
        <svg {...common}>
          <path d="M3.5 7.5A2.5 2.5 0 0 1 6 5h11a2 2 0 0 1 2 2v1" />
          <rect x="3.5" y="7.5" width="17" height="11.5" rx="2.5" />
          <path d="M16 13.2h2" />
        </svg>
      );
    case 'chart':
      return (
        <svg {...common}>
          <path d="M4 19V5M4 19h16" />
          <path d="m7 15 3.5-4 3 2.5L18 8" />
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
    case 'learn':
      return (
        <svg {...common}>
          <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z" />
          <path d="M4 19a2.5 2.5 0 0 1 2.5-2.5H20" />
        </svg>
      );
    case 'markets':
      return (
        <svg {...common}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.8" />
        </svg>
      );
    case 'warning':
      return (
        <svg {...common}>
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
          <path d="M10.3 3.6 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 3.6a2 2 0 0 0-3.4 0Z" />
        </svg>
      );
    case 'mail':
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="14" rx="3" />
          <path d="m4 7 8 6 8-6" />
        </svg>
      );
    case 'reset':
      return (
        <svg {...common}>
          <path d="M4 4v6h6" />
          <path d="M5.2 15a8 8 0 1 0 .8-8.5L4 10" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...common}>
          <rect x="4" y="10" width="16" height="11" rx="2.5" />
          <path d="M8 10V7a4 4 0 0 1 8 0v3" />
        </svg>
      );
    case 'bot':
      return (
        <svg {...common}>
          <rect x="4" y="7" width="16" height="12" rx="3" />
          <path d="M9 3v4M15 3v4M9 12h.01M15 12h.01M9 16h6" />
        </svg>
      );
  }
}

type SectionTone = 'accent' | 'amber' | 'info' | 'danger';

const SECTION_TONES: Record<SectionTone, { bg: string; color: string; border: string }> = {
  accent: {
    bg: 'var(--accent-soft)',
    color: 'var(--accent)',
    border: 'color-mix(in srgb, var(--accent) 28%, transparent)',
  },
  amber: {
    bg: 'color-mix(in srgb, #f59e0b 14%, transparent)',
    color: '#f59e0b',
    border: 'color-mix(in srgb, #f59e0b 32%, transparent)',
  },
  info: {
    bg: 'color-mix(in srgb, var(--info) 12%, transparent)',
    color: 'var(--info)',
    border: 'color-mix(in srgb, var(--info) 30%, transparent)',
  },
  danger: {
    bg: 'color-mix(in srgb, var(--negative) 12%, transparent)',
    color: 'var(--negative)',
    border: 'color-mix(in srgb, var(--negative) 30%, transparent)',
  },
};

function SectionHeading({
  icon,
  title,
  desc,
  tone = 'accent',
  badge,
}: {
  icon: SettingsIconName;
  title: string;
  desc?: string;
  tone?: SectionTone;
  badge?: ReactNode;
}) {
  const palette = SECTION_TONES[tone];
  return (
    <div className="flex min-w-0 items-start gap-3">
      <span
        className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border"
        style={{
          background: palette.bg,
          borderColor: palette.border,
          color: palette.color,
        }}
      >
        <SettingsIcon name={icon} className="h-[18px] w-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-[color:var(--text-primary)]">
            {title}
          </h2>
          {badge}
        </div>
        {desc && (
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
            {desc}
          </p>
        )}
      </div>
    </div>
  );
}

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
  const [usernameInput, setUsernameInput] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const [avatarNotice, setAvatarNotice] = useState('');
  const [profileResult, setProfileResult] = useState<{ ok: boolean; message: string } | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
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
  const [activeTab, setActiveTab] = useState<SettingsSection>('profile');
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
      if (data.user) {
        setNameInput(data.user.name);
        setUsernameInput(data.user.username ?? '');
      }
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
    const timer = window.setTimeout(() => {
      const hash = window.location.hash.replace(/^#/, '');
      if (
        hash === 'profile' ||
        hash === 'security' ||
        hash === 'appearance' ||
        hash === 'demo' ||
        hash === 'kyc' ||
        hash === 'danger'
      ) {
        setActiveTab(hash);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function selectTab(tab: SettingsSection) {
    setActiveTab(tab);
    try {
      window.history.replaceState(null, '', `#${tab}`);
    } catch {
      // Hash deep-linking is optional.
    }
  }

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
    setProfileResult(null);
    const normalizedUsername = normalizeUsername(usernameInput);
    if (trimmed.length < 2) {
      setProfileResult({ ok: false, message: t('profileNameInvalid') });
      return;
    }
    if (!normalizedUsername) {
      setProfileResult({ ok: false, message: t('profileUsernameInvalid') });
      return;
    }
    setSavingName(true);
    try {
      const response = await fetch(`${API_BASE_PATH}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed, username: normalizedUsername }),
      });
      const data = await readJson<SettingsPayload>(response);
      setUser(data.user);
      if (data.user) {
        setNameInput(data.user.name);
        setUsernameInput(data.user.username ?? '');
      }
      setProfileResult({ ok: true, message: t('profileSaved') });
      window.dispatchEvent(new Event('arx-profile-changed'));
    } catch (cause) {
      setProfileResult({
        ok: false,
        message: cause instanceof Error ? cause.message : 'Enregistrement impossible.',
      });
    } finally {
      setSavingName(false);
    }
  }

  async function uploadAvatar(file: File | null) {
    if (!file) return;
    setAvatarError('');
    setAvatarNotice('');
    if (!file.type.startsWith('image/')) {
      setAvatarError(t('profileAvatarInvalid'));
      return;
    }
    setAvatarBusy(true);
    try {
      const prepared = await prepareAvatarPhoto(file);
      if (prepared.size > AVATAR_MAX_BYTES) {
        setAvatarError(t('profileAvatarTooBig'));
        return;
      }
      const body = new FormData();
      body.append('file', prepared, prepared.name || 'avatar.jpg');
      const response = await fetch(`${API_BASE_PATH}/api/account/avatar`, {
        method: 'POST',
        body,
      });
      const data = await readJson<{ avatarUrl: string | null }>(response);
      setUser((current) =>
        current ? { ...current, avatarUrl: data.avatarUrl } : current,
      );
      setAvatarNotice(t('profileAvatarSaved'));
      window.dispatchEvent(new Event('arx-profile-changed'));
    } catch (cause) {
      setAvatarError(cause instanceof Error ? cause.message : t('profileAvatarError'));
    } finally {
      setAvatarBusy(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  }

  async function removeAvatar() {
    setAvatarError('');
    setAvatarNotice('');
    setAvatarBusy(true);
    try {
      const response = await fetch(`${API_BASE_PATH}/api/account/avatar`, {
        method: 'DELETE',
      });
      const data = await readJson<{ avatarUrl: string | null }>(response);
      setUser((current) =>
        current ? { ...current, avatarUrl: data.avatarUrl } : current,
      );
      setAvatarNotice(t('profileAvatarRemoved'));
      window.dispatchEvent(new Event('arx-profile-changed'));
    } catch (cause) {
      setAvatarError(cause instanceof Error ? cause.message : t('profileAvatarError'));
    } finally {
      setAvatarBusy(false);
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
      <div className="grid gap-4 lg:grid-cols-[290px_minmax(0,1fr)] lg:items-start">
        <div className="panel space-y-4 p-4">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 animate-pulse rounded-full bg-[color:var(--bg-elevated)]" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-28 animate-pulse rounded bg-[color:var(--bg-elevated)]" />
              <div className="h-2.5 w-36 animate-pulse rounded bg-[color:var(--bg-elevated)]" />
            </div>
          </div>
          <div className="h-10 w-full animate-pulse rounded-xl bg-[color:var(--bg-elevated)]" />
          <div className="h-10 w-full animate-pulse rounded-xl bg-[color:var(--bg-elevated)]" />
        </div>
        <div className="settings-card space-y-4 p-5">
          <div className="h-5 w-40 animate-pulse rounded bg-[color:var(--bg-elevated)]" />
          <div className="h-16 w-full animate-pulse rounded-2xl bg-[color:var(--bg-elevated)]" />
          <div className="h-28 w-full animate-pulse rounded-2xl bg-[color:var(--bg-elevated)]" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <section className="settings-card relative mx-auto max-w-lg overflow-hidden p-8 text-center">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-16 -top-20 h-52 w-52 rounded-full blur-3xl"
          style={{ background: 'color-mix(in srgb, var(--accent) 22%, transparent)' }}
        />
        <div className="relative">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-[color:var(--accent)]/25 bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
            <SettingsIcon name="lock" className="h-6 w-6" />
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
        </div>
      </section>
    );
  }

  const languages: { code: Language; label: string; name: string }[] = [
    { code: 'mg', label: 'MG', name: 'Malagasy' },
    { code: 'fr', label: 'FR', name: 'Français' },
    { code: 'en', label: 'EN', name: 'English' },
  ];

  const tabs: { id: SettingsSection; label: string; icon: SettingsIconName }[] = [
    { id: 'profile', label: t('settingsProfileTab'), icon: 'profile' },
    { id: 'security', label: t('settingsSecurityTab'), icon: 'shield' },
    { id: 'appearance', label: t('settingsAppearanceTab'), icon: 'sliders' },
    { id: 'demo', label: t('settingsDemoTab'), icon: 'flask' },
    { id: 'kyc', label: t('settingsKycTab'), icon: 'id' },
    { id: 'danger', label: t('settingsDangerTab'), icon: 'database' },
  ];

  const shortcuts: { href: string; label: string; icon: SettingsIconName }[] = [
    { href: '/wallet', label: t('settingsGoWallet'), icon: 'wallet' },
    { href: '/chart', label: t('settingsGoChart'), icon: 'chart' },
    { href: '/bot', label: t('settingsGoBot'), icon: 'bot' },
    { href: '/wallet/history', label: t('settingsGoHistory'), icon: 'history' },
    { href: '/markets', label: t('settingsGoMarkets'), icon: 'markets' },
    { href: '/learn', label: t('settingsGoLearn'), icon: 'learn' },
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

  const isDemo = demoMode;
  const accountBadgeStyle = {
    background: isDemo
      ? 'color-mix(in srgb, #f59e0b 16%, transparent)'
      : 'var(--accent-soft)',
    color: isDemo ? '#f59e0b' : 'var(--accent)',
    borderColor: isDemo
      ? 'color-mix(in srgb, #f59e0b 32%, transparent)'
      : 'color-mix(in srgb, var(--accent) 28%, transparent)',
  };

  const kycStatusLabel = !kyc
    ? t('kycStatusNone')
    : kyc.status === 'verified'
      ? t('kycStatusVerified')
      : kyc.status === 'rejected'
        ? t('kycStatusRejected')
        : t('kycStatusPending');
  const kycPalette =
    kyc?.status === 'verified'
      ? SECTION_TONES.accent
      : kyc?.status === 'rejected'
        ? SECTION_TONES.danger
        : kyc
          ? SECTION_TONES.amber
          : {
              bg: 'var(--bg-elevated)',
              color: 'var(--text-muted)',
              border: 'var(--border-subtle)',
            };
  const kycSteps = [
    { label: t('settingsKycStep1'), done: !!kyc },
    { label: t('settingsKycStep2'), done: !!kyc },
    { label: t('settingsKycStep3'), done: kyc?.status === 'verified' },
  ];

  const passwordLongEnough = newPassword.length >= 10;
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  return (
    <div className="grid gap-4 lg:grid-cols-[290px_minmax(0,1fr)] lg:items-start">
      <aside className="panel overflow-hidden lg:sticky lg:top-[92px]">
        <div className="relative overflow-hidden border-b border-[color:var(--border-subtle)] p-4">
          <div
            aria-hidden
            className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full blur-3xl"
            style={{ background: 'color-mix(in srgb, var(--accent) 24%, transparent)' }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-20 left-4 h-32 w-32 rounded-full blur-3xl"
            style={{ background: 'rgba(56, 189, 248, 0.12)' }}
          />
          <div className="relative flex items-center gap-3">
            <span className="relative h-12 w-12 shrink-0">
              <span className="grid h-full w-full place-items-center overflow-hidden rounded-2xl bg-[linear-gradient(145deg,#34d399_0%,#059669_58%,#0284c7_125%)] text-[18px] font-black text-white shadow-lg">
                {user.avatarUrl ? (
                  <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" />
                ) : (
                  user.name.trim().charAt(0).toUpperCase() || 'A'
                )}
              </span>
              <span
                aria-hidden
                className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[color:var(--bg-surface)] ${
                  isDemo ? 'bg-amber-400' : 'bg-[color:var(--positive)]'
                }`}
              />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-[14px] font-bold text-[color:var(--text-primary)]">
                {user.name}
              </h2>
              {user.username && (
                <p className="truncate font-mono text-[11px] font-semibold text-[color:var(--accent)]">
                  @{user.username}
                </p>
              )}
              <p className="truncate text-[11px] text-[color:var(--text-muted)]">{user.email}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                <span
                  className="rounded-md border px-1.5 py-0.5 font-mono text-[8.5px] font-black uppercase tracking-wider"
                  style={accountBadgeStyle}
                >
                  {isDemo ? t('settingsAccountTypeDemo') : t('settingsAccountTypeReal')}
                </span>
                {user.isAdmin && (
                  <span className="rounded-md bg-[color:var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[8.5px] font-black uppercase tracking-wider text-[color:var(--text-muted)]">
                    {t('settingsRoleAdmin')}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <nav
          role="tablist"
          aria-label={t('settingsTabsLabel')}
          className="no-scrollbar flex gap-1.5 overflow-x-auto p-2 lg:flex-col lg:gap-1 lg:overflow-visible"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`settings-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`settings-panel-${tab.id}`}
                onClick={() => selectTab(tab.id)}
                className={`settings-tab relative flex shrink-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-[12px] font-semibold transition lg:w-full ${
                  active
                    ? 'border-[color:var(--accent)]/35 bg-[color:var(--accent-soft)] text-[color:var(--accent)] shadow-sm'
                    : 'border-transparent text-[color:var(--text-secondary)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]'
                }`}
              >
                <span
                  className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg border ${
                    active
                      ? 'border-[color:var(--accent)]/25 bg-[color:var(--bg-surface)] text-[color:var(--accent)]'
                      : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-muted)]'
                  }`}
                >
                  <SettingsIcon name={tab.icon} className="h-[15px] w-[15px]" />
                </span>
                <span className="whitespace-nowrap">{tab.label}</span>
                {tab.id === 'demo' && isDemo && (
                  <span
                    aria-hidden
                    className="ml-auto hidden h-1.5 w-1.5 rounded-full bg-amber-400 lg:block"
                  />
                )}
                {tab.id === 'kyc' && kyc?.status === 'verified' && (
                  <SettingsIcon
                    name="check"
                    className="ml-auto hidden h-3.5 w-3.5 text-[color:var(--positive)] lg:block"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="hidden border-t border-[color:var(--border-subtle)] p-3 lg:block">
          <p className="px-1 pb-2 text-[9.5px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
            {t('settingsShortcutsTitle')}
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {shortcuts.slice(0, 3).map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="flex flex-col items-center gap-1.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-1.5 py-2.5 text-center text-[10px] font-semibold text-[color:var(--text-secondary)] no-underline transition hover:border-[color:var(--border-strong)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]"
              >
                <SettingsIcon name={item.icon} className="h-4 w-4" />
                <span className="line-clamp-2 leading-tight">{item.label}</span>
              </a>
            ))}
          </div>
        </div>
      </aside>

      <div className="min-w-0 space-y-3">
        {(error || notice) && (
          <div className="space-y-2" aria-live="polite">
            {error && (
              <div
                role="alert"
                className="flex items-start justify-between gap-3 rounded-2xl border px-3.5 py-3 text-[12.5px] leading-relaxed"
                style={{
                  borderColor: 'color-mix(in srgb, var(--negative) 32%, transparent)',
                  background: 'color-mix(in srgb, var(--negative) 9%, transparent)',
                  color: 'var(--text-primary)',
                }}
              >
                <span className="min-w-0 flex-1">{error}</span>
                <button
                  type="button"
                  aria-label={t('wClose')}
                  onClick={() => setError('')}
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[14px] leading-none text-[color:var(--text-muted)] transition hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]"
                >
                  ×
                </button>
              </div>
            )}
            {notice && (
              <div
                role="status"
                className="flex items-start justify-between gap-3 rounded-2xl border px-3.5 py-3 text-[12.5px] leading-relaxed"
                style={{
                  borderColor: 'color-mix(in srgb, var(--accent) 32%, transparent)',
                  background: 'color-mix(in srgb, var(--accent) 9%, transparent)',
                  color: 'var(--text-primary)',
                }}
              >
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <SettingsIcon name="check" className="h-4 w-4 shrink-0 text-[color:var(--accent)]" />
                  {notice}
                </span>
                <button
                  type="button"
                  aria-label={t('wClose')}
                  onClick={() => setNotice('')}
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-[14px] leading-none text-[color:var(--text-muted)] transition hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]"
                >
                  ×
                </button>
              </div>
            )}
          </div>
        )}

        {activeTab === 'profile' && (
          <div
            key="profile"
            role="tabpanel"
            id="settings-panel-profile"
            aria-labelledby="settings-tab-profile"
            className="settings-panel-enter space-y-3"
          >
            <section className="settings-card overflow-hidden">
              <div className="border-b border-[color:var(--border-subtle)] px-4 py-4 sm:px-5">
                <SectionHeading
                  icon="profile"
                  title={t('settingsProfileTitle')}
                  desc={t('settingsProfileDesc')}
                />
              </div>
              <div className="space-y-4 p-4 sm:p-5">
                <div className="panel-inset rounded-2xl p-3.5 sm:p-4">
                  <div className="flex items-center gap-3.5 sm:gap-5">
                    <div className="relative shrink-0">
                      <span
                        aria-hidden
                        className="pointer-events-none absolute -inset-2 rounded-full blur-xl"
                        style={{ background: 'color-mix(in srgb, var(--accent) 20%, transparent)' }}
                      />
                      <span className="relative grid h-[68px] w-[68px] place-items-center overflow-hidden rounded-full border-2 border-[color:var(--bg-surface)] bg-[linear-gradient(145deg,#34d399_0%,#059669_58%,#0284c7_125%)] text-2xl font-black text-white shadow-xl sm:h-24 sm:w-24">
                        {user.avatarUrl ? (
                          <img
                            src={user.avatarUrl}
                            alt={t('profileAvatarAlt')}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          user.name.trim().charAt(0).toUpperCase() || 'A'
                        )}
                      </span>
                      <span
                        aria-hidden
                        className="absolute bottom-1 right-1 h-4 w-4 rounded-full border-2 border-[color:var(--bg-canvas)] bg-[color:var(--positive)]"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-bold text-[color:var(--text-primary)]">
                        {t('profileAvatarTitle')}
                      </p>
                      <p className="mt-0.5 text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
                        {t('profileAvatarHint')}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(event) => void uploadAvatar(event.target.files?.[0] ?? null)}
                        />
                        <button
                          type="button"
                          disabled={avatarBusy}
                          onClick={() => avatarInputRef.current?.click()}
                          className="btn btn-secondary btn-sm disabled:opacity-50"
                        >
                          <SettingsIcon name="profile" className="h-4 w-4" />
                          {avatarBusy
                            ? t('profileAvatarUploading')
                            : user.avatarUrl
                              ? t('profileAvatarChange')
                              : t('profileAvatarUpload')}
                        </button>
                        {user.avatarUrl && (
                          <button
                            type="button"
                            disabled={avatarBusy}
                            onClick={() => void removeAvatar()}
                            className="btn btn-ghost btn-sm text-[color:var(--negative)] disabled:opacity-50"
                          >
                            {t('profileAvatarRemove')}
                          </button>
                        )}
                      </div>
                      {avatarError && (
                        <p
                          role="alert"
                          className="mt-2 rounded-lg border px-2.5 py-1.5 text-[11.5px]"
                          style={{
                            borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
                            background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {avatarError}
                        </p>
                      )}
                      {avatarNotice && (
                        <p
                          role="status"
                          className="mt-2 rounded-lg border px-2.5 py-1.5 text-[11.5px]"
                          style={{
                            borderColor: 'color-mix(in srgb, var(--accent) 30%, transparent)',
                            background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {avatarNotice}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="panel-inset rounded-2xl p-3.5">
                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                      <SettingsIcon name="mail" className="h-3.5 w-3.5" />
                      {t('settingsEmailLabel')}
                    </div>
                    <p className="mt-1.5 break-all text-[13px] font-semibold text-[color:var(--text-primary)]">
                      {user.email}
                    </p>
                    <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                      {t('settingsEmailLocked')}
                    </p>
                  </div>
                  <div className="panel-inset rounded-2xl p-3.5">
                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                      <SettingsIcon name="shield" className="h-3.5 w-3.5" />
                      {t('settingsAccountStatus')}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <span
                        className="rounded-lg border px-2 py-1 text-[10px] font-bold"
                        style={accountBadgeStyle}
                      >
                        {isDemo ? t('settingsAccountTypeDemo') : t('settingsAccountTypeReal')}
                      </span>
                      <span className="rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 py-1 text-[10px] font-bold text-[color:var(--text-secondary)]">
                        {user.isAdmin ? t('settingsRoleAdmin') : t('settingsRoleMember')}
                      </span>
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                      {isDemo ? t('demoActiveBanner') : t('realTradingNote')}
                    </p>
                  </div>
                </div>

                <form onSubmit={saveName} className="panel-inset rounded-2xl p-3.5 sm:p-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="field-label">{t('profileName')}</span>
                      <input
                        type="text"
                        minLength={2}
                        maxLength={60}
                        autoComplete="name"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        className="field !min-h-[44px] text-[14px]"
                      />
                      <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                        {t('settingsProfileHint')}
                      </span>
                    </label>
                    <label className="block">
                      <span className="field-label">{t('profileUsername')}</span>
                      <span className="relative block">
                        <span
                          aria-hidden
                          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] font-semibold text-[color:var(--text-muted)]"
                        >
                          @
                        </span>
                        <input
                          type="text"
                          required
                          minLength={3}
                          maxLength={20}
                          autoComplete="username"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          value={usernameInput}
                          onChange={(e) =>
                            setUsernameInput(
                              e.target.value
                                .replace(/[^a-zA-Z0-9_]/g, '')
                                .toLowerCase(),
                            )
                          }
                          className="field !min-h-[44px] text-[14px]"
                          style={{ paddingLeft: 36 }}
                          placeholder="votre_pseudo"
                        />
                      </span>
                      <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                        {t('profileUsernameHint')}
                      </span>
                    </label>
                  </div>
                  {profileResult && (
                    <p
                      role={profileResult.ok ? 'status' : 'alert'}
                      className="mt-3 rounded-xl border px-3 py-2 text-[12px] leading-relaxed"
                      style={{
                        borderColor: profileResult.ok
                          ? 'color-mix(in srgb, var(--accent) 30%, transparent)'
                          : 'color-mix(in srgb, var(--negative) 30%, transparent)',
                        background: profileResult.ok
                          ? 'color-mix(in srgb, var(--accent) 8%, transparent)'
                          : 'color-mix(in srgb, var(--negative) 8%, transparent)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {profileResult.message}
                    </p>
                  )}
                  <div className="mt-3 flex items-center justify-end">
                    <button
                      type="submit"
                      disabled={
                        savingName ||
                        busy ||
                        nameInput.trim().length < 2 ||
                        !normalizeUsername(usernameInput) ||
                        (nameInput.trim() === user.name &&
                          normalizeUsername(usernameInput) === user.username)
                      }
                      className="btn btn-primary btn-sm disabled:opacity-40"
                    >
                      {savingName ? '…' : t('profileSave')}
                    </button>
                  </div>
                </form>
              </div>
            </section>

            <section className="settings-card p-4 sm:p-5">
              <SectionHeading
                icon="markets"
                title={t('settingsShortcutsTitle')}
                desc={t('settingsShortcutsDesc')}
              />
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {shortcuts.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    className="group flex items-center gap-2.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-3 py-2.5 text-[12px] font-semibold text-[color:var(--text-secondary)] no-underline transition hover:border-[color:var(--accent)]/35 hover:bg-[color:var(--accent-soft)] hover:text-[color:var(--text-primary)]"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-muted)] transition group-hover:border-[color:var(--accent)]/30 group-hover:text-[color:var(--accent)]">
                      <SettingsIcon name={item.icon} className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 leading-snug">{item.label}</span>
                  </a>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[color:var(--border-subtle)] pt-4">
                {user.isAdmin && (
                  <a href="/admin" className="btn btn-secondary btn-sm no-underline">
                    Admin
                  </a>
                )}
                <a
                  href={`${API_BASE_PATH}/api/account/export`}
                  className="btn btn-secondary btn-sm no-underline"
                >
                  <SettingsIcon name="download" className="h-4 w-4" />
                  {t('exportData')}
                </a>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void signOut()}
                  className="btn btn-ghost btn-sm ml-auto disabled:opacity-50"
                >
                  <SettingsIcon name="logout" className="h-4 w-4" />
                  {t('signOut')}
                </button>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'security' && (
          <div
            key="security"
            role="tabpanel"
            id="settings-panel-security"
            aria-labelledby="settings-tab-security"
            className="settings-panel-enter space-y-3"
          >
            <section className="settings-card overflow-hidden">
              <div className="border-b border-[color:var(--border-subtle)] px-4 py-4 sm:px-5">
                <SectionHeading
                  icon="lock"
                  title={t('securityTitle')}
                  desc={t('securityHint')}
                />
              </div>
              <div className="p-4 sm:p-5">
                <div className="grid gap-2 sm:grid-cols-3">
                  {[
                    t('settingsSecurityFeature1'),
                    t('settingsSecurityFeature2'),
                    t('settingsSecurityFeature3'),
                  ].map((feature) => (
                    <div
                      key={feature}
                      className="flex items-start gap-2 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-3 py-2.5 text-[11.5px] leading-snug text-[color:var(--text-secondary)]"
                    >
                      <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
                        <SettingsIcon name="check" className="h-2.5 w-2.5" />
                      </span>
                      {feature}
                    </div>
                  ))}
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
                        className="field !min-h-[44px] text-[14px]"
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
                        className="field !min-h-[44px] text-[14px]"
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
                        className="field !min-h-[44px] text-[14px]"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 font-medium ${
                          passwordLongEnough
                            ? 'border-[color:var(--positive)]/30 bg-[color:var(--positive)]/10 text-[color:var(--positive)]'
                            : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-muted)]'
                        }`}
                      >
                        <SettingsIcon name="check" className="h-3 w-3" />
                        {t('settingsPasswordLength')}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 font-medium ${
                          passwordsMatch
                            ? 'border-[color:var(--positive)]/30 bg-[color:var(--positive)]/10 text-[color:var(--positive)]'
                            : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] text-[color:var(--text-muted)]'
                        }`}
                      >
                        <SettingsIcon name="check" className="h-3 w-3" />
                        {t('settingsPasswordMatch')}
                      </span>
                    </div>
                    <button
                      type="submit"
                      disabled={passwordBusy}
                      className="btn btn-primary btn-sm disabled:opacity-50"
                    >
                      {passwordBusy ? '…' : t('changePassword')}
                    </button>
                  </div>
                  <p className="text-[11px] text-[color:var(--text-muted)]">
                    {t('settingsPasswordHint')}
                  </p>
                </form>
              </div>
            </section>

            <section className="settings-card p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <SectionHeading
                  icon="shield"
                  title={t('settingsSessionsTitle')}
                  desc={t('sessionsHint')}
                  tone="info"
                />
                <button
                  type="button"
                  disabled={sessionsBusy}
                  onClick={() => void revokeOtherSessions()}
                  className="btn btn-secondary btn-sm shrink-0 disabled:opacity-50"
                >
                  {sessionsBusy ? '…' : t('sessionsRevoke')}
                </button>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'appearance' && (
          <div
            key="appearance"
            role="tabpanel"
            id="settings-panel-appearance"
            aria-labelledby="settings-tab-appearance"
            className="settings-panel-enter space-y-3"
          >
            <section className="settings-card overflow-hidden">
              <div className="border-b border-[color:var(--border-subtle)] px-4 py-4 sm:px-5">
                <SectionHeading
                  icon="sliders"
                  title={t('settingsAppearance')}
                  desc={t('settingsAppearanceDesc')}
                />
              </div>
              <div className="space-y-3 p-4 sm:p-5">
                <div className="panel-inset rounded-2xl p-3.5 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">
                        {t('settingsLanguage')}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                        {t('settingsLanguageDesc')}
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label={t('settingsLanguage')}
                      className="flex items-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-1"
                    >
                      {languages.map((item) => {
                        const active = language === item.code;
                        return (
                          <button
                            key={item.code}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setLanguage(item.code)}
                            className={`rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold transition ${
                              active
                                ? 'bg-[color:var(--text-primary)] text-[color:var(--bg-canvas)] shadow-sm'
                                : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                            }`}
                          >
                            <span className="num font-mono">{item.label}</span>
                            <span className="ml-1.5 hidden sm:inline">{item.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="panel-inset rounded-2xl p-3.5 sm:p-4">
                    <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">
                      {t('settingsTheme')}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                      {t('settingsThemeDesc')}
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {(['dark', 'light'] as const).map((mode) => {
                        const active = theme === mode;
                        const label = mode === 'dark' ? t('themeDark') : t('themeLight');
                        return (
                          <button
                            key={mode}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              if (!active) toggleTheme();
                            }}
                            className={`rounded-xl border p-2 text-left transition ${
                              active
                                ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft)]'
                                : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] hover:border-[color:var(--border-strong)]'
                            }`}
                          >
                            <span
                              aria-hidden
                              className={`block h-12 overflow-hidden rounded-lg border ${
                                mode === 'dark'
                                  ? 'border-white/10 bg-[#070b11]'
                                  : 'border-slate-900/10 bg-[#f4f7fb]'
                              }`}
                            >
                              <span
                                className={`block h-3 w-full ${
                                  mode === 'dark' ? 'bg-[#0c131c]' : 'bg-white'
                                }`}
                              />
                              <span className="flex gap-1 p-1.5">
                                <span
                                  className={`h-5 flex-1 rounded ${
                                    mode === 'dark' ? 'bg-[#111a25]' : 'bg-[#e6edf5]'
                                  }`}
                                />
                                <span
                                  className={`h-5 w-4 rounded ${
                                    mode === 'dark' ? 'bg-[#34d399]' : 'bg-[#059669]'
                                  }`}
                                />
                              </span>
                            </span>
                            <span className="mt-1.5 flex items-center justify-between gap-1 text-[11.5px] font-semibold text-[color:var(--text-primary)]">
                              {label}
                              {active && (
                                <SettingsIcon
                                  name="check"
                                  className="h-3.5 w-3.5 text-[color:var(--accent)]"
                                />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="panel-inset rounded-2xl p-3.5 sm:p-4">
                    <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">
                      {t('walletCurrency')}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                      {t('settingsCurrencyDesc')}
                    </p>
                    <select
                      value={walletCurrency}
                      aria-label={t('walletCurrency')}
                      onChange={(event) => {
                        const code = event.target.value as AnyCurrency;
                        if (!WALLET_CURRENCIES.includes(code)) return;
                        setWalletCurrency(code);
                        setError('');
                        setNotice(t('settingsSaved'));
                      }}
                      className="field num mt-3 !min-h-[44px] font-mono text-[13px] font-semibold"
                    >
                      {WALLET_CURRENCIES.map((code) => (
                        <option key={code} value={code}>
                          {code}
                        </option>
                      ))}
                    </select>
                    <p className="mt-2 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                      {t('walletCurrencyBadge')}
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'demo' && (
          <div
            key="demo"
            role="tabpanel"
            id="settings-panel-demo"
            aria-labelledby="settings-tab-demo"
            className="settings-panel-enter space-y-3"
          >
            <section className="settings-card overflow-hidden">
              <div className="flex flex-wrap items-start justify-between gap-4 px-4 py-4 sm:px-5 sm:py-5">
                <SectionHeading
                  icon="flask"
                  title={t('demoModeTitle')}
                  desc={t('demoModeDesc')}
                  tone="amber"
                  badge={
                    <span
                      className="rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                      style={{
                        background: isDemo
                          ? 'color-mix(in srgb, #f59e0b 16%, transparent)'
                          : 'var(--bg-elevated)',
                        borderColor: isDemo
                          ? 'color-mix(in srgb, #f59e0b 34%, transparent)'
                          : 'var(--border-subtle)',
                        color: isDemo ? '#f59e0b' : 'var(--text-muted)',
                      }}
                    >
                      {isDemo ? t('demoStateOn') : t('demoStateOff')}
                    </span>
                  }
                />
                <button
                  type="button"
                  role="switch"
                  aria-checked={isDemo}
                  aria-label={t('demoModeTitle')}
                  disabled={busy}
                  onClick={() => void savePreferences({ demoMode: !isDemo })}
                  className={`relative h-8 w-14 shrink-0 rounded-full border transition disabled:opacity-50 ${
                    isDemo
                      ? 'border-amber-400/50'
                      : 'border-[color:var(--border-strong)] bg-[color:var(--bg-elevated)]'
                  }`}
                  style={isDemo ? { background: '#f59e0b' } : undefined}
                >
                  <span
                    className={`absolute top-1/2 h-6 w-6 -translate-y-1/2 rounded-full bg-white shadow transition-all ${
                      isDemo ? 'left-[26px]' : 'left-[3px]'
                    }`}
                  />
                </button>
              </div>

              {isDemo && demo ? (
                <div
                  className="mx-4 mb-4 overflow-hidden rounded-2xl border sm:mx-5 sm:mb-5"
                  style={{
                    borderColor: 'color-mix(in srgb, #f59e0b 30%, transparent)',
                    background:
                      'linear-gradient(135deg, color-mix(in srgb, #f59e0b 12%, var(--bg-surface)), var(--bg-surface) 65%)',
                  }}
                >
                  <div className="p-4 sm:p-5">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div>
                        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                          {t('settingsDemoTotal')}
                        </p>
                        <p className="num mt-1 font-mono text-[28px] font-bold leading-none tracking-tight text-[color:var(--text-primary)]">
                          {formatNumber(demoTotal, 0, language)}{' '}
                          <span className="text-[14px] font-semibold text-[color:var(--text-muted)]">
                            Ar
                          </span>
                        </p>
                        {pnlPct !== null && (
                          <p
                            className="num mt-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-bold"
                            style={{
                              color: pnlPct >= 0 ? 'var(--positive)' : 'var(--negative)',
                              background:
                                pnlPct >= 0
                                  ? 'color-mix(in srgb, var(--positive) 12%, transparent)'
                                  : 'color-mix(in srgb, var(--negative) 12%, transparent)',
                            }}
                          >
                            {pnlPct >= 0 ? '+' : ''}
                            {pnlPct.toFixed(2)}%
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
                        <SettingsIcon name="reset" className="h-3.5 w-3.5" />
                        {confirmReset ? t('demoResetConfirm') : t('resetPaper')}
                      </button>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/80 px-3 py-2.5">
                        <p className="text-[9.5px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('demoVirtualBalance')}
                        </p>
                        <p className="num mt-1 font-mono text-[14px] font-bold text-[color:var(--text-primary)]">
                          {formatNumber(demo.balance, 0, language)} Ar
                        </p>
                      </div>
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/80 px-3 py-2.5">
                        <p className="text-[9.5px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('settingsDemoHoldings')}
                        </p>
                        <p className="num mt-1 font-mono text-[14px] font-bold text-[color:var(--text-primary)]">
                          {formatNumber(holdingsValue, 0, language)} Ar
                        </p>
                      </div>
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/80 px-3 py-2.5">
                        <p className="text-[9.5px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('settingsDemoTrades')}
                        </p>
                        <p className="num mt-1 font-mono text-[14px] font-bold text-[color:var(--text-primary)]">
                          {demo.trades.length}
                        </p>
                      </div>
                    </div>
                    <p className="mt-3 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                      {t('settingsDemoResetHint')} {t('paperDemoNote')}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mx-4 mb-4 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-4 py-3 text-[12px] leading-relaxed text-[color:var(--text-secondary)] sm:mx-5 sm:mb-5">
                  {t('realTradingNote')} {t('demoModeDesc')}
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === 'kyc' && (
          <div
            key="kyc"
            role="tabpanel"
            id="settings-panel-kyc"
            aria-labelledby="settings-tab-kyc"
            className="settings-panel-enter space-y-3"
          >
            <section className="settings-card overflow-hidden">
              <div className="border-b border-[color:var(--border-subtle)] px-4 py-4 sm:px-5">
                <SectionHeading
                  icon="id"
                  title={t('kycTitle')}
                  desc={t('kycDesc')}
                  tone={kyc?.status === 'verified' ? 'accent' : 'info'}
                  badge={
                    <span
                      className="rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                      style={{
                        background: kycPalette.bg,
                        borderColor: kycPalette.border,
                        color: kycPalette.color,
                      }}
                    >
                      {kycStatusLabel}
                    </span>
                  }
                />
                <div className="mt-4 grid grid-cols-3 gap-2">
                  {kycSteps.map((step, index) => (
                    <div key={step.label} className="flex items-center gap-2">
                      <span
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[10px] font-bold"
                        style={{
                          background: step.done ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                          borderColor: step.done
                            ? 'color-mix(in srgb, var(--accent) 35%, transparent)'
                            : 'var(--border-subtle)',
                          color: step.done ? 'var(--accent)' : 'var(--text-muted)',
                        }}
                      >
                        {step.done ? <SettingsIcon name="check" className="h-3 w-3" /> : index + 1}
                      </span>
                      <span
                        className={`truncate text-[10.5px] font-semibold ${
                          step.done
                            ? 'text-[color:var(--text-primary)]'
                            : 'text-[color:var(--text-muted)]'
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-4 sm:p-5">
                {kyc?.status === 'rejected' && kyc.reviewerNote && (
                  <p
                    role="alert"
                    className="mb-4 rounded-2xl border px-3.5 py-3 text-[12.5px] leading-relaxed"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
                      background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {kyc.reviewerNote}
                  </p>
                )}
                {kyc && kyc.status !== 'verified' && (
                  <div
                    role="status"
                    className="mb-4 flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-[12.5px] leading-relaxed"
                    style={{
                      borderColor:
                        kyc.status === 'rejected'
                          ? 'color-mix(in srgb, var(--negative) 28%, transparent)'
                          : 'color-mix(in srgb, #f59e0b 30%, transparent)',
                      background:
                        kyc.status === 'rejected'
                          ? 'color-mix(in srgb, var(--negative) 8%, transparent)'
                          : 'color-mix(in srgb, #f59e0b 9%, transparent)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <SettingsIcon
                      name={kyc.status === 'rejected' ? 'warning' : 'id'}
                      className="mt-0.5 h-4 w-4 shrink-0"
                    />
                    <span>
                      <span className="font-semibold">{kycStatusLabel}</span>
                      {' — '}
                      {kyc.status === 'rejected' ? t('kycDesc') : t('kycSent')}
                    </span>
                  </div>
                )}
                {kycNotice && (
                  <div
                    role="status"
                    className="mb-4 flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-[12.5px] leading-relaxed"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--accent) 30%, transparent)',
                      background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <SettingsIcon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--accent)]" />
                    {kycNotice}
                  </div>
                )}

                {kyc?.status === 'verified' ? (
                  <div className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-4">
                    <div className="flex items-center gap-2 text-[12px] font-semibold text-[color:var(--positive)]">
                      <SettingsIcon name="shield" className="h-4 w-4" />
                      {t('kycStatusVerified')}
                    </div>
                    <div className="mt-3 grid gap-2.5 text-[12px] sm:grid-cols-2">
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3 py-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('kycLegalName')}
                        </p>
                        <p className="mt-1 font-semibold text-[color:var(--text-primary)]">
                          {kyc.legalName}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3 py-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('kycDob')}
                        </p>
                        <p className="num mt-1 font-mono font-semibold text-[color:var(--text-primary)]">
                          {kyc.birthDate}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3 py-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('kycNationality')}
                        </p>
                        <p className="mt-1 font-semibold text-[color:var(--text-primary)]">
                          {kyc.nationality}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3 py-2.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                          {t('kycDocType')}
                        </p>
                        <p className="num mt-1 font-mono font-semibold text-[color:var(--text-primary)]">
                          ••••{kyc.documentLast4}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={submitKyc} className="space-y-4">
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
                          className="field !min-h-[44px] text-[14px]"
                        />
                      </label>
                      <label className="block">
                        <span className="field-label">{t('kycDob')}</span>
                        <input
                          required
                          type="date"
                          value={kycForm.birthDate}
                          onChange={(e) => setKycForm((f) => ({ ...f, birthDate: e.target.value }))}
                          className="field !min-h-[44px] text-[14px]"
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
                          className="field !min-h-[44px] text-[14px]"
                        />
                      </label>
                      <label className="block">
                        <span className="field-label">{t('kycDocType')}</span>
                        <select
                          value={kycForm.documentType}
                          onChange={(e) => setKycForm((f) => ({ ...f, documentType: e.target.value }))}
                          className="field !min-h-[44px] text-[14px]"
                        >
                          <option value="national_id">{t('kycDocNationalId')}</option>
                          <option value="passport">{t('kycDocPassport')}</option>
                          <option value="driving_license">{t('kycDocLicense')}</option>
                        </select>
                      </label>
                    </div>

                    <div className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3.5">
                      <p className="field-label !mb-0.5">{t('kycPhotosTitle')}</p>
                      <p className="text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                        {t('kycPhotosHint')}
                      </p>
                      <div className="mt-3 grid gap-3 sm:grid-cols-3">
                        {KYC_SIDES.map((slot) => {
                          const optional =
                            slot.id === 'back' && kycForm.documentType === 'passport';
                          const doc = kycDocs[slot.id];
                          const uploading = kycUploading === slot.id;
                          return (
                            <div
                              key={slot.id}
                              className={`overflow-hidden rounded-xl border bg-[color:var(--bg-surface)] transition ${
                                doc
                                  ? 'border-[color:var(--positive)]/35'
                                  : 'border-dashed border-[color:var(--border-strong)]'
                              }`}
                            >
                              <div className="flex aspect-[4/3] items-center justify-center bg-[color:var(--bg-canvas)]">
                                {doc ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={doc.url}
                                    alt={t(slot.labelKey)}
                                    className="h-full w-full object-cover"
                                  />
                                ) : (
                                  <div className="flex flex-col items-center gap-1 px-2 text-center text-[11px] text-[color:var(--text-muted)]">
                                    <SettingsIcon name="id" className="h-5 w-5 opacity-60" />
                                    {uploading ? t('kycPhotoUploading') : t('kycPhotoEmpty')}
                                  </div>
                                )}
                              </div>
                              <div className="space-y-1.5 p-2.5">
                                <p className="flex items-center gap-1 text-[11px] font-semibold text-[color:var(--text-primary)]">
                                  <span className="truncate">{t(slot.labelKey)}</span>
                                  {optional && (
                                    <span className="shrink-0 font-normal text-[color:var(--text-muted)]">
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
                      <p className="mt-2.5 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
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
                        onChange={(e) =>
                          setKycForm((f) => ({ ...f, documentNumber: e.target.value }))
                        }
                        className="field num !min-h-[44px] font-mono text-[14px]"
                      />
                      <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                        {t('kycDocHint')}
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3 text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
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
                        className="rounded-2xl border px-3.5 py-3 text-[12.5px]"
                        style={{
                          borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
                          background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {kycError}
                      </p>
                    )}
                    <div className="flex items-center justify-end">
                      <button
                        type="submit"
                        disabled={kycBusy}
                        className="btn btn-primary btn-sm disabled:opacity-50"
                      >
                        {kycBusy ? '…' : t('kycSubmit')}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'danger' && (
          <div
            key="danger"
            role="tabpanel"
            id="settings-panel-danger"
            aria-labelledby="settings-tab-danger"
            className="settings-panel-enter space-y-3"
          >
            <section className="settings-card p-4 sm:p-5">
              <SectionHeading
                icon="download"
                title={t('settingsExportTitle')}
                desc={t('settingsExportDesc')}
                tone="info"
              />
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3.5">
                <p className="max-w-md text-[11.5px] leading-relaxed text-[color:var(--text-muted)]">
                  {t('exportDataHint')}
                </p>
                <a
                  href={`${API_BASE_PATH}/api/account/export`}
                  className="btn btn-secondary btn-sm no-underline"
                >
                  <SettingsIcon name="download" className="h-4 w-4" />
                  {t('exportData')}
                </a>
              </div>
            </section>

            <section
              className="settings-card overflow-hidden"
              aria-label={t('dangerZone')}
              style={{
                borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
              }}
            >
              <div
                className="border-b px-4 py-4 sm:px-5"
                style={{
                  borderColor: 'color-mix(in srgb, var(--negative) 18%, transparent)',
                  background: 'color-mix(in srgb, var(--negative) 5%, transparent)',
                }}
              >
                <SectionHeading
                  icon="warning"
                  title={t('dangerZone')}
                  desc={t('deleteAccountDesc')}
                  tone="danger"
                />
              </div>
              <div className="p-4 sm:p-5">
                {!deleteOpen ? (
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteOpen(true);
                      setDeleteError('');
                    }}
                    className="btn btn-sm border"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--negative) 45%, transparent)',
                      background: 'color-mix(in srgb, var(--negative) 10%, transparent)',
                      color: 'var(--negative)',
                    }}
                  >
                    <SettingsIcon name="warning" className="h-4 w-4" />
                    {t('deleteAccountButton')}
                  </button>
                ) : (
                  <form onSubmit={deleteAccount} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="field-label">{t('deleteAccountPassword')}</span>
                        <input
                          required
                          type="password"
                          autoComplete="current-password"
                          value={deletePassword}
                          onChange={(event) => setDeletePassword(event.target.value)}
                          className="field !min-h-[44px] text-[14px]"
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
                          className="field num !min-h-[44px] font-mono text-[14px] uppercase"
                        />
                      </label>
                    </div>
                    {deleteError && (
                      <p
                        role="alert"
                        className="rounded-xl border px-3 py-2.5 text-[12px]"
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
                        disabled={
                          deleteBusy ||
                          !deletePassword ||
                          deleteConfirm.trim().toUpperCase() !== 'SUPPRIMER'
                        }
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
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
