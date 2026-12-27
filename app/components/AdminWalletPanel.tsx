'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE_PATH, formatMga } from '../lib/fx';
import {
  ALL_CATALOG_PAIRS,
  assetCategoryKey,
  currencyCodes,
  currencyMeta,
  type AnyCurrency,
} from '../lib/pairs';
import {
  CRYPTO_CODES,
  cryptoNetworksFor,
  explorerTxUrl,
  OPERATOR_LABELS,
  type CryptoWalletCode,
  type MobileMoneyOperator,
  type WalletSettings,
} from '../lib/wallet-shared';
import {
  DEFAULT_MAX_LEVERAGE,
  MAX_LEVERAGE_CEILING,
  MIN_BASE_MICRO_CEILING,
  MIN_BASE_MICRO_FLOOR,
  MIN_LEVERAGE,
  MIN_TRADE_MGA_CEILING,
  MIN_TRADE_MGA_FLOOR,
  durationShortLabel,
  marginLeverageOptions,
  pairKey,
  validateMaxLeverage,
  validatePositionDurations,
  type AnnouncementLevel,
  type CompetitionStatus,
  type SiteSettings,
} from '../lib/site-shared';
import { avatarUrlFor } from '../lib/profile-shared';

type AdminRequest = {
  id: string;
  user_id: string;
  name: string;
  email: string;
  kind: 'deposit' | 'withdrawal';
  amount: number;
  amount_micro?: number | null;
  fee_micro?: number | null;
  net_micro?: number | null;
  currency?: string;
  fee: number;
  net_amount: number;
  operator: string;
  reference: string | null;
  phone: string | null;
  account_name: string | null;
  address?: string | null;
  network?: string | null;
  network_id?: string | null;
  memo?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  rejection_reason: string | null;
  created_at: number;
};

type KycSubmission = {
  user_id: string;
  name: string;
  email: string;
  legal_name: string;
  birth_date: string;
  nationality: string;
  document_type: string;
  document_last4: string;
  status: 'pending' | 'verified' | 'rejected';
  reviewer_note: string | null;
  submitted_at: number;
  updated_at: number;
  reviewed_at: number | null;
  reviewed_by: string | null;
  has_front: number;
  has_back: number;
  has_selfie: number;
};

type AdminUser = {
  id: string;
  email: string;
  name: string;
  username: string | null;
  avatar_updated_at: number | null;
  is_admin: number;
  demo_mode: number;
  created_at: number;
  balance: number;
  holdings_count: number;
  trades_count: number;
  pending_requests: number;
  kyc_status: string | null;
};

type AdminAdjustment = {
  id: string;
  user_id: string;
  email: string;
  amount: number;
  reason: string;
  admin: string;
  created_at: number;
};

type AdminTrade = {
  id: string;
  userId: string;
  name: string;
  email: string;
  mode: 'real' | 'demo';
  base: string;
  quote: string;
  side: 'buy' | 'sell';
  amount: number;
  quoteAmount: number;
  rate: number;
  totalMga: number;
  createdAt: number;
  expiresAt: number | null;
  expiryStatus: 'open' | 'closed' | 'cancelled' | null;
  closedAt: number | null;
  closeRate: number | null;
};

type AdminTab = 'requests' | 'kyc' | 'users' | 'trades' | 'crypto' | 'pairs' | 'site' | 'wallet';

type CryptoAssetSummary = {
  currency: string;
  depositsApprovedMicro: number;
  depositsApprovedCount: number;
  depositsPendingMicro: number;
  depositsPendingCount: number;
  depositsRejectedCount: number;
  withdrawalsPaidNetMicro: number;
  withdrawalsPaidCount: number;
  withdrawalsPendingMicro: number;
  withdrawalsPendingCount: number;
  withdrawalsRejectedCount: number;
  netMicro: number;
};

type CryptoRecentMovement = {
  id: string;
  name: string;
  email: string;
  kind: 'deposit' | 'withdrawal';
  amount_micro: number | null;
  fee_micro: number | null;
  net_micro: number | null;
  currency: string;
  network: string | null;
  network_id: string | null;
  address: string | null;
  memo: string | null;
  reference: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  created_at: number;
};

type CryptoSummary = {
  assets: CryptoAssetSummary[];
  recent: CryptoRecentMovement[];
  cryptoDeposits: WalletSettings['cryptoDeposits'];
};

function fmtMicro(valueMicro: number): string {
  return (valueMicro / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 6 });
}

const kycStatusLabels: Record<KycSubmission['status'], string> = {
  pending: 'En attente',
  verified: 'Vérifiée',
  rejected: 'Refusée',
};

const kycStatusClass: Record<KycSubmission['status'], string> = {
  pending: 'bg-amber-500/15 text-amber-200',
  verified: 'bg-emerald-500/15 text-emerald-200',
  rejected: 'bg-rose-500/15 text-rose-200',
};

const OPERATORS = Object.keys(OPERATOR_LABELS) as MobileMoneyOperator[];
const statusLabels: Record<AdminRequest['status'], string> = {
  pending: 'En attente',
  approved: 'Validée',
  rejected: 'Refusée',
  paid: 'Payée',
};

async function readJson<T>(response: Response): Promise<T> {
  const raw = await response.text();
  let data: (T & { error?: string }) | null = null;
  try { data = JSON.parse(raw) as T & { error?: string }; } catch { /* Fall through to a readable error. */ }
  if (!data) {
    const message = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    throw new Error(message || `Réponse serveur invalide (${response.status}).`);
  }
  if (!response.ok) throw new Error(data.error ?? `Erreur HTTP ${response.status}`);
  return data;
}

export default function AdminWalletPanel() {
  const [authenticated, setAuthenticated] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [token, setToken] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [tab, setTab] = useState<AdminTab>('requests');
  const [requests, setRequests] = useState<AdminRequest[]>([]);
  const [cryptoSummary, setCryptoSummary] = useState<CryptoSummary | null>(null);
  const [settings, setSettings] = useState<WalletSettings | null>(null);
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [savedSite, setSavedSite] = useState<SiteSettings | null>(null);
  const [durationsInput, setDurationsInput] = useState('');
  const [marginDurationsInput, setMarginDurationsInput] = useState('');
  const [minTradeInput, setMinTradeInput] = useState('');
  const [minBaseInput, setMinBaseInput] = useState('');
  const [pairMinInputs, setPairMinInputs] = useState<Record<string, string>>({});
  const [pairSearch, setPairSearch] = useState('');
  const [pairFilter, setPairFilter] = useState<'all' | 'active' | 'custom' | 'disabled'>('all');
  const [customPairs, setCustomPairs] = useState<string[]>([]);
  const [maxLeverageInput, setMaxLeverageInput] = useState(String(DEFAULT_MAX_LEVERAGE));
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [adjustments, setAdjustments] = useState<AdminAdjustment[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [adjustingUserId, setAdjustingUserId] = useState<string | null>(null);
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rejection, setRejection] = useState<{ id: string; action: 'reject_deposit' | 'reject_withdrawal' } | null>(null);
  const [payout, setPayout] = useState<{
    id: string;
    txHash: string;
    currency?: string;
    address?: string;
    network?: string;
    memo?: string | null;
    netMicro?: number | null;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState('');
  const [kycSubmissions, setKycSubmissions] = useState<KycSubmission[]>([]);
  const [kycRejectUser, setKycRejectUser] = useState<string | null>(null);
  const [kycRejectNote, setKycRejectNote] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [resetLink, setResetLink] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [trades, setTrades] = useState<AdminTrade[]>([]);
  const [tradesLoading, setTradesLoading] = useState(false);
  const [tradeQuery, setTradeQuery] = useState('');
  const [tradeMode, setTradeMode] = useState<'all' | 'real' | 'demo'>('all');
  const [confirmDeleteTrade, setConfirmDeleteTrade] = useState<AdminTrade | null>(null);
  const [customBase, setCustomBase] = useState<AnyCurrency>('BTC');
  const [customQuote, setCustomQuote] = useState<AnyCurrency>('MGA');
  const [customMin, setCustomMin] = useState('');

  const loadKyc = useCallback(async () => {
    const response = await fetch(`${API_BASE_PATH}/api/admin/kyc`, { cache: 'no-store' });
    const data = await readJson<{ submissions: KycSubmission[] }>(response);
    setKycSubmissions(data.submissions);
  }, []);

  const loadUsers = useCallback(async () => {
    const response = await fetch(`${API_BASE_PATH}/api/admin/users`, { cache: 'no-store' });
    const data = await readJson<{ users: AdminUser[]; adjustments: AdminAdjustment[] }>(response);
    setUsers(data.users);
    setAdjustments(data.adjustments);
  }, []);

  const loadSite = useCallback(async () => {
    const response = await fetch(`${API_BASE_PATH}/api/admin/site`, { cache: 'no-store' });
    const data = await readJson<{ site: SiteSettings }>(response);
    setSite(data.site);
    setSavedSite(data.site);
    setDurationsInput(data.site.positionDurations.join(', '));
    setMarginDurationsInput((data.site.marginDurations ?? []).join(', '));
    setMinTradeInput(String(data.site.minTradeMga));
    setMinBaseInput(formatBaseUnits(data.site.minBaseMicro));
    setPairMinInputs(pairMinMapToInputs(data.site.pairMinMga));
    setMaxLeverageInput(String(data.site.maxLeverage ?? DEFAULT_MAX_LEVERAGE));
  }, []);

  const loadTrades = useCallback(async () => {
    setTradesLoading(true);
    try {
      const response = await fetch(`${API_BASE_PATH}/api/admin/trades?limit=200`, { cache: 'no-store' });
      const data = await readJson<{ trades: AdminTrade[] }>(response);
      setTrades(data.trades);
    } finally {
      setTradesLoading(false);
    }
  }, []);

  const loadCryptoSummary = useCallback(async () => {
    const response = await fetch(`${API_BASE_PATH}/api/admin/wallet/crypto-summary`, { cache: 'no-store' });
    const data = await readJson<CryptoSummary>(response);
    setCryptoSummary(data);
  }, []);

  const loadAdminData = useCallback(async () => {
    const response = await fetch(`${API_BASE_PATH}/api/admin/wallet`, { cache: 'no-store' });
    const data = await readJson<{ requests: AdminRequest[]; settings: WalletSettings }>(response);
    setRequests(data.requests);
    setSettings(data.settings);
    setAuthenticated(true);
    await Promise.all([
      loadKyc().catch(() => setKycSubmissions([])),
      loadUsers().catch(() => setUsers([])),
      loadSite().catch(() => setSite(null)),
      loadTrades().catch(() => setTrades([])),
      loadCryptoSummary().catch(() => setCryptoSummary(null)),
    ]);
  }, [loadKyc, loadUsers, loadSite, loadTrades, loadCryptoSummary]);

  async function reviewKyc(userId: string, action: 'verify' | 'reject', note?: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/admin/kyc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, action, note }),
      });
      await readJson(response);
      await loadKyc();
      setKycRejectUser(null);
      setKycRejectNote('');
      setNotice(action === 'verify' ? 'Identité vérifiée.' : 'Demande KYC refusée.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action KYC impossible.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetch(`${API_BASE_PATH}/api/auth/admin/me`, { cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 401) return;
        await readJson(response);
        if (active) await loadAdminData();
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Impossible de charger l’administration.');
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => { active = false; };
  }, [loadAdminData]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const useAccount = adminEmail.trim().length > 0;
      const response = await fetch(`${API_BASE_PATH}/api/auth/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(useAccount ? { email: adminEmail.trim(), password: adminPassword } : { token }),
      });
      await readJson(response);
      setToken('');
      setAdminPassword('');
      await loadAdminData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Connexion administrateur impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function requestResetLink(email: string) {
    setResetBusy(true);
    setError('');
    setNotice('');
    setResetLink('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/admin/reset-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await readJson<{ link: string; expiresInMinutes: number }>(response);
      const absolute = `${window.location.origin}${data.link}`;
      setResetLink(absolute);
      setNotice(`Lien valable ${data.expiresInMinutes} minutes — copiez-le et envoyez-le à l'utilisateur.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Génération impossible.');
    } finally {
      setResetBusy(false);
    }
  }

  async function generateResetLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await requestResetLink(resetEmail);
  }

  async function copyText(key: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? '' : current)), 1800);
    } catch {
      // Clipboard can be blocked; the value stays visible to copy manually.
    }
  }

  async function review(id: string, action: string, reviewReason?: string, txHash?: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/admin/wallet/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, reason: reviewReason, txHash }),
      });
      await readJson(response);
      setRejection(null);
      setPayout(null);
      setReason('');
      setNotice('La demande a été mise à jour.');
      await loadAdminData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La demande n’a pas pu être traitée.');
    } finally {
      setBusy(false);
    }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/admin/wallet/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const data = await readJson<{ settings: WalletSettings }>(response);
      setSettings(data.settings);
      setNotice('Configuration enregistrée.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La configuration n’a pas pu être enregistrée.');
    } finally {
      setBusy(false);
    }
  }

  async function saveSiteFields(partial: Partial<SiteSettings>, message = 'Réglages du site enregistrés.') {
    if (!site) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/admin/site`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(partial),
      });
      const data = await readJson<{ site: SiteSettings }>(response);
      setSavedSite(data.site);
      setSite((prev) => (prev ? { ...prev, ...partial } : data.site));
      if (partial.positionDurations !== undefined) {
        setDurationsInput(data.site.positionDurations.join(', '));
      }
      if (partial.marginDurations !== undefined) {
        setMarginDurationsInput(data.site.marginDurations.join(', '));
      }
      if (partial.minTradeMga !== undefined) {
        setMinTradeInput(String(data.site.minTradeMga));
      }
      if (partial.minBaseMicro !== undefined) {
        setMinBaseInput(formatBaseUnits(data.site.minBaseMicro));
      }
      if (partial.pairMinMga !== undefined) {
        setPairMinInputs(pairMinMapToInputs(data.site.pairMinMga));
      }
      if (partial.maxLeverage !== undefined) {
        setMaxLeverageInput(String(data.site.maxLeverage ?? DEFAULT_MAX_LEVERAGE));
      }
      window.dispatchEvent(new CustomEvent('arx-site-changed'));
      setNotice(message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Les réglages du site n’ont pas pu être enregistrés.');
    } finally {
      setBusy(false);
    }
  }

  async function saveSite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!site) return;
    const parsedDurations = durationsInput
      .split(/[,\s]+/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .map((part) => Number(part));
    const durationError = validatePositionDurations(parsedDurations);
    if (durationError) {
      setError(durationError);
      return;
    }
    const parsedMarginDurations = marginDurationsInput
      .split(/[,\s]+/)
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .map((part) => Number(part));
    const marginDurationError = validatePositionDurations(parsedMarginDurations);
    if (marginDurationError) {
      setError(marginDurationError.replace('durée', 'durée Margin'));
      return;
    }
    const parsedLeverage = Number(maxLeverageInput);
    const leverageError = validateMaxLeverage(parsedLeverage);
    if (leverageError) {
      setError(leverageError);
      return;
    }
    const parsedAiPrice = Number(site.aiPriceMga);
    if (!Number.isSafeInteger(parsedAiPrice) || parsedAiPrice < 0 || parsedAiPrice > 10_000_000) {
      setError('Prix IA invalide (0 à 10 000 000 Ar).');
      return;
    }
    const parsedAiDays = Number(site.aiDurationDays);
    if (!Number.isSafeInteger(parsedAiDays) || parsedAiDays < 1 || parsedAiDays > 365) {
      setError('Durée IA invalide (1 à 365 jours).');
      return;
    }
    await saveSiteFields({
      announcementActive: site.announcementActive,
      announcementText: site.announcementText,
      announcementLevel: site.announcementLevel,
      tradingEnabled: site.tradingEnabled,
      depositsEnabled: site.depositsEnabled,
      withdrawalsEnabled: site.withdrawalsEnabled,
      positionDurations: parsedDurations,
      marginDurations: parsedMarginDurations,
      maxLeverage: parsedLeverage,
      aiEnabled: site.aiEnabled,
      aiPriceMga: parsedAiPrice,
      aiDurationDays: parsedAiDays,
      aiProvider: site.aiProvider,
      competitionEnabled: site.competitionEnabled,
      competitionStatus: site.competitionStatus,
      competitionTitle: site.competitionTitle,
      competitionDescription: site.competitionDescription,
      competitionPrize: site.competitionPrize,
      competitionStartDate: site.competitionStartDate,
      competitionEndDate: site.competitionEndDate,
    });
  }

  function togglePairDisabled(base: string, quote: string) {
    if (!site) return;
    const key = pairKey(base, quote);
    const exists = site.disabledPairs.includes(key);
    setSite({
      ...site,
      disabledPairs: exists
        ? site.disabledPairs.filter((item) => item !== key)
        : [...site.disabledPairs, key].sort(),
    });
    setNotice('');
  }

  function setPairMinDraft(key: string, raw: string) {
    setPairMinInputs((prev) => ({ ...prev, [key]: raw }));
    setError('');
    setNotice('');
  }

  function clearPairMinDraft(key: string) {
    setPairMinInputs((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setError('');
    setNotice('');
  }

  function saveGlobalMinimums(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (!site) return;
    const minMga = parseWholeMgaInput(minTradeInput);
    if (minMga === null) {
      setError(
        `Minimum global invalide (entier entre ${MIN_TRADE_MGA_FLOOR.toLocaleString('fr-FR')} et ${MIN_TRADE_MGA_CEILING.toLocaleString('fr-FR')} Ar).`,
      );
      return;
    }
    const minBaseMicro = parseBaseUnitsToMicro(minBaseInput);
    if (minBaseMicro === null) {
      setError('Quantité minimale de base invalide (entre 0,000001 et 1 000 000 unités).');
      return;
    }
    setSite({ ...site, minTradeMga: minMga, minBaseMicro });
    void saveSiteFields(
      { minTradeMga: minMga, minBaseMicro },
      `Minimums enregistrés : ${minMga.toLocaleString('fr-FR')} Ar.`,
    );
  }

  function buildPairMinPayload(): { ok: true; data: Record<string, number> } | { ok: false; error: string } {
    const out: Record<string, number> = {};
    for (const [key, raw] of Object.entries(pairMinInputs)) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const value = parseWholeMgaInput(trimmed);
      if (value === null) {
        return {
          ok: false,
          error: `Minimum invalide pour ${key} (entier entre ${MIN_TRADE_MGA_FLOOR.toLocaleString('fr-FR')} et ${MIN_TRADE_MGA_CEILING.toLocaleString('fr-FR')} Ar).`,
        };
      }
      out[key] = value;
    }
    return { ok: true, data: out };
  }

  function savePairsAndMinimums() {
    if (!site) return;
    const built = buildPairMinPayload();
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setSite({ ...site, pairMinMga: built.data });
    void saveSiteFields(
      { disabledPairs: site.disabledPairs, pairMinMga: built.data },
      'Paires et minimums par paire enregistrés.',
    );
  }

  function addCustomPair(disableImmediately = false) {
    if (!site || customBase === customQuote) return;
    const key = pairKey(customBase, customQuote);
    if (customMin.trim()) {
      const parsed = parseWholeMgaInput(customMin);
      if (parsed === null) {
        setError(
          `Minimum invalide pour ${key} (entier entre ${MIN_TRADE_MGA_FLOOR.toLocaleString('fr-FR')} et ${MIN_TRADE_MGA_CEILING.toLocaleString('fr-FR')} Ar).`,
        );
        return;
      }
      setPairMinInputs((prev) => ({ ...prev, [key]: String(parsed) }));
    }
    setCustomPairs((prev) => (prev.includes(key) ? prev : [...prev, key]));
    if (disableImmediately && !site.disabledPairs.includes(key)) {
      setSite({ ...site, disabledPairs: [...site.disabledPairs, key].sort() });
    }
    setCustomMin('');
    setPairSearch('');
    setPairFilter('all');
    setError('');
    setNotice(
      disableImmediately
        ? `Paire ${key} ajoutée (désactivée). Pensez à enregistrer.`
        : `Paire ${key} ajoutée. Pensez à cliquer sur « Enregistrer les paires ».`,
    );
  }

  async function deleteTrade(trade: AdminTrade) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/admin/trades`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_trade', id: trade.id, mode: trade.mode }),
      });
      await readJson(response);
      setConfirmDeleteTrade(null);
      setNotice(`Trade ${trade.base}/${trade.quote} supprimé (${trade.mode === 'demo' ? 'démo' : 'réel'}).`);
      await Promise.all([loadTrades(), loadUsers().catch(() => undefined)]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Suppression impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function closeTradeNow(trade: AdminTrade) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/admin/trades`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close_position', id: trade.id, mode: trade.mode }),
      });
      const data = await readJson<{ expiryStatus: string | null; closed: number; pending: number }>(response);
      setNotice(
        data.expiryStatus === 'closed'
          ? `Position ${trade.base}/${trade.quote} clôturée au prix du marché.`
          : data.pending > 0
            ? 'Cours momentanément indisponible, réessayez dans un instant.'
            : `Position mise à jour (${data.expiryStatus ?? 'statut inconnu'}).`,
      );
      await Promise.all([loadTrades(), loadUsers().catch(() => undefined)]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Clôture impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function adjustBalance(event: FormEvent<HTMLFormElement>, userId: string) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const amount = Number(adjustAmount);
      const response = await fetch(`${API_BASE_PATH}/api/admin/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'adjust_balance',
          userId,
          amount,
          reason: adjustReason.trim(),
        }),
      });
      const data = await readJson<{ balance: number }>(response);
      setNotice(
        `Solde mis à jour : ${formatMga(data.balance, 0)} Ar (${amount > 0 ? '+' : ''}${formatMga(amount, 0)} Ar).`,
      );
      setAdjustingUserId(null);
      setAdjustAmount('');
      setAdjustReason('');
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Ajustement impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function setUserFlag(userId: string, action: 'set_admin' | 'set_demo', value: boolean) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/admin/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'set_admin'
            ? { action, userId, isAdmin: value }
            : { action, userId, demoMode: value },
        ),
      });
      await readJson(response);
      setNotice('Utilisateur mis à jour.');
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/admin/logout`, { method: 'POST' });
      await readJson(response);
      setAuthenticated(false);
      setRequests([]);
      setKycSubmissions([]);
      setSettings(null);
      setSite(null);
      setUsers([]);
      setAdjustments([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Déconnexion impossible.');
    } finally {
      setBusy(false);
    }
  }

  const filteredUsers = useMemo(() => {
    const query = userSearch.trim().toLowerCase();
    if (!query) return users;
    return users.filter(
      (user) =>
        user.email.toLowerCase().includes(query) ||
        user.name.toLowerCase().includes(query) ||
        (user.username ?? '').toLowerCase().includes(query),
    );
  }, [users, userSearch]);

  const parsedDurationsPreview = useMemo(
    () =>
      durationsInput
        .split(/[,\s]+/)
        .map((part) => Number(part.trim()))
        .filter((n) => Number.isSafeInteger(n) && n > 0),
    [durationsInput],
  );

  const parsedMarginDurationsPreview = useMemo(
    () =>
      marginDurationsInput
        .split(/[,\s]+/)
        .map((part) => Number(part.trim()))
        .filter((n) => Number.isSafeInteger(n) && n > 0),
    [marginDurationsInput],
  );

  const pairRows = useMemo(() => {
    const map = new Map<string, { base: AnyCurrency; quote: AnyCurrency; key: string }>();
    for (const pair of ALL_CATALOG_PAIRS) {
      const key = pairKey(pair.base, pair.quote);
      map.set(key, { base: pair.base, quote: pair.quote, key });
    }
    const extraKeys = [
      ...(site?.disabledPairs ?? []),
      ...Object.keys(site?.pairMinMga ?? {}),
      ...Object.keys(pairMinInputs),
      ...customPairs,
    ];
    for (const key of extraKeys) {
      if (map.has(key)) continue;
      const [base, quote] = key.split('/');
      if (base && quote) map.set(key, { base: base as AnyCurrency, quote: quote as AnyCurrency, key });
    }
    return Array.from(map.values());
  }, [site, pairMinInputs, customPairs]);

  const parsedMinTradePreview = parseWholeMgaInput(minTradeInput);
  const parsedMinBasePreview = parseBaseUnitsToMicro(minBaseInput);
  const globalMinDirty = Boolean(
    savedSite &&
      (parsedMinTradePreview !== savedSite.minTradeMga ||
        parsedMinBasePreview !== savedSite.minBaseMicro),
  );
  const globalMinValid = parsedMinTradePreview !== null && parsedMinBasePreview !== null;

  const pairDraftStatus = useMemo(() => {
    let invalidCount = 0;
    let dirtyOverrideCount = 0;
    const savedOverrides = savedSite?.pairMinMga ?? {};
    const keys = new Set([...Object.keys(savedOverrides), ...Object.keys(pairMinInputs)]);
    for (const key of keys) {
      const raw = (pairMinInputs[key] ?? '').trim();
      const savedVal = savedOverrides[key];
      if (!raw) {
        if (savedVal !== undefined) dirtyOverrideCount += 1;
        continue;
      }
      const parsed = parseWholeMgaInput(raw);
      if (parsed === null) {
        invalidCount += 1;
      } else if (parsed !== savedVal) {
        dirtyOverrideCount += 1;
      }
    }
    const disabledChanged = Boolean(
      savedSite &&
        site &&
        [...site.disabledPairs].sort().join(',') !== [...savedSite.disabledPairs].sort().join(','),
    );
    return {
      invalidCount,
      dirtyOverrideCount,
      disabledChanged,
      dirtyCount: dirtyOverrideCount + (disabledChanged ? 1 : 0),
    };
  }, [pairMinInputs, savedSite, site]);

  const filteredPairRows = useMemo(() => {
    const query = pairSearch.trim().toUpperCase().replace(/\s+/g, '');
    return pairRows.filter((row) => {
      const disabled = site?.disabledPairs.includes(row.key) ?? false;
      const hasCustom = (pairMinInputs[row.key] ?? '').trim().length > 0;
      if (pairFilter === 'disabled' && !disabled) return false;
      if (pairFilter === 'active' && disabled) return false;
      if (pairFilter === 'custom' && !hasCustom) return false;
      if (!query) return true;
      const normalized = row.key.replace('/', '');
      const baseName = (currencyMeta(row.base)?.name ?? '').toUpperCase();
      const quoteName = (currencyMeta(row.quote)?.name ?? '').toUpperCase();
      return (
        row.key.includes(query) ||
        normalized.includes(query) ||
        baseName.includes(query) ||
        quoteName.includes(query)
      );
    });
  }, [pairRows, pairSearch, pairFilter, site, pairMinInputs]);

  const filteredTrades = useMemo(() => {
    const query = tradeQuery.trim().toLowerCase();
    return trades.filter((trade) => {
      if (tradeMode !== 'all' && trade.mode !== tradeMode) return false;
      if (!query) return true;
      return (
        trade.email.toLowerCase().includes(query) ||
        trade.name.toLowerCase().includes(query) ||
        `${trade.base}/${trade.quote}`.toLowerCase().includes(query) ||
        trade.id.toLowerCase().includes(query)
      );
    });
  }, [trades, tradeQuery, tradeMode]);

  if (!loaded) return <p className="text-sm text-zinc-400">Vérification de la session administrateur…</p>;

  if (!authenticated) {
    return (
      <section className="mx-auto max-w-md rounded-2xl border border-white/10 bg-[#111317] p-5 sm:p-7">
        <h2 className="text-xl font-semibold text-white">Accès sécurisé</h2>
        <p className="mt-1 text-sm text-zinc-400">Connectez-vous avec le compte administrateur (e-mail + mot de passe), ou avec le secret configuré dans Cloudflare.</p>
        <form onSubmit={login} className="mt-5 space-y-4">
          <label className="block text-sm text-zinc-300">E-mail administrateur
            <input type="email" autoComplete="username" value={adminEmail} onChange={(event) => setAdminEmail(event.target.value)} className={inputClass} placeholder="tojolinos@gmail.com" />
          </label>
          <label className="block text-sm text-zinc-300">Mot de passe du compte
            <input type="password" autoComplete="current-password" value={adminPassword} onChange={(event) => setAdminPassword(event.target.value)} className={inputClass} />
          </label>
          <p className="text-xs text-zinc-500">— ou, en secours, le secret administrateur :</p>
          <label className="block text-sm text-zinc-300">Secret administrateur
            <input type="password" autoComplete="current-password" value={token} onChange={(event) => setToken(event.target.value)} className={inputClass} />
          </label>
          <Feedback error={error} notice={notice} />
          <button disabled={busy} className={buttonClass}>{busy ? 'Vérification…' : 'Se connecter'}</button>
        </form>
      </section>
    );
  }

  const pendingRequestsCount = requests.filter((request) => request.status === 'pending').length;
  const pendingCryptoCount =
    cryptoSummary?.assets.reduce(
      (sum, asset) => sum + asset.depositsPendingCount + asset.withdrawalsPendingCount,
      0,
    ) ?? 0;
  const pendingKycCount = kycSubmissions.filter((item) => item.status === 'pending').length;
  const totalRealBalance = users.reduce((sum, user) => sum + Number(user.balance ?? 0), 0);
  const tabs: { id: AdminTab; label: string; badge?: number }[] = [
    { id: 'requests', label: 'Demandes', badge: pendingRequestsCount },
    { id: 'kyc', label: 'KYC', badge: pendingKycCount },
    { id: 'users', label: 'Utilisateurs', badge: users.length },
    { id: 'trades', label: 'Trades', badge: trades.length },
    { id: 'crypto', label: 'Portefeuille crypto', badge: pendingCryptoCount },
    { id: 'pairs', label: 'Paires & minimums', badge: site?.disabledPairs.length },
    { id: 'site', label: 'Site & annonce' },
    { id: 'wallet', label: 'Portefeuille' },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-semibold text-white">Administration</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Contrôle complet : utilisateurs, trades, paires, minimums, annonces et portefeuille.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void loadAdminData()} className={secondaryButtonClass}>
            Actualiser
          </button>
          <button type="button" disabled={busy} onClick={logout} className={secondaryButtonClass}>
            Fermer la session admin
          </button>
        </div>
      </div>
      <Feedback error={error} notice={notice} />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'Utilisateurs', value: String(users.length) },
          { label: 'Solde réel total', value: `${formatMga(totalRealBalance, 0)} Ar` },
          { label: 'Demandes en attente', value: String(pendingRequestsCount) },
          { label: 'KYC en attente', value: String(pendingKycCount) },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-white/10 bg-[#111317] px-3 py-2.5">
            <p className="text-[11px] uppercase tracking-wide text-zinc-500">{card.label}</p>
            <p className="num mt-1 font-mono text-lg font-bold tabular-nums text-white">{card.value}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-white/10 bg-[#111317] p-1" role="tablist">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => {
              setTab(item.id);
              if (item.id === 'trades') void loadTrades().catch(() => undefined);
              if (item.id === 'crypto') void loadCryptoSummary().catch(() => undefined);
            }}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
              tab === item.id ? 'bg-white text-[#090a0c]' : 'text-zinc-300 hover:bg-white/5'
            }`}
          >
            {item.label}
            {typeof item.badge === 'number' && item.badge > 0 && (
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                tab === item.id ? 'bg-black/10 text-[#090a0c]' : 'bg-white/10 text-zinc-200'
              }`}>
                {item.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {tab === 'requests' && (
        <>
          <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#111317]">
            {requests.length === 0 ? (
              <p className="p-5 text-sm text-zinc-500">Aucune demande de dépôt ou de retrait.</p>
            ) : (
              <ul className="divide-y divide-white/[0.08]">
                {requests.map((item) => (
                  <li key={item.id} className="space-y-3 p-4 sm:p-5">
                    <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-medium text-white">{item.operator === 'crypto' ? `${item.kind === 'deposit' ? 'Dépôt crypto' : 'Retrait crypto'} · ${item.currency ?? ''}` : `${item.kind === 'deposit' ? 'Dépôt' : 'Retrait'} · ${OPERATOR_LABELS[item.operator as MobileMoneyOperator] ?? item.operator}`}</h3>
                          <span className={`rounded-full px-2 py-0.5 text-xs ${statusClass[item.status]}`}>{statusLabels[item.status]}</span>
                        </div>
                        <p className="mt-1 text-sm text-zinc-300">{item.name} · {item.email}</p>
                        <p className="mt-1 break-all font-mono text-xs text-zinc-500">ID {item.id}</p>
                      </div>
                      <div className="sm:text-right">
                        <p className="text-lg font-semibold tabular-nums text-white">{item.currency && item.currency !== 'MGA' && item.amount_micro ? `${(item.amount_micro / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 6 })} ${item.currency}` : `${formatMga(item.amount, 0)} Ar`}</p>
                        {item.kind === 'withdrawal' && (
                          item.operator === 'crypto' && item.currency
                            ? <p className="text-xs text-zinc-400">Frais {((item.fee_micro ?? 0) / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 6 })} {item.currency} · net {((item.net_micro ?? item.amount_micro ?? 0) / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 6 })} {item.currency}</p>
                            : <p className="text-xs text-zinc-400">Frais {formatMga(item.fee, 0)} Ar · net {formatMga(item.net_amount, 0)} Ar</p>
                        )}
                        <p className="mt-1 text-xs text-zinc-500">{new Date(item.created_at * 1000).toLocaleString('fr-FR')}</p>
                      </div>
                    </div>
                    <div className="grid gap-1 text-sm text-zinc-400 sm:grid-cols-2">
                      {item.reference && <p>{item.operator === 'crypto' && item.kind === 'withdrawal' ? 'Hash de paiement' : 'Référence'} : <span className="break-all font-mono text-zinc-200">{item.reference}</span></p>}
                      {item.network && <p>Réseau : <span className="font-mono text-zinc-200">{item.network}</span></p>}
                      {item.address && <p className="sm:col-span-2">Adresse : <span className="break-all font-mono text-zinc-200">{item.address}</span></p>}
                      {item.memo && <p>Mémo : <span className="break-all font-mono text-zinc-200">{item.memo}</span></p>}
                      {item.phone && <p>Numéro : <span className="font-mono text-zinc-200">{item.phone}</span></p>}
                      {item.account_name && <p>Titulaire : <span className="text-zinc-200">{item.account_name}</span></p>}
                      {item.rejection_reason && <p>Motif : <span className="text-rose-200">{item.rejection_reason}</span></p>}
                    </div>
                    {item.operator === 'crypto' && item.kind === 'withdrawal' &&
                      (item.status === 'pending' || item.status === 'approved') && item.address && (
                      <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-zinc-300">
                        <p className="flex flex-wrap items-center gap-2 font-medium text-white">
                          À payer depuis Trust Wallet :{' '}
                          <span className="font-mono">
                            {((item.net_micro ?? item.amount_micro ?? 0) / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 6 })} {item.currency ?? ''}
                          </span>
                          {item.network && (
                            <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-zinc-200">{item.network}</span>
                          )}
                        </p>
                        <div className="mt-2 flex flex-wrap items-start justify-between gap-2">
                          <p className="min-w-0 flex-1 break-all font-mono text-xs text-zinc-300">{item.address}</p>
                          <div className="flex shrink-0 gap-1.5">
                            <button type="button" onClick={() => void copyText(`addr-${item.id}`, item.address ?? '')} className={secondaryButtonClass}>
                              {copiedKey === `addr-${item.id}` ? 'Copié ✓' : 'Copier l’adresse'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void copyText(`net-${item.id}`, String((item.net_micro ?? item.amount_micro ?? 0) / 1_000_000))}
                              className={secondaryButtonClass}
                            >
                              {copiedKey === `net-${item.id}` ? 'Copié ✓' : 'Copier le montant net'}
                            </button>
                          </div>
                        </div>
                        {item.memo && (
                          <p className="mt-2 text-xs text-amber-200">
                            Mémo / destination tag à inclure obligatoirement : <span className="font-mono">{item.memo}</span>
                          </p>
                        )}
                        <p className="mt-1 text-xs text-zinc-500">
                          Dans Trust Wallet : sélectionnez {item.currency ?? ''} sur {item.network ?? 'ce réseau'} → Envoyer → collez cette adresse.
                        </p>
                      </div>
                    )}
                    {item.operator === 'crypto' && item.kind === 'withdrawal' && item.status === 'paid' && item.reference &&
                      explorerTxUrl(item.network_id ?? item.network, item.reference) && (
                      <p className="text-xs">
                        <a
                          href={explorerTxUrl(item.network_id ?? item.network, item.reference) ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sky-300 underline hover:text-sky-200"
                        >
                          Voir la transaction sur l’explorateur ↗
                        </a>
                      </p>
                    )}
                    {item.status === 'pending' && (
                      <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
                        <button disabled={busy} onClick={() => review(item.id, item.kind === 'deposit' ? 'approve_deposit' : 'approve_withdrawal')} className={actionButtonClass}>
                          {item.kind === 'deposit' ? 'Valider le dépôt' : 'Valider le retrait'}
                        </button>
                        <button disabled={busy} onClick={() => { setError(''); setRejection({ id: item.id, action: item.kind === 'deposit' ? 'reject_deposit' : 'reject_withdrawal' }); setReason(''); }} className={rejectButtonClass}>Refuser</button>
                      </div>
                    )}
                    {item.kind === 'withdrawal' && item.status === 'approved' && (
                      item.operator === 'crypto'
                        ? <button disabled={busy} onClick={() => setPayout({
                            id: item.id,
                            txHash: '',
                            currency: item.currency,
                            address: item.address ?? undefined,
                            network: item.network ?? undefined,
                            memo: item.memo,
                            netMicro: item.net_micro ?? item.amount_micro,
                          })} className={actionButtonClass}>Saisir le hash et confirmer le paiement</button>
                        : <button disabled={busy} onClick={() => review(item.id, 'mark_paid')} className={actionButtonClass}>Confirmer le paiement effectué</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {tab === 'crypto' && (
        <div className="space-y-4">
          <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-[linear-gradient(135deg,#0b1917_0%,#101319_55%,#151a22_100%)] p-5 sm:p-6">
            <div aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full border border-white/10" />
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-300/50 to-transparent" />
            <div className="relative flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold text-white">Portefeuille crypto du vendeur</h3>
                <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-zinc-400">
                  Dépôts reçus dans votre Trust Wallet, montants en attente de validation et retraits déjà payés aux clients, par actif.
                </p>
              </div>
              <button type="button" disabled={busy} onClick={() => void loadCryptoSummary().catch(() => undefined)} className={secondaryButtonClass}>
                Actualiser
              </button>
            </div>
            {!cryptoSummary ? (
              <p className="relative mt-4 text-sm text-zinc-500">Chargement du portefeuille crypto…</p>
            ) : (
              <div className="relative mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  { label: 'Dépôts confirmés', value: String(cryptoSummary.assets.reduce((s, a) => s + a.depositsApprovedCount, 0)) },
                  { label: 'Dépôts à valider', value: String(cryptoSummary.assets.reduce((s, a) => s + a.depositsPendingCount, 0)) },
                  { label: 'Retraits payés', value: String(cryptoSummary.assets.reduce((s, a) => s + a.withdrawalsPaidCount, 0)) },
                  { label: 'Retraits à payer', value: String(pendingCryptoCount) },
                ].map((kpi) => (
                  <div key={kpi.label} className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{kpi.label}</p>
                    <p className="num mt-1 font-mono text-2xl font-bold tabular-nums text-white">{kpi.value}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {cryptoSummary && (
            <>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {cryptoSummary.assets.map((asset) => {
                  const code = asset.currency as CryptoWalletCode;
                  const config = cryptoSummary.cryptoDeposits[code];
                  const networks = cryptoNetworksFor(code)
                    .map((network) => ({
                      network,
                      entry: config?.networks?.[network.id] ?? { address: '', memo: '' },
                    }))
                    .filter(({ entry }) => entry.address.trim().length > 0);
                  const paidPct =
                    asset.depositsApprovedMicro > 0
                      ? Math.min(100, Math.max(0, (asset.withdrawalsPaidNetMicro / asset.depositsApprovedMicro) * 100))
                      : 0;
                  return (
                    <article key={asset.currency} className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#111317] p-5">
                      <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-400/70 via-teal-300/40 to-transparent" />
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-mono text-xl font-bold tracking-wide text-white">{asset.currency}</p>
                          <p className="mt-0.5 text-[11px] text-zinc-500">
                            {asset.depositsApprovedCount} dépôt{asset.depositsApprovedCount > 1 ? 's' : ''} confirmé{asset.depositsApprovedCount > 1 ? 's' : ''} · {asset.withdrawalsPaidCount} retrait{asset.withdrawalsPaidCount > 1 ? 's' : ''} payé{asset.withdrawalsPaidCount > 1 ? 's' : ''}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Net conservé</p>
                          <p className={`num mt-0.5 font-mono text-base font-bold tabular-nums ${asset.netMicro >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                            {fmtMicro(asset.netMicro)} {asset.currency}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4">
                        <div className="flex items-center justify-between text-[11px] text-zinc-400">
                          <span>Payé aux clients</span>
                          <span className="num font-mono tabular-nums">{paidPct.toFixed(0)} % du reçu</span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/[0.07]">
                          <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-300" style={{ width: `${paidPct}%` }} />
                        </div>
                      </div>

                      <dl className="mt-4 space-y-2 text-[13px]">
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-zinc-400">Reçu (confirmé)</dt>
                          <dd className="num font-mono font-semibold tabular-nums text-emerald-200">{fmtMicro(asset.depositsApprovedMicro)} {asset.currency}</dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-zinc-400">En attente de validation</dt>
                          <dd className={`num font-mono tabular-nums ${asset.depositsPendingCount > 0 ? 'font-semibold text-amber-200' : 'text-zinc-300'}`}>
                            {fmtMicro(asset.depositsPendingMicro)} {asset.currency}
                            {asset.depositsPendingCount > 0 && <span className="ml-1.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200">{asset.depositsPendingCount}</span>}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-zinc-400">Payé aux clients (net)</dt>
                          <dd className="num font-mono tabular-nums text-zinc-300">{fmtMicro(asset.withdrawalsPaidNetMicro)} {asset.currency}</dd>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <dt className="text-zinc-400">En attente de paiement</dt>
                          <dd className={`num font-mono tabular-nums ${asset.withdrawalsPendingCount > 0 ? 'font-semibold text-rose-200' : 'text-zinc-300'}`}>
                            {fmtMicro(asset.withdrawalsPendingMicro)} {asset.currency}
                            {asset.withdrawalsPendingCount > 0 && <span className="ml-1.5 rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-200">{asset.withdrawalsPendingCount}</span>}
                          </dd>
                        </div>
                      </dl>

                      <div className="mt-4 border-t border-white/[0.06] pt-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Adresses de réception Trust Wallet</p>
                        {networks.length === 0 ? (
                          <p className="mt-1.5 text-[12px] text-zinc-500">Aucune adresse configurée — voir l’onglet Portefeuille.</p>
                        ) : (
                          <ul className="mt-2 space-y-2">
                            {networks.map(({ network, entry }) => {
                              const copyKey = `crypto-addr-${asset.currency}-${network.id}`;
                              return (
                                <li key={network.id} className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-2">
                                  <div className="min-w-0">
                                    <p className="font-mono text-[11px] font-medium text-zinc-300">{network.label}</p>
                                    <p className="truncate font-mono text-[11px] text-zinc-500">{entry.address}</p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => void copyText(copyKey, entry.address)}
                                    className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-zinc-100 transition hover:bg-white/15"
                                  >
                                    {copiedKey === copyKey ? 'Copié ✓' : 'Copier'}
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              <section className="overflow-hidden rounded-3xl border border-white/10 bg-[#111317]">
                <div className="border-b border-white/[0.08] p-4 sm:p-5">
                  <h3 className="text-sm font-semibold text-white">Mouvements crypto récents</h3>
                  <p className="mt-0.5 text-[12px] text-zinc-500">Dépôts reçus et retraits payés, les plus récents en premier.</p>
                </div>
                {cryptoSummary.recent.length === 0 ? (
                  <p className="p-5 text-sm text-zinc-500">Aucun mouvement crypto pour le moment.</p>
                ) : (
                  <ul className="divide-y divide-white/[0.08]">
                    {cryptoSummary.recent.map((item) => {
                      const explorerUrl =
                        item.kind === 'withdrawal' && item.status === 'paid' && item.reference
                          ? explorerTxUrl(item.network_id ?? item.network, item.reference)
                          : null;
                      const shownMicro =
                        item.kind === 'withdrawal' ? (item.net_micro ?? item.amount_micro ?? 0) : (item.amount_micro ?? 0);
                      return (
                        <li key={item.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                          <div className="flex min-w-0 items-start gap-3">
                            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${item.kind === 'deposit' ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'}`}>
                              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                {item.kind === 'deposit' ? <path d="M12 4v11m0 0 4-4m-4 4-4-4" /> : <path d="M12 15V4m0 0 4 4m-4-4L8 8" />}
                                <path d="M4 19h16" />
                              </svg>
                            </span>
                            <div className="min-w-0">
                              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-white">
                                {item.kind === 'deposit' ? 'Dépôt reçu' : 'Retrait payé'} · {item.currency}
                                <span className={`rounded-full px-2 py-0.5 text-[11px] ${statusClass[item.status]}`}>{statusLabels[item.status]}</span>
                                {item.network && <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-zinc-300">{item.network}</span>}
                              </p>
                              <p className="mt-0.5 truncate text-[12px] text-zinc-400">{item.name} · {item.email}</p>
                              <p className="mt-0.5 text-[11px] text-zinc-500">
                                {new Date(item.created_at * 1000).toLocaleString('fr-FR')}
                                {item.reference ? <> · <span className="font-mono">{item.reference}</span></> : null}
                                {explorerUrl && (
                                  <> · <a href={explorerUrl} target="_blank" rel="noreferrer" className="text-sky-300 underline hover:text-sky-200">Voir la transaction ↗</a></>
                                )}
                              </p>
                            </div>
                          </div>
                          <p className={`num shrink-0 font-mono text-sm font-semibold tabular-nums ${item.kind === 'deposit' ? 'text-emerald-200' : 'text-zinc-200'}`}>
                            {item.kind === 'deposit' ? '+' : '−'}{fmtMicro(shownMicro)} {item.currency}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      )}

      {tab === 'kyc' && (
        <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#111317]">
          <div className="border-b border-white/[0.08] p-4 sm:p-5">
            <h3 className="text-sm font-semibold text-white">Vérifications KYC (optionnel)</h3>
            <p className="mt-1 text-[12px] text-zinc-400">
              {pendingKycCount} en attente · {kycSubmissions.length} soumise(s). Comparez les photos du document (stockées en privé)
              aux informations déclarées, puis validez ou refusez. Seuls les 4 derniers caractères du
              numéro sont stockés.
            </p>
          </div>
          {kycSubmissions.length === 0 ? (
            <p className="p-5 text-sm text-zinc-500">Aucune soumission KYC.</p>
          ) : (
            <ul className="divide-y divide-white/[0.08]">
              {kycSubmissions.map((item) => (
                <li key={item.user_id} className="space-y-3 p-4 sm:p-5">
                  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-medium text-white">{item.legal_name}</h4>
                        <span className={`rounded-full px-2 py-0.5 text-xs ${kycStatusClass[item.status]}`}>
                          {kycStatusLabels[item.status]}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-zinc-300">{item.name} · {item.email}</p>
                      <p className="mt-1 break-all font-mono text-xs text-zinc-500">ID utilisateur {item.user_id}</p>
                    </div>
                    <p className="text-xs text-zinc-500">
                      {new Date(item.updated_at * 1000).toLocaleString('fr-FR')}
                    </p>
                  </div>
                  <div className="grid gap-1 text-sm text-zinc-400 sm:grid-cols-2">
                    <p>Naissance : <span className="text-zinc-200">{item.birth_date}</span></p>
                    <p>Nationalité : <span className="text-zinc-200">{item.nationality}</span></p>
                    <p>Document : <span className="text-zinc-200">{item.document_type} ·•••{item.document_last4}</span></p>
                    {item.reviewer_note && <p>Motif : <span className="text-rose-200">{item.reviewer_note}</span></p>}
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {(
                      [
                        { side: 'front', label: 'Recto du document', has: item.has_front },
                        { side: 'back', label: 'Verso du document', has: item.has_back },
                        { side: 'selfie', label: 'Selfie avec le document', has: item.has_selfie },
                      ] as const
                    ).map((photo) => {
                      const src = `${API_BASE_PATH}/api/admin/kyc/document?userId=${encodeURIComponent(item.user_id)}&side=${photo.side}`;
                      return (
                        <div
                          key={photo.side}
                          className="overflow-hidden rounded-xl border border-white/10 bg-black/30"
                        >
                          <div className="flex aspect-[4/3] items-center justify-center">
                            {photo.has ? (
                              <a href={src} target="_blank" rel="noreferrer" className="block h-full w-full">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={src}
                                  alt={photo.label}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition hover:opacity-90"
                                />
                              </a>
                            ) : (
                              <span className="text-[11px] text-zinc-500">Aucune photo</span>
                            )}
                          </div>
                          <p className="border-t border-white/[0.06] px-2 py-1.5 text-[11px] text-zinc-400">
                            {photo.label}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                  {item.status === 'pending' && (
                    <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
                      <button disabled={busy} onClick={() => void reviewKyc(item.user_id, 'verify')} className={actionButtonClass}>
                        Valider l’identité
                      </button>
                      <button disabled={busy} onClick={() => { setKycRejectUser(item.user_id); setKycRejectNote(''); }} className={rejectButtonClass}>
                        Refuser
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'users' && (
        <>
          <section className="rounded-2xl border border-white/10 bg-[#111317] p-4 sm:p-5">
            <h3 className="text-sm font-semibold text-white">Lien de réinitialisation de mot de passe</h3>
            <p className="mt-1 text-[12px] text-zinc-400">
              Générez un lien à usage unique (1 heure) pour un utilisateur, puis envoyez-le-lui (WhatsApp, e-mail…).
            </p>
            <form onSubmit={generateResetLink} className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="email"
                required
                value={resetEmail}
                onChange={(event) => setResetEmail(event.target.value)}
                placeholder="utilisateur@exemple.mg"
                className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-zinc-600"
              />
              <button type="submit" disabled={resetBusy} className={secondaryButtonClass}>
                {resetBusy ? '…' : 'Générer le lien'}
              </button>
            </form>
            {resetLink && (
              <p className="mt-3 break-all rounded-xl bg-black/40 px-3 py-2 font-mono text-[12px] text-emerald-300">
                {resetLink}
              </p>
            )}
          </section>

          <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#111317]">
            <div className="flex flex-col gap-2 border-b border-white/[0.08] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div>
                <h3 className="text-sm font-semibold text-white">Utilisateurs ({users.length})</h3>
                <p className="mt-1 text-[12px] text-zinc-400">
                  Gérez les soldes, les rôles administrateur et le mode démo de chaque compte.
                </p>
              </div>
              <input
                value={userSearch}
                onChange={(event) => setUserSearch(event.target.value)}
                placeholder="Rechercher nom, pseudo ou e-mail…"
                className="min-h-10 w-full rounded-lg border border-white/10 bg-[#090a0c] px-3 py-2 text-sm text-white placeholder:text-zinc-600 sm:w-64"
              />
            </div>
            {filteredUsers.length === 0 ? (
              <p className="p-5 text-sm text-zinc-500">Aucun utilisateur trouvé.</p>
            ) : (
              <ul className="divide-y divide-white/[0.08]">
                {filteredUsers.map((user) => {
                  const isOwner = user.email.toLowerCase() === 'tojolinos@gmail.com';
                  const adjusting = adjustingUserId === user.id;
                  return (
                    <li key={user.id} className="space-y-3 p-4 sm:p-5">
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                        <div className="flex min-w-0 items-start gap-3">
                          {(() => {
                            const avatarUrl = avatarUrlFor(user.id, user.avatar_updated_at);
                            return (
                              <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-[linear-gradient(145deg,#34d399_0%,#059669_58%,#0284c7_125%)] text-sm font-black text-white">
                                {avatarUrl ? (
                                  <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
                                ) : (
                                  user.name.trim().charAt(0).toUpperCase() || '?'
                                )}
                              </span>
                            );
                          })()}
                          <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-medium text-white">{user.name}</h4>
                            {user.username && (
                              <span className="font-mono text-xs text-emerald-300">@{user.username}</span>
                            )}
                            {user.is_admin === 1 && (
                              <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-xs text-violet-200">Admin</span>
                            )}
                            {user.demo_mode === 1 && (
                              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-200">Démo</span>
                            )}
                            {user.kyc_status && (
                              <span className={`rounded-full px-2 py-0.5 text-xs ${
                                user.kyc_status === 'verified'
                                  ? 'bg-emerald-500/15 text-emerald-200'
                                  : user.kyc_status === 'rejected'
                                    ? 'bg-rose-500/15 text-rose-200'
                                    : 'bg-amber-500/15 text-amber-200'
                              }`}>
                                KYC {user.kyc_status === 'verified' ? 'vérifié' : user.kyc_status === 'rejected' ? 'refusé' : 'en attente'}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 break-all text-sm text-zinc-300">{user.email}</p>
                          <p className="mt-1 break-all font-mono text-[11px] text-zinc-500">ID {user.id}</p>
                          </div>
                        </div>
                        <div className="sm:text-right">
                          <p className="text-lg font-semibold tabular-nums text-white">
                            {formatMga(user.balance, 0)} Ar
                          </p>
                          <p className="text-xs text-zinc-400">
                            {user.holdings_count} ligne(s) · {user.trades_count} ordre(s)
                            {user.pending_requests > 0 ? ` · ${user.pending_requests} en attente` : ''}
                          </p>
                          <p className="mt-1 text-xs text-zinc-500">
                            Inscrit le {new Date(user.created_at * 1000).toLocaleDateString('fr-FR')}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setAdjustingUserId(adjusting ? null : user.id);
                            setAdjustAmount('');
                            setAdjustReason('');
                            setError('');
                          }}
                          className={actionButtonClass}
                        >
                          {adjusting ? 'Fermer' : 'Créditer / débiter'}
                        </button>
                        <button
                          type="button"
                          disabled={busy || isOwner}
                          onClick={() => void setUserFlag(user.id, 'set_admin', user.is_admin !== 1)}
                          className={secondaryButtonClass}
                          title={isOwner ? 'Le compte propriétaire reste administrateur' : undefined}
                        >
                          {user.is_admin === 1 ? 'Retirer admin' : 'Rendre admin'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void setUserFlag(user.id, 'set_demo', user.demo_mode !== 1)}
                          className={secondaryButtonClass}
                        >
                          {user.demo_mode === 1 ? 'Désactiver démo' : 'Activer démo'}
                        </button>
                        <button
                          type="button"
                          disabled={resetBusy}
                          onClick={() => void requestResetLink(user.email)}
                          className={secondaryButtonClass}
                        >
                          Lien mot de passe
                        </button>
                      </div>

                      {adjusting && (
                        <form
                          onSubmit={(event) => void adjustBalance(event, user.id)}
                          className="grid gap-2 rounded-xl border border-white/10 bg-black/20 p-3 sm:grid-cols-[160px_1fr_auto]"
                        >
                          <label className="block text-xs text-zinc-400">
                            Montant (Ar) — + crédit / − débit
                            <input
                              type="number"
                              step="1"
                              required
                              value={adjustAmount}
                              onChange={(event) => setAdjustAmount(event.target.value)}
                              placeholder="10000"
                              className={inputClass}
                            />
                          </label>
                          <label className="block text-xs text-zinc-400">
                            Motif
                            <input
                              required
                              minLength={2}
                              maxLength={200}
                              value={adjustReason}
                              onChange={(event) => setAdjustReason(event.target.value)}
                              placeholder="Dépôt manuel, correction, geste commercial…"
                              className={inputClass}
                            />
                          </label>
                          <button type="submit" disabled={busy} className={`${actionButtonClass} self-end`}>
                            {busy ? '…' : 'Appliquer'}
                          </button>
                        </form>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {adjustments.length > 0 && (
            <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#111317]">
              <div className="border-b border-white/[0.08] p-4 sm:p-5">
                <h3 className="text-sm font-semibold text-white">Derniers ajustements de solde</h3>
              </div>
              <ul className="divide-y divide-white/[0.08]">
                {adjustments.slice(0, 15).map((item) => (
                  <li key={item.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-5">
                    <div>
                      <p className="text-zinc-200">{item.email}</p>
                      <p className="text-xs text-zinc-500">{item.reason}</p>
                    </div>
                    <div className="sm:text-right">
                      <p className={`font-mono tabular-nums ${item.amount >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {item.amount >= 0 ? '+' : ''}{formatMga(item.amount, 0)} Ar
                      </p>
                      <p className="text-xs text-zinc-500">
                        {new Date(item.created_at * 1000).toLocaleString('fr-FR')}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {tab === 'trades' && (
        <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#111317]">
          <div className="border-b border-white/[0.08] p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">Trades ({trades.length})</h3>
                <p className="mt-1 text-[12px] text-zinc-400">
                  Consultez, clôturez au prix du marché ou supprimez n’importe quel trade réel ou démo.
                </p>
              </div>
              <button type="button" disabled={tradesLoading} onClick={() => void loadTrades()} className={secondaryButtonClass}>
                {tradesLoading ? 'Chargement…' : 'Actualiser les trades'}
              </button>
            </div>
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                value={tradeQuery}
                onChange={(event) => setTradeQuery(event.target.value)}
                placeholder="Rechercher e-mail, nom, paire, ID…"
                className="min-h-10 min-w-0 flex-1 rounded-lg border border-white/10 bg-[#090a0c] px-3 py-2 text-sm text-white placeholder:text-zinc-600"
              />
              <select
                value={tradeMode}
                onChange={(event) => setTradeMode(event.target.value as 'all' | 'real' | 'demo')}
                className="min-h-10 rounded-lg border border-white/10 bg-[#090a0c] px-3 py-2 text-sm text-white"
              >
                <option value="all">Tous les modes</option>
                <option value="real">Réel</option>
                <option value="demo">Démo</option>
              </select>
            </div>
          </div>
          {filteredTrades.length === 0 ? (
            <p className="p-5 text-sm text-zinc-500">
              {tradesLoading ? 'Chargement des trades…' : 'Aucun trade trouvé.'}
            </p>
          ) : (
            <ul className="divide-y divide-white/[0.08]">
              {filteredTrades.map((trade) => {
                const isOpenTimed = trade.expiryStatus === 'open' && !!trade.expiresAt;
                return (
                  <li key={`${trade.mode}-${trade.id}`} className="space-y-3 p-4 sm:p-5">
                    <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="num font-mono font-semibold text-white">
                            {trade.base}/{trade.quote}
                          </h4>
                          <span className={`rounded-full px-2 py-0.5 text-xs ${
                            trade.side === 'buy' ? 'bg-emerald-500/15 text-emerald-200' : 'bg-rose-500/15 text-rose-200'
                          }`}>
                            {trade.side === 'buy' ? 'Achat' : 'Vente'}
                          </span>
                          <span className={`rounded-full px-2 py-0.5 text-xs ${
                            trade.mode === 'demo' ? 'bg-amber-500/15 text-amber-200' : 'bg-sky-500/15 text-sky-200'
                          }`}>
                            {trade.mode === 'demo' ? 'Démo' : 'Réel'}
                          </span>
                          {trade.expiryStatus && (
                            <span className={`rounded-full px-2 py-0.5 text-xs ${
                              trade.expiryStatus === 'open'
                                ? 'bg-violet-500/15 text-violet-200'
                                : trade.expiryStatus === 'closed'
                                  ? 'bg-zinc-500/15 text-zinc-300'
                                  : 'bg-rose-500/15 text-rose-200'
                            }`}>
                              {trade.expiryStatus === 'open'
                                ? 'Position ouverte'
                                : trade.expiryStatus === 'closed'
                                  ? 'Clôturée auto'
                                  : 'Annulée'}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-zinc-300">{trade.name} · {trade.email}</p>
                        <p className="mt-1 break-all font-mono text-[11px] text-zinc-500">ID {trade.id}</p>
                      </div>
                      <div className="sm:text-right">
                        <p className="text-lg font-semibold tabular-nums text-white">
                          {formatMga(trade.totalMga, 0)} Ar
                        </p>
                        <p className="num text-xs text-zinc-400">
                          {trade.amount.toLocaleString('fr-FR', { maximumFractionDigits: 6 })} {trade.base} @{' '}
                          {trade.rate.toLocaleString('fr-FR', { maximumFractionDigits: 6 })} {trade.quote}
                        </p>
                        <p className="mt-1 text-xs text-zinc-500">
                          {new Date(trade.createdAt * 1000).toLocaleString('fr-FR')}
                        </p>
                      </div>
                    </div>
                    {trade.expiresAt && (
                      <p className="text-xs text-zinc-400">
                        Expiration : {new Date(trade.expiresAt * 1000).toLocaleString('fr-FR')}
                        {trade.closedAt ? ` · clôturée le ${new Date(trade.closedAt * 1000).toLocaleString('fr-FR')}` : ''}
                        {trade.closeRate ? ` @ ${trade.closeRate.toLocaleString('fr-FR', { maximumFractionDigits: 6 })} ${trade.quote}` : ''}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
                      {isOpenTimed && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void closeTradeNow(trade)}
                          className={actionButtonClass}
                        >
                          Clôturer maintenant
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => { setError(''); setConfirmDeleteTrade(trade); }}
                        className={rejectButtonClass}
                      >
                        Supprimer le trade
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {tab === 'pairs' && site && (
        <div className="space-y-4">
          <form
            onSubmit={saveGlobalMinimums}
            className="rounded-2xl border border-white/10 bg-[#111317] p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">Minimums d’achat / vente (bot & trading)</h3>
                <p className="mt-1 text-[12px] text-zinc-400">
                  Strictement respectés partout (site et bot IA). Vous pouvez personnaliser le minimum en Ar paire par paire ci-dessous.
                </p>
              </div>
              {globalMinDirty && (
                <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                  Non enregistré
                </span>
              )}
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-zinc-400">
                  Minimum global par ordre (Ar)
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={minTradeInput}
                    onChange={(event) => {
                      setMinTradeInput(event.target.value);
                      setError('');
                      setNotice('');
                    }}
                    placeholder="Ex. 5 000"
                    className={`${inputClass} font-mono ${
                      minTradeInput.trim() && parsedMinTradePreview === null
                        ? '!border-rose-500/60 focus:!border-rose-400'
                        : ''
                    }`}
                    aria-invalid={Boolean(minTradeInput.trim() && parsedMinTradePreview === null)}
                  />
                </label>
                {parsedMinTradePreview !== null ? (
                  <p className="mt-1 text-[11px] text-emerald-300/90">
                    Valeur appliquée : <strong className="font-mono">{parsedMinTradePreview.toLocaleString('fr-FR')} Ar</strong>
                    {savedSite && savedSite.minTradeMga !== parsedMinTradePreview && (
                      <span className="ml-1.5 text-zinc-500">
                        (actuel : {savedSite.minTradeMga.toLocaleString('fr-FR')} Ar)
                      </span>
                    )}
                  </p>
                ) : (
                  <p className="mt-1 text-[11px] text-rose-300">
                    Entrez un entier entre {MIN_TRADE_MGA_FLOOR.toLocaleString('fr-FR')} et {MIN_TRADE_MGA_CEILING.toLocaleString('fr-FR')} Ar.
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {MIN_MGA_PRESETS.map((preset) => {
                    const selected = parsedMinTradePreview === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setMinTradeInput(String(preset));
                          setError('');
                          setNotice('');
                        }}
                        className={`rounded-lg border px-2 py-1 font-mono text-[11px] font-medium transition ${
                          selected
                            ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                            : 'border-white/10 bg-[#090a0c] text-zinc-300 hover:border-white/25 hover:text-white'
                        }`}
                      >
                        {preset.toLocaleString('fr-FR')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs text-zinc-400" htmlFor="admin-min-base-input">
                    Quantité minimale de base (unités)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setMinBaseInput('0.000001');
                      setError('');
                      setNotice('');
                    }}
                    className="text-[11px] font-medium text-emerald-300 hover:text-emerald-200"
                  >
                    Laisser le min. en Ar piloter
                  </button>
                </div>
                <input
                  id="admin-min-base-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={minBaseInput}
                  onChange={(event) => {
                    setMinBaseInput(event.target.value);
                    setError('');
                    setNotice('');
                  }}
                  placeholder="0.000001"
                  className={`${inputClass} font-mono ${
                    minBaseInput.trim() && parsedMinBasePreview === null
                      ? '!border-rose-500/60 focus:!border-rose-400'
                      : ''
                  }`}
                  aria-invalid={Boolean(minBaseInput.trim() && parsedMinBasePreview === null)}
                />
                {parsedMinBasePreview !== null ? (
                  <>
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Soit <span className="font-mono text-zinc-200">{parsedMinBasePreview.toLocaleString('fr-FR')}</span> micro-unités
                      {savedSite && savedSite.minBaseMicro !== parsedMinBasePreview && (
                        <span className="ml-1.5 text-zinc-500">
                          (actuel : {savedSite.minBaseMicro.toLocaleString('fr-FR')})
                        </span>
                      )}
                    </p>
                    {parsedMinBasePreview > 1 && (
                      <p className="mt-1 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                        Attention : une quantité minimale fixe s’ajoute au minimum en Ar et peut bloquer les petits ordres sur BTC/ETH.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-1 text-[11px] text-rose-300">
                    Entrez un nombre entre 0,000001 et 1 000 000 unités.
                  </p>
                )}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={busy || !globalMinValid || !globalMinDirty}
                className={`${buttonClass} sm:w-auto`}
              >
                {busy ? 'Enregistrement…' : 'Enregistrer les minimums'}
              </button>
              {globalMinDirty && savedSite && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setMinTradeInput(String(savedSite.minTradeMga));
                    setMinBaseInput(formatBaseUnits(savedSite.minBaseMicro));
                    setError('');
                    setNotice('');
                  }}
                  className={secondaryButtonClass}
                >
                  Annuler
                </button>
              )}
            </div>
          </form>

          <section className="rounded-2xl border border-white/10 bg-[#111317] p-4 sm:p-5">
            <div className="mb-4 flex flex-col gap-2 rounded-xl border border-white/10 bg-black/25 p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2.5">
                <span
                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                    site.tradingEnabled ? 'bg-emerald-400' : 'bg-rose-400'
                  }`}
                />
                <div className="text-xs">
                  <p className="font-semibold text-white">
                    Trading global :{' '}
                    <span className={site.tradingEnabled ? 'text-emerald-300' : 'text-rose-300'}>
                      {site.tradingEnabled ? 'Actif' : 'Suspendu'}
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    {site.tradingEnabled
                      ? 'Coupe-circuit immédiat pour suspendre tous les ordres du site et du bot.'
                      : 'Aucun ordre ne peut être passé tant que le trading est suspendu.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void saveSiteFields(
                    { tradingEnabled: !site.tradingEnabled },
                    !site.tradingEnabled
                      ? 'Trading global réactivé.'
                      : 'Trading global suspendu immédiatement.',
                  )
                }
                className={site.tradingEnabled ? rejectButtonClass : actionButtonClass}
              >
                {site.tradingEnabled ? 'Suspendre le trading' : 'Réactiver le trading'}
              </button>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Paires tradables ({pairRows.length}) · {site.disabledPairs.length} désactivée(s)
                </h3>
                <p className="mt-1 text-[12px] text-zinc-400">
                  Saisissez un minimum en Ar par paire (ex. <span className="font-mono text-zinc-300">10 000</span>). Laissez vide pour appliquer le minimum global ({(savedSite?.minTradeMga ?? site.minTradeMga).toLocaleString('fr-FR')} Ar). Appuyez sur Entrée pour enregistrer.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={
                    busy ||
                    pairRows.length === 0 ||
                    pairRows.every((row) => site.disabledPairs.includes(row.key))
                  }
                  onClick={() => {
                    const merged = Array.from(
                      new Set([...site.disabledPairs, ...pairRows.map((row) => row.key)]),
                    ).sort();
                    setSite({ ...site, disabledPairs: merged });
                    void saveSiteFields(
                      { disabledPairs: merged },
                      `Toutes les paires (${merged.length}) ont été suspendues.`,
                    );
                  }}
                  className={rejectButtonClass}
                >
                  Suspendre toutes les paires
                </button>
                <button
                  type="button"
                  disabled={busy || site.disabledPairs.length === 0}
                  onClick={() => {
                    setSite({ ...site, disabledPairs: [] });
                    void saveSiteFields(
                      { disabledPairs: [] },
                      'Toutes les paires ont été réactivées.',
                    );
                  }}
                  className={secondaryButtonClass}
                >
                  Tout réactiver
                </button>
                <button
                  type="button"
                  disabled={busy || pairDraftStatus.invalidCount > 0}
                  onClick={savePairsAndMinimums}
                  className={actionButtonClass}
                >
                  {busy
                    ? 'Enregistrement…'
                    : pairDraftStatus.dirtyCount > 0
                      ? `Enregistrer les paires (${pairDraftStatus.dirtyCount})`
                      : 'Enregistrer les paires'}
                </button>
              </div>
            </div>

            {pairDraftStatus.invalidCount > 0 && (
              <p role="alert" className="mt-3 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {pairDraftStatus.invalidCount} minimum(s) par paire invalide(s) — corrigez les champs en rouge avant d’enregistrer.
              </p>
            )}

            <div className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3">
              <p className="text-xs font-medium text-zinc-300">Ajouter une paire personnalisée</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_170px_auto_auto]">
                <select
                  value={customBase}
                  onChange={(event) => setCustomBase(event.target.value as AnyCurrency)}
                  className="min-h-10 rounded-lg border border-white/10 bg-[#090a0c] px-2 py-2 text-sm text-white"
                  aria-label="Devise de base"
                >
                  {currencyCodes().map((code) => (
                    <option key={code} value={code}>
                      {currencyMeta(code)?.flag} {code} — {currencyMeta(code)?.name ?? code}
                    </option>
                  ))}
                </select>
                <select
                  value={customQuote}
                  onChange={(event) => setCustomQuote(event.target.value as AnyCurrency)}
                  className="min-h-10 rounded-lg border border-white/10 bg-[#090a0c] px-2 py-2 text-sm text-white"
                  aria-label="Devise de cotation"
                >
                  {currencyCodes().map((code) => (
                    <option key={code} value={code}>
                      {currencyMeta(code)?.flag} {code} — {currencyMeta(code)?.name ?? code}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  inputMode="numeric"
                  value={customMin}
                  onChange={(event) => setCustomMin(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addCustomPair(false);
                    }
                  }}
                  placeholder="Min Ar (optionnel)"
                  className="min-h-10 rounded-lg border border-white/10 bg-[#090a0c] px-3 py-2 font-mono text-sm text-white placeholder:text-zinc-600"
                />
                <button type="button" onClick={() => addCustomPair(false)} className={secondaryButtonClass}>
                  Ajouter
                </button>
                <button type="button" onClick={() => addCustomPair(true)} className={rejectButtonClass}>
                  Désactiver
                </button>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <input
                type="search"
                value={pairSearch}
                onChange={(event) => setPairSearch(event.target.value)}
                placeholder="Rechercher une paire (ex. BTC, USD, MGA)…"
                className="min-h-10 flex-1 rounded-lg border border-white/10 bg-[#090a0c] px-3 py-2 text-sm text-white placeholder:text-zinc-500 outline-none focus:border-white/30"
                aria-label="Rechercher une paire"
              />
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: 'all', label: `Toutes (${pairRows.length})` },
                  {
                    id: 'active',
                    label: `Actives (${pairRows.filter((r) => !site.disabledPairs.includes(r.key)).length})`,
                  },
                  {
                    id: 'custom',
                    label: `Min. perso. (${Object.values(pairMinInputs).filter((v) => v.trim().length > 0).length})`,
                  },
                  { id: 'disabled', label: `Désactivées (${site.disabledPairs.length})` },
                ] as const).map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setPairFilter(chip.id)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                      pairFilter === chip.id
                        ? 'border-white/30 bg-white/15 text-white'
                        : 'border-white/10 bg-[#090a0c] text-zinc-400 hover:text-white'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            <ul className="mt-3 max-h-[560px] divide-y divide-white/[0.08] overflow-y-auto rounded-xl border border-white/10">
              {filteredPairRows.length === 0 ? (
                <li className="p-6 text-center text-xs text-zinc-500">
                  Aucune paire ne correspond à ce filtre.
                </li>
              ) : (
                filteredPairRows.map((row) => {
                  const disabled = site.disabledPairs.includes(row.key);
                  const rawOverride = pairMinInputs[row.key] ?? '';
                  const trimmedOverride = rawOverride.trim();
                  const parsedOverride = trimmedOverride ? parseWholeMgaInput(trimmedOverride) : null;
                  const invalidOverride = trimmedOverride.length > 0 && parsedOverride === null;
                  const savedOverride = savedSite?.pairMinMga[row.key];
                  const rowDirty =
                    (!trimmedOverride && savedOverride !== undefined) ||
                    (parsedOverride !== null && parsedOverride !== savedOverride);
                  return (
                    <li
                      key={row.key}
                      className={`flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between ${
                        disabled ? 'bg-rose-500/[0.04]' : rowDirty ? 'bg-amber-500/[0.04]' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="num font-mono text-sm font-semibold text-white">{row.key}</span>
                          {disabled && (
                            <span className="rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-200">
                              Désactivée
                            </span>
                          )}
                          {parsedOverride !== null && (
                            <span className="rounded-full bg-violet-500/15 px-2 py-0.5 text-[11px] text-violet-200">
                              Min {parsedOverride.toLocaleString('fr-FR')} Ar
                            </span>
                          )}
                          {rowDirty && (
                            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                              Modifié
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-zinc-500">
                          {currencyMeta(row.base)?.flag} {currencyMeta(row.base)?.name ?? row.base} (
                          {categoryLabel(row.base)}) / {currencyMeta(row.quote)?.flag}{' '}
                          {currencyMeta(row.quote)?.name ?? row.quote} ({categoryLabel(row.quote)})
                        </p>
                        {invalidOverride && (
                          <p className="mt-1 text-[11px] text-rose-300">
                            Valeur invalide : entrez un entier positif en Ar.
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <div className="relative flex items-center">
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            value={rawOverride}
                            onChange={(event) => setPairMinDraft(row.key, event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                savePairsAndMinimums();
                              }
                            }}
                            placeholder={`Défaut : ${site.minTradeMga.toLocaleString('fr-FR')} Ar`}
                            className={`w-44 rounded-lg border bg-[#090a0c] py-1.5 pl-2.5 pr-8 font-mono text-xs text-white placeholder:text-zinc-600 outline-none focus:border-white/30 ${
                              invalidOverride
                                ? 'border-rose-500/60 focus:border-rose-400'
                                : rowDirty
                                  ? 'border-amber-400/50'
                                  : 'border-white/10'
                            }`}
                            aria-label={`Minimum Ar pour ${row.key}`}
                            aria-invalid={invalidOverride}
                          />
                          {rawOverride.length > 0 && (
                            <button
                              type="button"
                              onClick={() => clearPairMinDraft(row.key)}
                              className="absolute right-1.5 rounded px-1 py-0.5 text-xs text-zinc-400 hover:bg-white/10 hover:text-white"
                              aria-label={`Réinitialiser le minimum pour ${row.key}`}
                              title="Revenir au minimum global"
                            >
                              ×
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => togglePairDisabled(row.base, row.quote)}
                          className={disabled ? actionButtonClass : rejectButtonClass}
                        >
                          {disabled ? 'Réactiver' : 'Désactiver'}
                        </button>
                      </div>
                    </li>
                  );
                })
              )}
            </ul>
            <p className="mt-2 text-[11px] text-zinc-500">
              Les modifications sont appliquées après clic sur « Enregistrer les paires » (ou touche Entrée).
            </p>
          </section>
        </div>
      )}

      {tab === 'site' && site && (
        <section className="rounded-2xl border border-white/10 bg-[#111317] p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-white">Site & annonce</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Bandeau d’information, interrupteurs de services et durées de validité proposées aux clients.
          </p>
          <form onSubmit={saveSite} className="mt-5 space-y-5">
            <fieldset className="rounded-xl border border-white/10 p-3">
              <legend className="px-1 text-sm font-medium text-zinc-200">Bandeau d’annonce</legend>
              <label className="mt-2 flex items-center gap-3 text-sm text-zinc-300">
                <input
                  type="checkbox"
                  checked={site.announcementActive}
                  onChange={(event) => setSite({ ...site, announcementActive: event.target.checked })}
                  className="h-5 w-5 accent-emerald-500"
                />
                Afficher le bandeau sur le site
              </label>
              <label className="mt-3 block text-xs text-zinc-400">
                Texte (280 caractères max)
                <textarea
                  rows={2}
                  maxLength={280}
                  value={site.announcementText}
                  onChange={(event) => setSite({ ...site, announcementText: event.target.value })}
                  className={inputClass}
                  placeholder="Maintenance prévue, promotion, information importante…"
                />
              </label>
              <label className="mt-3 block text-xs text-zinc-400 sm:max-w-xs">
                Niveau
                <select
                  value={site.announcementLevel}
                  onChange={(event) =>
                    setSite({ ...site, announcementLevel: event.target.value as AnnouncementLevel })
                  }
                  className={inputClass}
                >
                  <option value="info">Information</option>
                  <option value="warning">Avertissement</option>
                  <option value="success">Succès</option>
                </select>
              </label>
              {site.announcementActive && site.announcementText.trim() && (
                <div
                  className="mt-3 rounded-lg border px-3 py-2 text-center text-xs font-semibold"
                  style={{
                    borderColor:
                      site.announcementLevel === 'warning'
                        ? 'rgba(245,158,11,0.4)'
                        : site.announcementLevel === 'success'
                          ? 'rgba(16,185,129,0.4)'
                          : 'rgba(59,130,246,0.4)',
                    background:
                      site.announcementLevel === 'warning'
                        ? 'rgba(245,158,11,0.12)'
                        : site.announcementLevel === 'success'
                          ? 'rgba(16,185,129,0.12)'
                          : 'rgba(59,130,246,0.12)',
                    color: '#f4f4f5',
                  }}
                >
                  Aperçu : {site.announcementText}
                </div>
              )}
            </fieldset>

            <fieldset className="rounded-xl border border-white/10 p-3">
              <legend className="px-1 text-sm font-medium text-zinc-200">Interrupteurs des services</legend>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                {(
                  [
                    { key: 'tradingEnabled', label: 'Trading (achat / vente)' },
                    { key: 'depositsEnabled', label: 'Dépôts Mobile Money' },
                    { key: 'withdrawalsEnabled', label: 'Retraits Mobile Money' },
                  ] as const
                ).map((toggle) => (
                  <label key={toggle.key} className="flex items-center gap-3 rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300">
                    <input
                      type="checkbox"
                      checked={site[toggle.key]}
                      onChange={(event) => setSite({ ...site, [toggle.key]: event.target.checked })}
                      className="h-5 w-5 accent-emerald-500"
                    />
                    {toggle.label}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="rounded-xl border border-white/10 p-3">
              <legend className="px-1 text-sm font-medium text-zinc-200">Durées Spot (achat comptant 1x, sans levier)</legend>
              <p className="mt-1 text-xs text-zinc-400">
                Liste de durées en secondes, séparées par des virgules (5 s à 31 536 000 s, 12 maximum).
                Exemple : 15 = 15 s, 60 = 1 min, 3600 = 1 h, 86400 = 1 jour.
              </p>
              <input
                value={durationsInput}
                onChange={(event) => setDurationsInput(event.target.value)}
                className={`${inputClass} font-mono`}
                placeholder="15, 60, 300, 900, 3600, 86400, 604800, 2592000"
              />
              {parsedDurationsPreview.length > 0 && (
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {parsedDurationsPreview.map((sec) => (
                    <span key={sec} className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-zinc-200">
                      {durationShortLabel(sec, 'fr')} ({sec} s)
                    </span>
                  ))}
                </p>
              )}
            </fieldset>

            <fieldset className="rounded-xl border border-white/10 p-3">
              <legend className="px-1 text-sm font-medium text-zinc-200">Durées Margin (achat Long / vente Short à levier)</legend>
              <p className="mt-1 text-xs text-zinc-400">
                Durées autorisées pour le mode Margin avec levier (2x au levier maximal), en secondes (5 s à 31 536 000 s, 12 maximum).
                En Margin, une durée fixe est obligatoire : pas de conservation libre. 15 s est proposée par défaut.
                Exemple : 15 = 15 s, 900 = 15 min, 3600 = 1 h, 14400 = 4 h, 86400 = 1 jour.
              </p>
              <input
                value={marginDurationsInput}
                onChange={(event) => setMarginDurationsInput(event.target.value)}
                className={`${inputClass} font-mono`}
                placeholder="15, 900, 3600, 14400, 43200, 86400, 259200, 604800, 2592000"
              />
              {parsedMarginDurationsPreview.length > 0 && (
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {parsedMarginDurationsPreview.map((sec) => (
                    <span key={sec} className="rounded-full bg-amber-400/15 px-2 py-0.5 font-mono text-[11px] text-amber-200">
                      {durationShortLabel(sec, 'fr')} ({sec} s)
                    </span>
                  ))}
                </p>
              )}
            </fieldset>

            <fieldset className="rounded-xl border border-white/10 p-3">
              <legend className="px-1 text-sm font-medium text-zinc-200">Effet de levier (marge)</legend>
              <p className="mt-1 text-xs text-zinc-400">
                Définit le levier maximal autorisé sur les positions Margin, achats Long et ventes Short ({MIN_LEVERAGE}x = levier désactivé, jusqu’à {MAX_LEVERAGE_CEILING}x).
                Les positions ouvertes sont liquidées automatiquement si la perte atteint 90 % de la marge.
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {[1, 2, 3, 5, 10, 20, 25, 50, 100].map((preset) => {
                  const active = Number(maxLeverageInput) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setMaxLeverageInput(String(preset));
                        setSite({ ...site, maxLeverage: preset });
                      }}
                      className={`num min-h-9 rounded-lg border px-3 font-mono text-xs font-semibold transition ${
                        active
                          ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                          : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {preset === 1 ? '1x (désactivé)' : `${preset}x`}
                    </button>
                  );
                })}
              </div>
              <label className="mt-3 block max-w-xs text-xs text-zinc-400">
                Levier maximal personnalisé ({MIN_LEVERAGE}–{MAX_LEVERAGE_CEILING})
                <input
                  type="number"
                  min={MIN_LEVERAGE}
                  max={MAX_LEVERAGE_CEILING}
                  step={1}
                  value={maxLeverageInput}
                  onChange={(event) => {
                    const raw = event.target.value;
                    setMaxLeverageInput(raw);
                    const n = Math.floor(Number(raw));
                    if (Number.isSafeInteger(n) && n >= MIN_LEVERAGE && n <= MAX_LEVERAGE_CEILING) {
                      setSite({ ...site, maxLeverage: n });
                    }
                  }}
                  className={`${inputClass} font-mono`}
                />
              </label>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-500">Paliers proposés aux clients :</span>
                {marginLeverageOptions(Number(maxLeverageInput) || 1).map((opt) => (
                  <span
                    key={opt}
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] ${
                      opt > 1 ? 'bg-emerald-500/15 text-emerald-200' : 'bg-white/10 text-zinc-300'
                    }`}
                  >
                    {opt}x
                  </span>
                ))}
              </div>
            </fieldset>

            <fieldset className="rounded-xl border border-amber-300/25 p-3">
              <legend className="px-1 text-sm font-medium text-amber-200">NRBTrade Master AI (payant)</legend>
              <p className="mt-1 text-xs text-zinc-400">
                Prédictions de variation par IA (bot trader). Le prix en Ariary est débité du solde MGA de
                l’utilisateur à l’achat. Fournisseur préféré : les autres fournisseurs configurés (variables
                d’environnement du worker : OPENROUTER_API_KEY, GROQ_API_KEY, GEMINI_API_KEY, META_AI_API_KEY) prennent
                le relais automatiquement si le premier est saturé ; sans fournisseur, un signal par indicateurs techniques est servi.
              </p>
              <label className="mt-3 flex items-center gap-3 rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300">
                <input
                  type="checkbox"
                  checked={site.aiEnabled}
                  onChange={(event) => setSite({ ...site, aiEnabled: event.target.checked })}
                  className="h-5 w-5 accent-emerald-500"
                />
                IA activée pour les membres
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="block text-xs text-zinc-400">
                  Prix de l’accès (Ar)
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={site.aiPriceMga}
                    onChange={(event) => setSite({ ...site, aiPriceMga: Number(event.target.value) })}
                    className={`${inputClass} font-mono`}
                  />
                </label>
                <label className="block text-xs text-zinc-400">
                  Durée de l’accès (jours)
                  <input
                    type="number"
                    min={1}
                    max={365}
                    step={1}
                    value={site.aiDurationDays}
                    onChange={(event) => setSite({ ...site, aiDurationDays: Number(event.target.value) })}
                    className={`${inputClass} font-mono`}
                  />
                </label>
                <label className="block text-xs text-zinc-400">
                  Fournisseur IA préféré
                  <select
                    value={site.aiProvider}
                    onChange={(event) =>
                      setSite({ ...site, aiProvider: event.target.value as typeof site.aiProvider })
                    }
                    className={inputClass}
                  >
                    <option value="openrouter">OpenRouter (Nemotron)</option>
                    <option value="groq">Groq</option>
                    <option value="gemini">Gemini</option>
                    <option value="meta">Meta AI</option>
                  </select>
                </label>
              </div>
            </fieldset>

            <fieldset className="rounded-xl border border-emerald-300/25 p-3">
              <legend className="px-1 text-sm font-medium text-emerald-200">Compétition & classement</legend>
              <p className="mt-1 text-xs text-zinc-400">
                Bannière et informations de la compétition affichée sur la page Apprendre (/learn), au-dessus du
                classement public des traders (gain réalisé du bot uniquement, hors trades manuels).
              </p>
              <label className="mt-3 flex items-center gap-3 rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300">
                <input
                  type="checkbox"
                  checked={site.competitionEnabled}
                  onChange={(event) => setSite({ ...site, competitionEnabled: event.target.checked })}
                  className="h-5 w-5 accent-emerald-500"
                />
                Afficher la compétition sur /learn
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-zinc-400">
                  Statut affiché
                  <select
                    value={site.competitionStatus}
                    onChange={(event) =>
                      setSite({ ...site, competitionStatus: event.target.value as CompetitionStatus })
                    }
                    className={inputClass}
                  >
                    <option value="soon">Bientôt disponible</option>
                    <option value="open">Inscriptions ouvertes</option>
                    <option value="live">En cours</option>
                    <option value="ended">Terminée</option>
                  </select>
                </label>
                <label className="block text-xs text-zinc-400">
                  Récompense (texte libre, facultatif)
                  <input
                    value={site.competitionPrize}
                    onChange={(event) => setSite({ ...site, competitionPrize: event.target.value })}
                    maxLength={80}
                    placeholder="Ex. 1 000 000 Ar + badges"
                    className={inputClass}
                  />
                </label>
              </div>
              <label className="mt-3 block text-xs text-zinc-400">
                Titre (120 caractères max)
                <input
                  value={site.competitionTitle}
                  onChange={(event) => setSite({ ...site, competitionTitle: event.target.value })}
                  maxLength={120}
                  placeholder="Grande compétition de trading"
                  className={inputClass}
                />
              </label>
              <label className="mt-3 block text-xs text-zinc-400">
                Description (600 caractères max)
                <textarea
                  rows={3}
                  maxLength={600}
                  value={site.competitionDescription}
                  onChange={(event) => setSite({ ...site, competitionDescription: event.target.value })}
                  className={inputClass}
                  placeholder="Expliquez les règles, le principe et la date de lancement…"
                />
              </label>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-zinc-400">
                  Date de début (facultative)
                  <input
                    type="date"
                    value={site.competitionStartDate}
                    onChange={(event) => setSite({ ...site, competitionStartDate: event.target.value })}
                    className={inputClass}
                  />
                </label>
                <label className="block text-xs text-zinc-400">
                  Date de fin (facultative)
                  <input
                    type="date"
                    value={site.competitionEndDate}
                    onChange={(event) => setSite({ ...site, competitionEndDate: event.target.value })}
                    className={inputClass}
                  />
                </label>
              </div>
            </fieldset>

            <button disabled={busy} className={buttonClass}>
              {busy ? 'Enregistrement…' : 'Enregistrer les réglages du site'}
            </button>
          </form>
        </section>
      )}

      {tab === 'wallet' && settings && (
        <section className="rounded-2xl border border-white/10 bg-[#111317] p-5 sm:p-6">
          <h2 className="text-lg font-semibold text-white">Configuration du portefeuille</h2>
          <p className="mt-1 text-sm text-zinc-400">Les demandes de dépôt restent désactivées tant qu’un numéro marchand n’est pas défini.</p>
          <form onSubmit={saveSettings} className="mt-5 space-y-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <NumberField label="Dépôt minimum (Ar)" value={settings.minDepositAmount} onChange={(value) => setSettings({ ...settings, minDepositAmount: Math.round(value) })} />
              <NumberField label="Dépôt maximum (Ar)" value={settings.maxDepositAmount} onChange={(value) => setSettings({ ...settings, maxDepositAmount: Math.round(value) })} />
              <NumberField label="Retrait minimum (Ar)" value={settings.minWithdrawalAmount} onChange={(value) => setSettings({ ...settings, minWithdrawalAmount: Math.round(value) })} />
              <NumberField label="Frais de retrait (%)" value={settings.withdrawalFeePercent} step="0.01" onChange={(value) => setSettings({ ...settings, withdrawalFeePercent: value })} />
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              {OPERATORS.map((operator) => (
                <fieldset key={operator} className="rounded-xl border border-white/10 p-3">
                  <legend className="px-1 text-sm font-medium text-zinc-200">{OPERATOR_LABELS[operator]}</legend>
                  <label className="mt-1 block text-xs text-zinc-400">Numéro marchand
                    <input type="tel" value={settings.merchants[operator].number} onChange={(event) => setSettings({
                      ...settings,
                      merchants: { ...settings.merchants, [operator]: { ...settings.merchants[operator], number: event.target.value } },
                    })} className={inputClass} />
                  </label>
                  <label className="mt-3 block text-xs text-zinc-400">Nom du marchand
                    <input maxLength={80} value={settings.merchants[operator].name} onChange={(event) => setSettings({
                      ...settings,
                      merchants: { ...settings.merchants, [operator]: { ...settings.merchants[operator], name: event.target.value } },
                    })} className={inputClass} />
                  </label>
                </fieldset>
              ))}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-zinc-200">Adresses de dépôt crypto (portefeuille vendeur : Trust Wallet)</h3>
              <p className="mt-1 text-xs text-zinc-400">
                Configurez l’adresse publique Trust Wallet pour chaque réseau proposé aux clients. Laissez une adresse vide pour désactiver ce réseau.
                Pour les réseaux EVM (Ethereum / BNB Smart Chain), Trust Wallet utilise la même adresse 0x — collez-la dans chaque réseau activé.
              </p>
              <div className="mt-3 grid gap-4 lg:grid-cols-3">
                {CRYPTO_CODES.map((code) => {
                  const current = settings.cryptoDeposits?.[code] ?? { address: '', memo: '', networks: {} };
                  return (
                  <fieldset key={code} className="rounded-xl border border-white/10 p-3">
                    <legend className="px-1 font-mono text-sm font-medium text-zinc-200">{code}</legend>
                    {cryptoNetworksFor(code).map((network) => {
                      const networkConfig = current.networks?.[network.id] ?? { address: '', memo: '' };
                      return (
                        <div key={network.id} className="mt-2 border-t border-white/[0.06] pt-2 first:mt-0 first:border-t-0 first:pt-0">
                          <p className="font-mono text-xs font-medium text-zinc-300">{network.label}</p>
                          <label className="mt-1 block text-xs text-zinc-400">Adresse Trust Wallet ({network.label})
                            <input
                              maxLength={200}
                              spellCheck={false}
                              value={networkConfig.address}
                              onChange={(event) => setSettings({
                                ...settings,
                                cryptoDeposits: {
                                  ...settings.cryptoDeposits,
                                  [code]: {
                                    ...current,
                                    networks: {
                                      ...current.networks,
                                      [network.id]: { ...networkConfig, address: event.target.value },
                                    },
                                  },
                                },
                              })}
                              className={`${inputClass} font-mono`}
                              placeholder="Adresse publique"
                            />
                          </label>
                          <label className="mt-2 block text-xs text-zinc-400">Mémo / tag (optionnel)
                            <input
                              maxLength={100}
                              value={networkConfig.memo}
                              onChange={(event) => setSettings({
                                ...settings,
                                cryptoDeposits: {
                                  ...settings.cryptoDeposits,
                                  [code]: {
                                    ...current,
                                    networks: {
                                      ...current.networks,
                                      [network.id]: { ...networkConfig, memo: event.target.value },
                                    },
                                  },
                                },
                              })}
                              className={`${inputClass} font-mono`}
                            />
                          </label>
                        </div>
                      );
                    })}
                  </fieldset>
                  );
                })}
              </div>
            </div>
            <button disabled={busy} className={buttonClass}>{busy ? 'Enregistrement…' : 'Enregistrer la configuration'}</button>
          </form>
        </section>
      )}

      {rejection && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center">
          <section role="dialog" aria-modal="true" aria-labelledby="reject-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111317] p-5 shadow-2xl">
            <h2 id="reject-title" className="font-semibold text-white">Motif du refus</h2>
            <label className="mt-4 block text-sm text-zinc-300">
              Indiquez la raison pour l’utilisateur
              <textarea required minLength={2} maxLength={500} rows={4} value={reason} onChange={(event) => setReason(event.target.value)} className={inputClass} />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setRejection(null)} className={secondaryButtonClass}>Annuler</button>
              <button disabled={busy || reason.trim().length < 2} onClick={() => review(rejection.id, rejection.action, reason)} className={rejectButtonClass}>Confirmer le refus</button>
            </div>
          </section>
        </div>
      )}

      {payout && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center">
          <section role="dialog" aria-modal="true" aria-labelledby="payout-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111317] p-5 shadow-2xl">
            <h2 id="payout-title" className="font-semibold text-white">Confirmer le paiement crypto</h2>
            <p className="mt-1 text-sm text-zinc-400">
              Envoyez le montant net depuis Trust Wallet à l’adresse indiquée, puis saisissez le hash de la transaction.
            </p>
            {payout.address && (
              <div className="mt-3 space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-zinc-300">
                <p>
                  Montant net :{' '}
                  <span className="font-mono font-semibold text-white">
                    {((payout.netMicro ?? 0) / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 6 })} {payout.currency ?? ''}
                  </span>
                  {payout.network && (
                    <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-zinc-200">{payout.network}</span>
                  )}
                </p>
                <p className="break-all font-mono text-xs">{payout.address}</p>
                {payout.memo && (
                  <p className="text-xs text-amber-200">
                    Inclure le mémo / destination tag : <span className="font-mono">{payout.memo}</span>
                  </p>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <button type="button" onClick={() => void copyText('payout-address', payout.address ?? '')} className={secondaryButtonClass}>
                    {copiedKey === 'payout-address' ? 'Copié ✓' : 'Copier l’adresse'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyText('payout-net', String((payout.netMicro ?? 0) / 1_000_000))}
                    className={secondaryButtonClass}
                  >
                    {copiedKey === 'payout-net' ? 'Copié ✓' : 'Copier le montant net'}
                  </button>
                </div>
              </div>
            )}
            <label className="mt-4 block text-sm text-zinc-300">
              Hash de la transaction
              <input
                required
                minLength={6}
                maxLength={200}
                spellCheck={false}
                value={payout.txHash}
                onChange={(event) => setPayout({ ...payout, txHash: event.target.value })}
                className={`${inputClass} font-mono`}
                placeholder="0x… / txid"
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setPayout(null)} className={secondaryButtonClass}>Annuler</button>
              <button
                disabled={busy || payout.txHash.trim().length < 6}
                onClick={() => void review(payout.id, 'mark_paid', undefined, payout.txHash)}
                className={actionButtonClass}
              >
                Confirmer le paiement
              </button>
            </div>
          </section>
        </div>
      )}

      {confirmDeleteTrade && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center">
          <section role="dialog" aria-modal="true" aria-labelledby="delete-trade-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111317] p-5 shadow-2xl">
            <h2 id="delete-trade-title" className="font-semibold text-white">Supprimer ce trade ?</h2>
            <p className="mt-2 text-sm text-zinc-300">
              Trade {confirmDeleteTrade.side === 'buy' ? 'achat' : 'vente'}{' '}
              <span className="num font-mono">{confirmDeleteTrade.base}/{confirmDeleteTrade.quote}</span> de{' '}
              {confirmDeleteTrade.email} ({confirmDeleteTrade.mode === 'demo' ? 'démo' : 'réel'}) ·{' '}
              {formatMga(confirmDeleteTrade.totalMga, 0)} Ar.
            </p>
            <p className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
              Le trade disparaît définitivement de l’historique. Les soldes et positions actuelles ne sont pas modifiés.
              Pour une position ouverte, utilisez plutôt « Clôturer maintenant ».
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setConfirmDeleteTrade(null)} className={secondaryButtonClass}>Annuler</button>
              <button disabled={busy} onClick={() => void deleteTrade(confirmDeleteTrade)} className={rejectButtonClass}>
                {busy ? 'Suppression…' : 'Supprimer définitivement'}
              </button>
            </div>
          </section>
        </div>
      )}

      {kycRejectUser && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center">
          <section role="dialog" aria-modal="true" aria-labelledby="kyc-reject-title" className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111317] p-5 shadow-2xl">
            <h2 id="kyc-reject-title" className="font-semibold text-white">Refuser la vérification KYC</h2>
            <label className="mt-4 block text-sm text-zinc-300">
              Motif communiqué à l’utilisateur
              <textarea required minLength={2} maxLength={500} rows={4} value={kycRejectNote} onChange={(event) => setKycRejectNote(event.target.value)} className={inputClass} />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setKycRejectUser(null)} className={secondaryButtonClass}>Annuler</button>
              <button
                disabled={busy || kycRejectNote.trim().length < 2}
                onClick={() => void reviewKyc(kycRejectUser, 'reject', kycRejectNote.trim())}
                className={rejectButtonClass}
              >
                Confirmer le refus
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function categoryLabel(code: AnyCurrency): string {
  const labels: Record<string, string> = {
    catAriary: 'Ariary',
    catCrypto: 'Crypto',
    catStocks: 'Action',
    catFutures: 'Future',
    catCommodities: 'Matière première',
    catFunds: 'Fonds',
    catBonds: 'Obligation',
    catEtfs: 'ETF',
    catFiat: 'Devise',
  };
  return labels[assetCategoryKey(code)] ?? 'Actif';
}

const MIN_MGA_PRESETS = [1_000, 2_000, 5_000, 10_000, 25_000, 50_000, 100_000] as const;

function parseWholeMgaInput(raw: string): number | null {
  const cleaned = raw.replace(/[\s\u00A0\u202F_]+/g, '');
  if (!cleaned || !/^\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (
    !Number.isSafeInteger(value) ||
    value < MIN_TRADE_MGA_FLOOR ||
    value > MIN_TRADE_MGA_CEILING
  ) {
    return null;
  }
  return value;
}

function parseBaseUnitsToMicro(raw: string): number | null {
  const cleaned = raw.replace(/[\s\u00A0\u202F_]+/g, '').replace(',', '.');
  if (!cleaned) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0) return null;
  const micro = Math.round(value * 1_000_000);
  if (
    !Number.isSafeInteger(micro) ||
    micro < MIN_BASE_MICRO_FLOOR ||
    micro > MIN_BASE_MICRO_CEILING
  ) {
    return null;
  }
  return micro;
}

function formatBaseUnits(micro: number): string {
  return (micro / 1_000_000).toFixed(6).replace(/\.?0+$/, '');
}

function pairMinMapToInputs(map: Record<string, number>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    out[key] = String(value);
  }
  return out;
}

function NumberField({ label, value, onChange, step = '1' }: { label: string; value: number; onChange: (value: number) => void; step?: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);
  return (
    <label className="block text-sm text-zinc-300">{label}
      <input
        type="text"
        inputMode={step === '1' ? 'numeric' : 'decimal'}
        required
        value={draft}
        onChange={(event) => {
          const raw = event.target.value;
          setDraft(raw);
          const cleaned = raw.replace(/[\s\u00A0\u202F_]+/g, '').replace(',', '.');
          if (!cleaned) return;
          const parsed = Number(cleaned);
          if (Number.isFinite(parsed) && parsed >= 0) onChange(parsed);
        }}
        className={`${inputClass} font-mono`}
      />
    </label>
  );
}

function Feedback({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error && <p role="alert" className="rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-sm text-rose-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-200">{notice}</p>}
    </>
  );
}

const inputClass = 'mt-1.5 min-h-11 w-full rounded-lg border border-white/10 bg-[#090a0c] px-3 py-2 text-base text-white outline-none focus:border-white/30';
const buttonClass = 'min-h-11 w-full rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-[#090a0c] hover:bg-zinc-200 disabled:opacity-50';
const secondaryButtonClass = 'min-h-11 rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm font-medium text-white hover:bg-white/10 disabled:opacity-50';
const actionButtonClass = 'min-h-10 rounded-lg bg-emerald-500/15 px-3 py-2 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50';
const rejectButtonClass = 'min-h-10 rounded-lg bg-rose-500/15 px-3 py-2 text-sm font-medium text-rose-200 hover:bg-rose-500/25 disabled:opacity-50';
const statusClass: Record<AdminRequest['status'], string> = {
  pending: 'bg-amber-500/10 text-amber-200',
  approved: 'bg-sky-500/10 text-sky-200',
  rejected: 'bg-rose-500/10 text-rose-200',
  paid: 'bg-emerald-500/10 text-emerald-200',
};
