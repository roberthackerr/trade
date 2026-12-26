'use client';

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { API_BASE_PATH, CRYPTO_ASSETS, formatNumber, type AssetCode } from '../lib/fx';
import {
  WALLET_CURRENCIES,
  currencyMeta,
  fromMga,
  mgaRateOf,
  pairRate,
  type AnyCurrency,
} from '../lib/pairs';
import { useMarket } from '../contexts/MarketContext';
import { durationShortLabel, type SiteSettings } from '../lib/site-shared';
import QRCode from 'qrcode';
import visaLogo from '../assets/payments/visa.svg';
import mastercardLogo from '../assets/payments/mastercard.svg';
import googlePayLogo from '../assets/payments/googlepay.svg';
import applePayLogo from '../assets/payments/applepay.svg';
import paypalLogo from '../assets/payments/paypal.svg';
import bitcoinLogo from '../assets/payments/bitcoin.svg';
import bitcoinPhoto from '../assets/images/bitcoin.jpg';
import {
  calculateWithdrawalFee,
  CRYPTO_CODES,
  cryptoDepositNetworkConfig,
  cryptoNetworkById,
  cryptoNetworksFor,
  cryptoDecimals,
  cryptoMinWithdrawalMicro,
  detectCryptoNetworks,
  isCryptoWalletCode,
  isValidCryptoAddressForNetwork,
  OPERATOR_LABELS,
  type CryptoNetworkId,
  type CryptoSavedAddress,
  type CryptoWalletCode,
  type MobileMoneyOperator,
  type WalletSettings,
} from '../lib/wallet-shared';

type WalletUser = { id: string; email: string; name: string };
type WalletRequest = {
  id: string;
  kind: 'deposit' | 'withdrawal';
  amount: number;
  amount_micro?: number | null;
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

const OPERATORS = Object.keys(OPERATOR_LABELS) as MobileMoneyOperator[];

const PAYMENT_BRANDS = [
  { id: 'visa', label: 'Visa', src: visaLogo.src },
  { id: 'mastercard', label: 'Mastercard', src: mastercardLogo.src },
  { id: 'googlepay', label: 'Google Pay', src: googlePayLogo.src },
  { id: 'applepay', label: 'Apple Pay', src: applePayLogo.src },
  { id: 'paypal', label: 'PayPal', src: paypalLogo.src },
];

function formatCountdown(totalSec: number, language: 'mg' | 'fr' | 'en'): string {
  if (totalSec <= 0) return '00:00';
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3_600);
  const minutes = Math.floor((totalSec % 3_600) / 60);
  const seconds = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) {
    const dayUnit = language === 'en' ? 'd' : language === 'mg' ? 'and' : 'j';
    return `${days}${dayUnit} ${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  if (hours > 0) return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

async function readJson<T>(response: Response): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  const raw = await response.text();
  let data: (T & { error?: string }) | null = null;
  if (contentType.includes('application/json') && raw) {
    try {
      data = JSON.parse(raw) as T & { error?: string };
    } catch {
      /* Use the readable fallback below. */
    }
  }
  if (!data) {
    const message = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180);
    throw new Error(message || `Réponse serveur invalide (${response.status}). Réessayez.`);
  }
  if (!response.ok) throw new Error(data.error ?? `Erreur HTTP ${response.status}`);
  return data;
}

type HoldingView = {
  currency: AnyCurrency;
  amount: number;
  avgRateMga: number | null;
};
type TradeView = {
  id: string;
  base: AnyCurrency;
  quote: AnyCurrency;
  side: 'buy' | 'sell';
  amount: number;
  quoteAmount: number;
  rate: number;
  totalMga: number;
  createdAt: number;
  expiresAt?: number | null;
  expiryStatus?: 'open' | 'closed' | 'cancelled' | null;
  closedAt?: number | null;
  closeRate?: number | null;
};

type LeveragePositionView = {
  id: string;
  base: AnyCurrency;
  quote: AnyCurrency;
  side?: 'long' | 'short';
  amount: number;
  entryRate: number;
  notionalQuote: number;
  marginQuote: number;
  leverage: number;
  totalMga: number;
  openedAt: number;
  expiresAt: number | null;
  status: 'open' | 'closed' | 'liquidated' | 'cancelled';
  closedAt: number | null;
  closeRate: number | null;
  closeReason: string | null;
};

type DemoState = {
  initialBalance?: number;
  balance: number;
  balances?: Record<string, number>;
  holdings?: HoldingView[];
  trades?: TradeView[];
};

export default function WalletPanel() {
  const { t, tf, language } = useLanguage();
  const [user, setUser] = useState<WalletUser | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [requests, setRequests] = useState<WalletRequest[]>([]);
  const [holdings, setHoldings] = useState<HoldingView[]>([]);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [trades, setTrades] = useState<TradeView[]>([]);
  const [leveragePositions, setLeveragePositions] = useState<LeveragePositionView[]>([]);
  const [closingPositionId, setClosingPositionId] = useState<string | null>(null);
  const [closingTimedId, setClosingTimedId] = useState<string | null>(null);
  const [hideBalance, setHideBalance] = useState(false);
  const { quotes, walletCurrency, setWalletCurrency } = useMarket();
  const [settings, setSettings] = useState<WalletSettings | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [demo, setDemo] = useState<DemoState | null>(null);
  const [site, setSite] = useState<SiteSettings | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const expiryTriggeredRef = useRef<Set<string>>(new Set());
  const cryptoDepositTouchedRef = useRef(false);
  const [modal, setModal] = useState<'deposit' | 'withdraw' | null>(null);
  const [depositAmount, setDepositAmount] = useState('');
  const [depositOperator, setDepositOperator] = useState<MobileMoneyOperator>('mvola');
  const [depositReference, setDepositReference] = useState('');
  const [depositMethod, setDepositMethod] = useState<'mobile' | 'crypto' | 'card' | null>(null);
  const [cryptoAsset, setCryptoAsset] = useState('USD');
  const [cryptoDepositNetworkId, setCryptoDepositNetworkId] = useState<CryptoNetworkId>('trc20');
  const [cryptoDepositConfirmed, setCryptoDepositConfirmed] = useState(false);
  const [cryptoQrUrl, setCryptoQrUrl] = useState('');
  const [showLargeQr, setShowLargeQr] = useState(false);
  const [cryptoAmount, setCryptoAmount] = useState('');
  const [cryptoReference, setCryptoReference] = useState('');
  const [withdrawalAmount, setWithdrawalAmount] = useState('');
  const [withdrawalOperator, setWithdrawalOperator] = useState<MobileMoneyOperator>('mvola');
  const [withdrawMethod, setWithdrawMethod] = useState<'mobile' | 'crypto' | 'bank' | 'paypal' | null>(null);
  const [cryptoWithdrawAsset, setCryptoWithdrawAsset] = useState<CryptoWalletCode>('USD');
  const [cryptoWithdrawNetworkId, setCryptoWithdrawNetworkId] = useState<CryptoNetworkId>('trc20');
  const [cryptoWithdrawAmount, setCryptoWithdrawAmount] = useState('');
  const [cryptoAddress, setCryptoAddress] = useState('');
  const [cryptoMemo, setCryptoMemo] = useState('');
  const [cryptoSavedAddresses, setCryptoSavedAddresses] = useState<CryptoSavedAddress[]>([]);
  const [cryptoSavedAddressId, setCryptoSavedAddressId] = useState('');
  const [cryptoAddressLabel, setCryptoAddressLabel] = useState('');
  const [phone, setPhone] = useState('');
  const [accountName, setAccountName] = useState('');
  const [busy, setBusy] = useState(false);
  const [convertingCurrency, setConvertingCurrency] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [authError, setAuthError] = useState('');
  const [bootAttempt, setBootAttempt] = useState(0);

  const loadWallet = useCallback(async () => {
    const response = await fetch(`${API_BASE_PATH}/api/wallet`, { cache: 'no-store' });
    const data = await readJson<{
      user: WalletUser;
      balance: number;
      balances?: Record<string, number>;
      holdings?: HoldingView[];
      trades?: TradeView[];
      leveragePositions?: LeveragePositionView[];
      requests: WalletRequest[];
      cryptoAddresses?: CryptoSavedAddress[];
      settings: WalletSettings;
      demoMode?: boolean;
      demo?: DemoState | null;
      site?: SiteSettings;
    }>(response);
    setDemoMode(data.demoMode === true);
    setDemo(data.demo ?? null);
    if (data.site) setSite(data.site);
    setUser(data.user);
    setBalance(data.balance);
    const nextBalances: Record<string, number> = { ...(data.balances ?? {}) };
    if (typeof nextBalances.MGA !== 'number') nextBalances.MGA = data.balance;
    for (const h of data.holdings ?? []) {
      if (typeof nextBalances[h.currency] !== 'number') nextBalances[h.currency] = h.amount;
    }
    setBalances(nextBalances);
    setHoldings(data.holdings ?? []);
    setTrades(data.trades ?? []);
    setLeveragePositions(data.leveragePositions ?? []);
    setRequests(data.requests);
    setCryptoSavedAddresses(data.cryptoAddresses ?? []);
    setSettings(data.settings);
  }, []);

  useEffect(() => {
    let active = true;
    let retryTimer: number | undefined;
    const boot = async (attempt = 0) => {
      try {
        const response = await fetch(`${API_BASE_PATH}/api/auth/me`, { cache: 'no-store' });
        if (!active) return;
        if (response.status === 401) {
          setUser(null);
          setAuthError('');
          setLoaded(true);
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as { user: WalletUser | null };
        if (!active) return;
        if (data.user) {
          await loadWallet();
          if (!active) return;
          setAuthError('');
          setUser(data.user);
        } else {
          setUser(null);
        }
        setLoaded(true);
      } catch (cause) {
        if (!active) return;
        if (attempt < 3) {
          retryTimer = window.setTimeout(() => void boot(attempt + 1), Math.min(5000, 1200 * (attempt + 1)));
          return;
        }
        // Only after repeated failures show a retry panel — never the
        // signed-out/login screen for a transient server error.
        setError('');
        setAuthError(cause instanceof Error ? cause.message : 'Impossible de charger le compte.');
        setLoaded(true);
      }
    };
    void boot();
    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [loadWallet, bootAttempt]);

  // Refresh the portfolio when coming back from another tab or after toggling
  // demo mode elsewhere, so balances never look stale or zeroed.
  useEffect(() => {
    if (!user) return;
    const reload = () => {
      void loadWallet().catch(() => {
        // Keep the last known portfolio if the refresh fails.
      });
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) reload();
    };
    const onDemoChange = () => reload();
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('arx-demo-mode-changed', onDemoChange);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('arx-demo-mode-changed', onDemoChange);
    };
  }, [user, loadWallet]);

  // Open timed positions for the active portfolio (real or demo).
  const openTimed = useMemo(() => {
    const sourceTrades = demoMode && demo ? demo.trades ?? [] : trades;
    const sourceBalances: Record<string, number> =
      demoMode && demo
        ? { ...(demo.balances ?? {}), MGA: demo.balance ?? demo.balances?.MGA ?? 0 }
        : balances;
    return sourceTrades
      .filter(
        (trade) =>
          trade.side === 'buy' &&
          trade.expiryStatus === 'open' &&
          !!trade.expiresAt &&
          (sourceBalances[trade.base] ?? 0) > 0,
      )
      .sort((a, b) => (a.expiresAt ?? 0) - (b.expiresAt ?? 0));
  }, [trades, demoMode, demo, balances]);
  const openLeveragePositions = useMemo(
    () => leveragePositions.filter((pos) => pos.status === 'open'),
    [leveragePositions],
  );
  const hasOpenTimed = openTimed.length > 0 || openLeveragePositions.length > 0;

  // Poll faster and tick every second while timed positions are open.
  useEffect(() => {
    if (!user) return;
    const reload = () => {
      if (document.visibilityState === 'visible') {
        void loadWallet().catch(() => {
          // Keep the last known portfolio on a transient failure.
        });
      }
    };
    const poll = window.setInterval(reload, hasOpenTimed ? 4000 : 15000);
    return () => window.clearInterval(poll);
  }, [user, loadWallet, hasOpenTimed]);

  useEffect(() => {
    if (!hasOpenTimed) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const id = window.setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [hasOpenTimed]);

  useEffect(() => {
    if (!hasOpenTimed) return;
    let scheduled = false;
    for (const position of openTimed) {
      if (
        position.expiresAt &&
        nowSec >= position.expiresAt &&
        !expiryTriggeredRef.current.has(position.id)
      ) {
        expiryTriggeredRef.current.add(position.id);
        scheduled = true;
      }
    }
    if (!scheduled) return;
    const id = window.setTimeout(() => {
      void loadWallet().catch(() => {
        // Retried by the 4s poll.
      });
    }, 700);
    return () => window.clearTimeout(id);
  }, [openTimed, nowSec, hasOpenTimed, loadWallet]);

  const selectedMerchant = settings?.merchants[depositOperator];
  const cryptoTargetCode: CryptoWalletCode = isCryptoWalletCode(cryptoAsset) ? cryptoAsset : 'USD';
  const cryptoDepositConfig = settings?.cryptoDeposits?.[cryptoTargetCode];
  const cryptoDepositNetworks = useMemo(
    () => cryptoNetworksFor(cryptoTargetCode),
    [cryptoTargetCode],
  );
  const cryptoDepositNetwork =
    cryptoNetworkById(cryptoTargetCode, cryptoDepositNetworkId) ?? cryptoDepositNetworks[0];
  const selectedDepositConfig = cryptoDepositNetworkConfig(
    cryptoTargetCode,
    cryptoDepositConfig,
    cryptoDepositNetwork,
  );

  // Keep the selected deposit network valid for the chosen asset: prefer the
  // first network with a configured Trust Wallet address, else the default.
  // Also upgrade once settings arrive if the default network has no address,
  // unless the user already picked a network manually.
  useEffect(() => {
    const current = cryptoNetworkById(cryptoTargetCode, cryptoDepositNetworkId);
    const isConfigured = (network: (typeof cryptoDepositNetworks)[number]) =>
      cryptoDepositNetworkConfig(cryptoTargetCode, cryptoDepositConfig, network)
        .address.trim().length > 0;
    if (!current) {
      const preferred = cryptoDepositNetworks.find(isConfigured) ?? cryptoDepositNetworks[0];
      setCryptoDepositNetworkId(preferred.id);
      return;
    }
    if (cryptoDepositTouchedRef.current || isConfigured(current)) return;
    const preferred = cryptoDepositNetworks.find(isConfigured);
    if (preferred && preferred.id !== current.id) {
      setCryptoDepositNetworkId(preferred.id);
    }
  }, [cryptoTargetCode, cryptoDepositNetworkId, cryptoDepositConfig, cryptoDepositNetworks]);

  // QR code of the seller (Trust Wallet) deposit address, generated locally
  // so the user can scan it instead of copying a long address by hand.
  useEffect(() => {
    let active = true;
    const address = selectedDepositConfig.address.trim();
    if (!address || modal !== 'deposit' || depositMethod !== 'crypto') {
      setCryptoQrUrl('');
      return;
    }
    QRCode.toDataURL(address, { width: 512, margin: 2 })
      .then((url) => {
        if (active) setCryptoQrUrl(url);
      })
      .catch(() => {
        if (active) setCryptoQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [selectedDepositConfig.address, modal, depositMethod]);
  const depositOperators = useMemo(() => {
    if (!settings) return OPERATORS;
    const configured = OPERATORS.filter(
      (operator) => settings.merchants[operator].number.trim().length > 0,
    );
    return configured.length > 0 ? configured : OPERATORS;
  }, [settings]);

  // Only offer deposit operators that actually have a merchant number
  // configured; otherwise the default selection (MVola) fails with a 503.
  useEffect(() => {
    if (!settings) return;
    if (!depositOperators.includes(depositOperator)) {
      setDepositOperator(depositOperators[0]);
    }
  }, [settings, depositOperators, depositOperator]);

  const withdrawalFee = useMemo(() => {
    const amount = Number(withdrawalAmount);
    if (!settings || !Number.isSafeInteger(amount) || amount <= 0) return 0;
    return calculateWithdrawalFee(amount, settings.withdrawalFeePercent);
  }, [settings, withdrawalAmount]);

  const cryptoWithdrawNetworks = cryptoNetworksFor(cryptoWithdrawAsset);
  const cryptoWithdrawNetwork =
    cryptoNetworkById(cryptoWithdrawAsset, cryptoWithdrawNetworkId) ?? cryptoWithdrawNetworks[0];
  const cryptoDetectedNetworks = useMemo(
    () => detectCryptoNetworks(cryptoWithdrawAsset, cryptoAddress),
    [cryptoWithdrawAsset, cryptoAddress],
  );
  const cryptoSavedForSelection = useMemo(
    () =>
      cryptoSavedAddresses.filter(
        (entry) =>
          entry.currency === cryptoWithdrawAsset &&
          entry.network_id === cryptoWithdrawNetwork.id,
      ),
    [cryptoSavedAddresses, cryptoWithdrawAsset, cryptoWithdrawNetwork.id],
  );
  const cryptoWithdrawDecimals = cryptoDecimals(cryptoWithdrawAsset);
  const cryptoWithdrawAmountMicro = useMemo(() => {
    const value = Number(cryptoWithdrawAmount.replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) return 0;
    const micro = Math.round(value * 1_000_000);
    return Number.isSafeInteger(micro) && micro > 0 ? micro : 0;
  }, [cryptoWithdrawAmount]);
  const cryptoWithdrawFeeMicro = useMemo(() => {
    if (!settings || cryptoWithdrawAmountMicro <= 0) return 0;
    return calculateWithdrawalFee(cryptoWithdrawAmountMicro, settings.withdrawalFeePercent);
  }, [settings, cryptoWithdrawAmountMicro]);
  const cryptoWithdrawNetMicro = Math.max(0, cryptoWithdrawAmountMicro - cryptoWithdrawFeeMicro);
  const cryptoAddressValid = isValidCryptoAddressForNetwork(cryptoWithdrawNetwork, cryptoAddress);

  function openDeposit() {
    setError('');
    setNotice('');
    setDepositMethod(null);
    setCryptoDepositConfirmed(false);
    setShowLargeQr(false);
    cryptoDepositTouchedRef.current = false;
    setModal('deposit');
  }

  function openWithdraw() {
    setError('');
    setNotice('');
    setWithdrawMethod(null);
    const firstWithBalance = CRYPTO_CODES.find((code) => (balances[code] ?? 0) > 0);
    const nextAsset = firstWithBalance ?? 'USD';
    setCryptoWithdrawAsset(nextAsset);
    setCryptoWithdrawNetworkId(cryptoNetworksFor(nextAsset)[0].id);
    setCryptoWithdrawAmount('');
    setCryptoAddress('');
    setCryptoMemo('');
    setCryptoSavedAddressId('');
    setCryptoAddressLabel('');
    setModal('withdraw');
  }

  function closeModal() {
    setModal(null);
    setDepositMethod(null);
    setShowLargeQr(false);
  }

  // Close the popup with Escape and lock background scrolling while open.
  useEffect(() => {
    if (!modal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setModal(null);
        setDepositMethod(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [modal]);

  async function submitRequest(
    event: FormEvent<HTMLFormElement>,
    endpoint: 'deposits' | 'withdrawals',
    body: Record<string, string>
  ) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/wallet/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, amount: Number(body.amount) }),
      });
      const data = await readJson<{ message: string }>(response);
      setNotice(data.message);
      if (endpoint === 'deposits') {
        setDepositAmount('');
        setDepositReference('');
      } else {
        setWithdrawalAmount('');
        setPhone('');
        setAccountName('');
      }
      closeModal();
      await loadWallet();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La demande n’a pas pu être enregistrée.');
    } finally {
      setBusy(false);
    }
  }

  async function submitCryptoDeposit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/wallet/deposits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'crypto',
          currency: cryptoAsset,
          networkId: cryptoDepositNetwork.id,
          amount: Number(cryptoAmount.replace(',', '.')),
          reference: cryptoReference.trim(),
        }),
      });
      const data = await readJson<{ message: string }>(response);
      setNotice(data.message);
      setCryptoAmount('');
      setCryptoReference('');
      setCryptoDepositConfirmed(false);
      closeModal();
      await loadWallet();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'La demande n’a pas pu être enregistrée.');
    } finally {
      setBusy(false);
    }
  }

  async function submitCryptoWithdrawal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/wallet/withdrawals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'crypto',
          currency: cryptoWithdrawAsset,
          networkId: cryptoWithdrawNetwork.id,
          amount: Number(cryptoWithdrawAmount.replace(',', '.')),
          address: cryptoAddress.trim(),
          memo: cryptoMemo.trim(),
        }),
      });
      const data = await readJson<{ message: string }>(response);
      setNotice(data.message);
      setCryptoWithdrawAmount('');
      setCryptoAddress('');
      setCryptoMemo('');
      closeModal();
      await loadWallet();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Le retrait n’a pas pu être enregistré.');
    } finally {
      setBusy(false);
    }
  }

  function handleCryptoAddressChange(value: string) {
    setCryptoAddress(value);
    setCryptoSavedAddressId('');
    // Auto-select the network when the pasted address matches exactly one
    // network of this asset (for example a Tron `T...` address). EVM
    // addresses match several networks, so the manual choice is kept.
    const detected = detectCryptoNetworks(cryptoWithdrawAsset, value);
    if (detected.length === 1 && detected[0].id !== cryptoWithdrawNetwork.id) {
      setCryptoWithdrawNetworkId(detected[0].id);
      setCryptoMemo('');
    }
  }

  function selectSavedCryptoAddress(id: string) {
    setCryptoSavedAddressId(id);
    const entry = cryptoSavedAddresses.find((item) => item.id === id);
    if (!entry) return;
    const code = isCryptoWalletCode(entry.currency) ? entry.currency : cryptoWithdrawAsset;
    const network = cryptoNetworkById(code, entry.network_id);
    setCryptoWithdrawAsset(code);
    if (network) setCryptoWithdrawNetworkId(network.id);
    setCryptoAddress(entry.address);
    setCryptoMemo(entry.memo ?? '');
  }

  async function saveCurrentCryptoAddress() {
    if (!cryptoAddressValid || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/wallet/crypto-addresses`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: cryptoAddressLabel.trim(),
          currency: cryptoWithdrawAsset,
          networkId: cryptoWithdrawNetwork.id,
          address: cryptoAddress.trim(),
          memo: cryptoMemo.trim(),
        }),
      });
      const data = await readJson<{ address: CryptoSavedAddress }>(response);
      setCryptoSavedAddresses((current) => [
        data.address,
        ...current.filter((entry) => entry.id !== data.address.id),
      ]);
      setCryptoSavedAddressId(data.address.id);
      setCryptoAddressLabel('');
      setNotice(t('cryptoSavedAddressDone'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'L’adresse n’a pas pu être enregistrée.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteSavedCryptoAddress(id: string) {
    if (!id || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(
        `${API_BASE_PATH}/api/wallet/crypto-addresses?id=${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );
      await readJson<{ success: boolean }>(response);
      setCryptoSavedAddresses((current) => current.filter((entry) => entry.id !== id));
      if (cryptoSavedAddressId === id) setCryptoSavedAddressId('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'L’adresse n’a pas pu être supprimée.');
    } finally {
      setBusy(false);
    }
  }

  async function convertToWalletCurrency(currency: AnyCurrency) {
    if (convertingCurrency || busy) return;
    const target = walletCurrency;
    if (target === currency) return;
    setConvertingCurrency(currency);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/wallet/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currency, toCurrency: target }),
      });
      const data = await readJson<{
        converted: boolean;
        currency: string;
        fromCurrency?: string;
        toCurrency?: string;
        mga: number;
        toAmount?: number;
        balances?: Record<string, number>;
        holdings?: HoldingView[];
      }>(response);
      await loadWallet();
      const received = data.toAmount ?? data.mga;
      const receivedCode = data.toCurrency ?? target;
      const receivedDecimals =
        receivedCode === 'MGA'
          ? 0
          : Math.abs(received) >= 1000
            ? 0
            : Math.abs(received) >= 1
              ? 2
              : 6;
      setNotice(
        `✓ +${formatNumber(received, receivedDecimals, language)} ${receivedCode}`,
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : `Conversion ${currency} → ${target} impossible.`,
      );
    } finally {
      setConvertingCurrency(null);
    }
  }

  async function closeLeverage(positionId: string) {
    if (closingPositionId || busy) return;
    setClosingPositionId(positionId);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close_leverage', positionId }),
      });
      const data = await readJson<{
        trade: { liquidated?: boolean; base: string; quote: string; quoteAmount: number };
        converted?: boolean;
        convertedCurrency?: string | null;
        convertedAmount?: number;
        conversionError?: string | null;
      }>(response);
      await loadWallet();
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
      const settled = data.convertedAmount && data.convertedCurrency
        ? `+${formatNumber(data.convertedAmount, data.convertedCurrency === 'MGA' ? 0 : 2, language)} ${data.convertedCurrency}`
        : `+${formatNumber(data.trade.quoteAmount, data.trade.quote === 'MGA' ? 0 : 2, language)} ${data.trade.quote}`;
      setNotice(
        data.trade.liquidated
          ? `Position ${data.trade.base}/${data.trade.quote} liquidée.`
          : `Position ${data.trade.base}/${data.trade.quote} clôturée · ${settled}`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Clôture impossible.');
    } finally {
      setClosingPositionId(null);
    }
  }

  async function cancelTimedPosition(tradeId: string) {
    if (closingTimedId || busy) return;
    setClosingTimedId(tradeId);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/trade`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'close_trade', positionId: tradeId }),
      });
      const data = await readJson<{
        trade?: { base: string; quote: string; quoteAmount?: number };
      }>(response);
      await loadWallet();
      window.dispatchEvent(new CustomEvent('arx-notifications-refresh'));
      const trade = data.trade;
      setNotice(
        trade?.base && trade?.quote
          ? `${t('positionCancelled')} · ${trade.base}/${trade.quote}`
          : t('positionCancelled'),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Annulation impossible.');
    } finally {
      setClosingTimedId(null);
    }
  }

  async function signOut() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/auth/logout`, { method: 'POST' });
      await readJson(response);
      setUser(null);
      setBalance(null);
      setRequests([]);
      setBalances({});
      setHoldings([]);
      setTrades([]);
      setLeveragePositions([]);
      setSettings(null);
      setDemoMode(false);
      setDemo(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Déconnexion impossible.');
    } finally {
      setBusy(false);
    }
  }

  async function copyValue(value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard access can be blocked; the value stays visible.
    }
  }

  async function copyMerchant() {
    await copyValue(selectedMerchant?.number ?? '');
  }

  if (!loaded) {
    return (
      <div className="space-y-4">
        <div className="h-56 w-full animate-pulse rounded-3xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]" />
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="h-24 animate-pulse rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]" />
          <div className="h-24 animate-pulse rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]" />
          <div className="h-24 animate-pulse rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]" />
        </div>
      </div>
    );
  }

  if (!user && authError) {
    return (
      <section className="panel panel-pad mx-auto max-w-lg text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5M12 7v5l3 2" />
          </svg>
        </span>
        <h2 className="mt-4 text-xl font-semibold text-[color:var(--text-primary)]">{t('retry')}</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[color:var(--text-secondary)]">
          {t('retryHint')}
        </p>
        <button
          type="button"
          className="btn btn-primary mt-6"
          onClick={() => {
            setAuthError('');
            setLoaded(false);
            setBootAttempt((n) => n + 1);
          }}
        >
          {t('retry')}
        </button>
      </section>
    );
  }

  if (!user) {
    return (
      <section className="panel panel-pad mx-auto max-w-lg text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.7">
            <rect x="3" y="6" width="18" height="13" rx="3" />
            <path d="M3 10h18M16 14.5h2" strokeLinecap="round" />
          </svg>
        </span>
        <h2 className="mt-4 text-xl font-semibold text-[color:var(--text-primary)]">{t('wLoginTitle')}</h2>
        <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[color:var(--text-secondary)]">
          {t('wLoginBody')}
        </p>
        <a href="/login?next=%2Fwallet" className="btn btn-primary mt-6 no-underline">
          {t('wLoginCta')}
        </a>
        <p className="mt-4 text-[11px] text-[color:var(--text-muted)]">{t('authNote')}</p>
      </section>
    );
  }

  // In demo mode the wallet shows the isolated virtual portfolio; the real
  // balance stays visible as a reference line so nothing is ambiguous.
  const inDemo = demoMode && !!demo;
  const displayBalances: Record<string, number> = inDemo
    ? { ...(demo?.balances ?? {}), MGA: demo?.balance ?? demo?.balances?.MGA ?? 0 }
    : balances;
  const displayHoldings = inDemo ? demo?.holdings ?? [] : holdings;

  // Display currency: the user's chosen wallet currency (MGA by default).
  // Every amount in the wallet is presented in it; underlying balances stay
  // intact and the wallet-currency holding counts as available cash.
  const walletRateMga = mgaRateOf(quotes, walletCurrency);
  const displayCode: AnyCurrency =
    walletCurrency === 'MGA' || walletRateMga > 0 ? walletCurrency : 'MGA';
  const valueInMga = (
    currency: AnyCurrency,
    qty: number,
    avgRateMga: number | null,
  ): number => {
    if (currency === 'MGA') return qty;
    const q = quotes?.[currency as AssetCode];
    const rate = q?.bidMga ?? q?.rateMga ?? avgRateMga ?? 0;
    return qty * rate;
  };

  const mgaBalance = inDemo
    ? demo?.balance ?? displayBalances.MGA ?? 0
    : balances.MGA ?? balance ?? 0;
  const holdingsValueMga = displayHoldings.reduce(
    (sum, h) =>
      sum +
      valueInMga(
        h.currency,
        displayBalances[h.currency] ?? h.amount,
        h.avgRateMga,
      ),
    0,
  );
  const displayWalletCashHoldingMga = displayHoldings.reduce((sum, h) => {
    if (h.currency !== displayCode || displayCode === 'MGA') return sum;
    return (
      sum +
      valueInMga(h.currency, displayBalances[h.currency] ?? h.amount, h.avgRateMga)
    );
  }, 0);
  const totalValueMga = mgaBalance + holdingsValueMga;

  // Real wallet figures (always shown clearly, even while demo mode is on).
  const realMgaBalance = balances.MGA ?? balance ?? 0;
  const realHoldingsValueMga = holdings.reduce(
    (sum, h) =>
      sum + valueInMga(h.currency, balances[h.currency] ?? h.amount, h.avgRateMga),
    0,
  );
  const realWalletCashHoldingMga = holdings.reduce((sum, h) => {
    if (h.currency !== displayCode || displayCode === 'MGA') return sum;
    return sum + valueInMga(h.currency, balances[h.currency] ?? h.amount, h.avgRateMga);
  }, 0);
  // Available cash = MGA account + balance held in the chosen wallet currency;
  // invested assets = everything else (crypto, metals, other currencies).
  const realCashMga = realMgaBalance + realWalletCashHoldingMga;
  const realInvestedMga = Math.max(0, realHoldingsValueMga - realWalletCashHoldingMga);
  const pendingWithdrawalMga = requests
    .filter((r) => r.kind === 'withdrawal' && (r.status === 'pending' || r.status === 'approved'))
    .reduce((sum, r) => {
      if (r.operator === 'crypto') {
        const qty = (r.amount_micro ?? 0) / 1_000_000;
        const quote = quotes?.[r.currency as AssetCode];
        return sum + qty * (quote?.bidMga ?? quote?.rateMga ?? 0);
      }
      return sum + r.amount;
    }, 0);

  // Withdrawals auto-convert other assets on the backend. Mirror that here so
  // balances shown and validated include every available (unlocked) holding.
  const lockedByCode: Record<string, number> = {};
  for (const trade of trades) {
    if (
      trade.side === 'buy' &&
      trade.expiresAt &&
      trade.expiryStatus === 'open'
    ) {
      lockedByCode[trade.base] = (lockedByCode[trade.base] ?? 0) + trade.amount;
    }
  }
  const availableByCode: Record<string, number> = {};
  availableByCode.MGA = Math.max(0, realMgaBalance - (lockedByCode.MGA ?? 0));
  for (const holding of holdings) {
    const qty = balances[holding.currency] ?? holding.amount;
    availableByCode[holding.currency] = Math.max(0, qty - (lockedByCode[holding.currency] ?? 0));
  }
  const withdrawableIn = (target: AnyCurrency): number => {
    let total = 0;
    for (const [code, qty] of Object.entries(availableByCode)) {
      if (!(qty > 0)) continue;
      if (code === target) {
        total += qty;
        continue;
      }
      const pair = pairRate(quotes, code as AnyCurrency, target);
      if (pair && pair.bid > 0) total += qty * pair.bid;
    }
    return total;
  };
  const mobileWithdrawable = withdrawableIn('MGA');
  const cryptoWithdrawAvailable = withdrawableIn(cryptoWithdrawAsset);

  const showArEquivalent = displayCode !== 'MGA';
  const fmtDisplayAmount = (amountMga: number): string => {
    const v = fromMga(amountMga, quotes, displayCode);
    const decimals =
      displayCode === 'MGA'
        ? 0
        : Math.abs(v) >= 1000
          ? 0
          : Math.abs(v) >= 1
            ? 2
            : 6;
    return formatNumber(v, decimals, language);
  };
  const depositsEnabled = site?.depositsEnabled !== false;
  const withdrawalsEnabled = site?.withdrawalsEnabled !== false;

  function openPositionLive(trade: TradeView) {
    const q = quotes?.[trade.base as AssetCode];
    const baseBidMga = q?.bidMga ?? q?.rateMga ?? 0;
    const valueMga = trade.amount * baseBidMga;
    const pnlMga = valueMga - trade.totalMga;
    const pnlPct = trade.totalMga > 0 ? (pnlMga / trade.totalMga) * 100 : 0;
    const remaining = trade.expiresAt ? Math.max(0, trade.expiresAt - nowSec) : 0;
    const totalSec = trade.expiresAt ? Math.max(1, trade.expiresAt - trade.createdAt) : 1;
    const progress = Math.max(0, Math.min(100, (remaining / totalSec) * 100));
    return { valueMga, pnlMga, pnlPct, remaining, progress };
  }

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const maxLeverage = Math.max(1, site?.maxLeverage ?? 1);
  const maskedBalance = '••••••';

  return (
    <div className="space-y-5">
      {/* Top hero: Virtual Card money showcase + quick actions */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-stretch">
        <section
          aria-label={inDemo ? t('demoVirtualBalance') : t('wTotalBalance')}
          className="wallet-balance-card relative flex min-h-[248px] flex-col justify-between overflow-hidden rounded-3xl border border-white/15 p-6 text-white shadow-2xl sm:p-7"
          style={{
            background: inDemo
              ? 'radial-gradient(120% 100% at 90% 0%, rgba(245,158,11,0.34), transparent 52%), radial-gradient(90% 90% at 0% 100%, rgba(217,119,6,0.22), transparent 55%), linear-gradient(135deg, #1b160c 0%, #101319 52%, #1d160b 100%)'
              : 'radial-gradient(120% 100% at 92% 0%, rgba(52,211,153,0.36), transparent 52%), radial-gradient(90% 90% at 0% 100%, rgba(59,130,246,0.24), transparent 58%), linear-gradient(135deg, #0b1917 0%, #0d1522 50%, #091d1b 100%)',
          }}
        >
          <img src={bitcoinPhoto.src} alt="" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-25 mix-blend-screen" />
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-br from-[#07110f]/90 via-[#0b1420]/75 to-[#091d1b]/90" />
          {/* Subtle decorative mesh rings */}
          <div
            aria-hidden
            className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full border border-white/10"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -right-8 -top-8 h-40 w-40 rounded-full border border-white/10"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/40 to-transparent"
          />

          {/* Card header: brand + chip + badges */}
          <div className="relative z-10 flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              {/* EMV chip */}
              <div
                aria-hidden
                className="grid h-8 w-11 place-items-center rounded-md border border-amber-200/40 bg-gradient-to-br from-amber-200/70 via-amber-300/40 to-yellow-500/30 shadow-inner"
              >
                <div className="h-5 w-7 rounded-sm border border-amber-950/35" />
              </div>
              {/* Contactless icon */}
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="h-5 w-5 text-white/60"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M8.5 14.5a4 4 0 0 0 0-5" />
                <path d="M12 17a7.5 7.5 0 0 0 0-10" />
                <path d="M15.5 19.5a11 11 0 0 0 0-15" />
              </svg>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {inDemo && (
                <span className="rounded-full border border-amber-300/40 bg-amber-400/20 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-amber-200">
                  {t('demoBadge')}
                </span>
              )}
              {maxLeverage > 1 && (
                <span className="rounded-full border border-emerald-300/40 bg-emerald-400/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-emerald-200">
                  ⚡ {maxLeverage}x MAX
                </span>
              )}
              <span className="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 font-mono text-[10px] font-bold tracking-wider text-white/90">
                {displayCode}
              </span>
            </div>
          </div>

          {/* Card center: balance showcase */}
          <div className="relative z-10 my-5">
            <div className="flex items-center gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/65">
                {inDemo ? t('demoVirtualBalance') : t('wTotalBalance')}
              </p>
              <button
                type="button"
                onClick={() => setHideBalance((prev) => !prev)}
                aria-label={hideBalance ? 'Afficher le solde' : 'Masquer le solde'}
                className="grid h-6 w-6 place-items-center rounded-full bg-white/10 text-white/75 transition hover:bg-white/20 hover:text-white"
              >
                {hideBalance ? (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a21.77 21.77 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a21.8 21.8 0 0 1-2.16 3.19" />
                    <path d="m1 1 22 22" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
            <p className="num mt-1.5 font-mono text-3xl font-bold tracking-tight text-white sm:text-4xl">
              {hideBalance ? maskedBalance : fmtDisplayAmount(totalValueMga)}{' '}
              <span className="text-xl font-semibold text-white/75 sm:text-2xl">{displayCode}</span>
            </p>
            {inDemo && balance !== null && (
              <p className="num mt-1 font-mono text-[11px] text-amber-200/80">
                {t('realPortfolio')} : {hideBalance ? maskedBalance : `${fmtDisplayAmount(realMgaBalance + realHoldingsValueMga)} ${displayCode}`}
              </p>
            )}
          </div>

          {/* Card footer */}
          <div className="relative z-10 flex items-center justify-between border-t border-white/10 pt-3.5">
            <p className="text-sm font-semibold tracking-wide text-white">{user.name}</p>
            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-white/50">NRBTrade</p>
          </div>
        </section>

        {/* Right column: quick actions + account controls */}
        <section className="panel flex flex-col justify-between gap-3 p-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={openDeposit}
              className="flex items-center gap-2.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3 text-left transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 5v14m-6-6 6 6 6-6" />
                </svg>
              </span>
              <span className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('wDeposit')}</span>
            </button>
            <button
              type="button"
              onClick={openWithdraw}
              className="flex items-center gap-2.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3 text-left transition hover:border-[color:var(--border-strong)] hover:bg-[color:var(--bg-hover)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[color:var(--bg-hover)] text-[color:var(--text-primary)]">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 19V5m-6 6 6-6 6 6" />
                </svg>
              </span>
              <span className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('wWithdraw')}</span>
            </button>
            <a
              href={`/chart?pair=${walletCurrency}`}
              className="flex items-center gap-2.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3 text-left no-underline transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sky-500/15 text-sky-400">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m3 17 6-6 4 4 8-8" />
                  <path d="M17 7h4v4" />
                </svg>
              </span>
              <span className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('navChart')}</span>
            </a>
            <a
              href={`/convert?pair=${walletCurrency}`}
              className="flex items-center gap-2.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3 text-left no-underline transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M7 4v13M7 17l-3-3M7 17l3-3M17 20V7M17 7l-3 3M17 7l3 3" />
                </svg>
              </span>
              <span className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('navConvert')}</span>
            </a>
            <a
              href="/bot"
              className="flex items-center gap-2.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3 text-left no-underline transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-500/15 text-emerald-400">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 8V5m-3 0h6M6 8h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z" />
                  <path d="M9 13v1.5M15 13v1.5M9.5 17h5" />
                </svg>
              </span>
              <span className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('botTitle')}</span>
            </a>
            <a
              href="/wallet/history"
              className="relative flex items-center gap-2.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-3 text-left no-underline transition hover:border-[color:var(--border-strong)] hover:bg-[color:var(--bg-hover)]"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-violet-500/15 text-violet-400">
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </span>
              <span className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('wHistory')}</span>
              {pendingCount > 0 && (
                <span
                  className="ml-auto rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold"
                  style={{
                    color: 'var(--warning)',
                    background: 'color-mix(in srgb, var(--warning) 14%, transparent)',
                  }}
                >
                  {pendingCount}
                </span>
              )}
            </a>
          </div>
          <div className="flex items-center gap-1 border-t border-[color:var(--border-subtle)] pt-3">
            <button type="button" disabled={busy} onClick={loadWallet} className="btn btn-ghost btn-sm flex-1">
              {t('wSync')}
            </button>
            <a href="/settings" className="btn btn-ghost btn-sm flex-1 no-underline">
              {t('navSettings')}
            </a>
            <button type="button" disabled={busy} onClick={signOut} className="btn btn-ghost btn-sm">
              {t('signOut')}
            </button>
          </div>
        </section>
      </div>

      {demoMode && (
        <p
          className="flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px] text-[color:var(--text-secondary)]"
          style={{
            borderColor: 'color-mix(in srgb, #f59e0b 32%, transparent)',
            background: 'color-mix(in srgb, #f59e0b 7%, transparent)',
          }}
        >
          <span
            className="shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wider"
            style={{ background: 'color-mix(in srgb, #f59e0b 18%, transparent)', color: '#f59e0b' }}
          >
            {t('demoBadge')}
          </span>
          <span className="truncate">{t('demoWalletBanner')}</span>
        </p>
      )}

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

      {/* Money summary: available vs invested vs pending withdrawals */}
      <section aria-label={t('walletExplainTitle')} className="grid gap-3 sm:grid-cols-3">
        <div
          className="panel relative overflow-hidden p-4"
          style={{
            borderColor: 'color-mix(in srgb, var(--positive) 32%, transparent)',
            background:
              'linear-gradient(160deg, color-mix(in srgb, var(--positive) 10%, var(--bg-surface)), var(--bg-surface) 70%)',
          }}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
            {t('walletWithdrawable')}
          </p>
          <p className="num mt-1.5 font-mono text-2xl font-extrabold tracking-tight text-[color:var(--text-primary)]">
            {hideBalance ? maskedBalance : `${fmtDisplayAmount(realCashMga)} ${displayCode}`}
          </p>
          {showArEquivalent && !hideBalance && (
            <p className="num mt-0.5 font-mono text-[11px] text-[color:var(--text-muted)]">
              ≈ {formatNumber(realCashMga, 0, language)} Ar
            </p>
          )}
        </div>
        <div className="panel p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
            {t('walletInvested')}
          </p>
          <p className="num mt-1.5 font-mono text-2xl font-extrabold tracking-tight text-[color:var(--text-primary)]">
            {hideBalance ? maskedBalance : `${fmtDisplayAmount(realInvestedMga)} ${displayCode}`}
          </p>
          {showArEquivalent && !hideBalance && (
            <p className="num mt-0.5 font-mono text-[11px] text-[color:var(--text-muted)]">
              ≈ {formatNumber(realInvestedMga, 0, language)} Ar
            </p>
          )}
        </div>
        <div className="panel p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
            {t('walletPendingWithdrawals')}
          </p>
          <p className="num mt-1.5 font-mono text-2xl font-extrabold tracking-tight text-[color:var(--text-primary)]">
            {hideBalance ? maskedBalance : `${fmtDisplayAmount(pendingWithdrawalMga)} ${displayCode}`}
          </p>
        </div>
      </section>

      {/* Open leveraged positions with live PnL + close button */}
      {openLeveragePositions.length > 0 && (
        <section className="panel panel-pad" aria-label="Positions à levier ouvertes">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400 pulse-dot" />
            Positions à levier · {openLeveragePositions.length}
          </h2>
          <ul className="mt-2 divide-y divide-[color:var(--border-subtle)]">
            {openLeveragePositions.map((pos) => {
              const positionSide = pos.side === 'short' ? 'short' : 'long';
              const livePair = pairRate(quotes, pos.base, pos.quote);
              const exitPrice =
                (positionSide === 'short' ? livePair?.ask : livePair?.bid) ?? pos.entryRate;
              const exitQuote = pos.amount * exitPrice;
              const pnlQuote =
                positionSide === 'short'
                  ? pos.notionalQuote - exitQuote
                  : exitQuote - pos.notionalQuote;
              const pnlPct = pos.marginQuote > 0 ? (pnlQuote / pos.marginQuote) * 100 : 0;
              const pnlColor = pnlQuote >= 0 ? 'var(--positive)' : 'var(--negative)';
              const liqPrice =
                positionSide === 'short'
                  ? pos.entryRate * (1 + 0.9 / Math.max(1, pos.leverage))
                  : pos.entryRate * (1 - 0.9 / Math.max(1, pos.leverage));
              const remaining = pos.expiresAt ? Math.max(0, pos.expiresAt - nowSec) : null;
              return (
                <li key={pos.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                      <span>
                        {pos.base}/{pos.quote}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-black ${
                          positionSide === 'short'
                            ? 'bg-[color:var(--negative)]/15 text-[color:var(--negative)]'
                            : 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                        }`}
                      >
                        {positionSide === 'short' ? t('positionShort') : t('positionLong')}{' '}
                        {pos.leverage}x
                      </span>
                      <span className="num font-mono text-xs font-normal text-[color:var(--text-secondary)]">
                        {formatNumber(pos.amount, pos.amount >= 100 ? 0 : 4, language)} {pos.base}
                      </span>
                    </p>
                    <p className="num mt-1 font-mono text-xl font-extrabold" style={{ color: pnlColor }}>
                      {pnlQuote >= 0 ? '+' : '−'}
                      {formatNumber(Math.abs(pnlQuote), pos.quote === 'MGA' ? 0 : 2, language)} {pos.quote}
                      <span className="ml-2 text-xs font-bold">
                        {pnlPct >= 0 ? '+' : ''}
                        {pnlPct.toFixed(2)}%
                      </span>
                    </p>
                    <p className="num mt-0.5 font-mono text-[11px] text-[color:var(--text-muted)]">
                      Marge {formatNumber(pos.marginQuote, pos.quote === 'MGA' ? 0 : 2, language)} {pos.quote}
                      {' · '}Liq ≈ {formatNumber(liqPrice, liqPrice >= 100 ? 2 : 4, language)} {pos.quote}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    {remaining !== null && (
                      <span className="num font-mono text-xs font-bold text-[color:var(--text-secondary)]">
                        ⏱ {formatCountdown(remaining, language)}
                      </span>
                    )}
                    {pos.expiresAt === null && (
                      <button
                        type="button"
                        disabled={closingPositionId !== null || busy}
                        onClick={() => void closeLeverage(pos.id)}
                        className="btn btn-secondary btn-sm disabled:opacity-50"
                      >
                        {closingPositionId === pos.id ? 'Clôture…' : 'Clôturer'}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Open timed positions with live PnL + countdown */}
      {openTimed.length > 0 && (
        <section className="panel panel-pad" aria-label={t('walletOpenPositions')}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--accent)] pulse-dot" />
              {t('walletOpenPositions')} · {openTimed.length}
            </h2>
          </div>
          <ul className="mt-2 divide-y divide-[color:var(--border-subtle)]">
            {openTimed.map((position) => {
              const live = openPositionLive(position);
              const pnlColor = live.pnlMga >= 0 ? 'var(--positive)' : 'var(--negative)';
              const expired = live.remaining <= 0;
              const urgent = !expired && live.remaining <= 10;
              return (
                <li key={position.id} className="py-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[color:var(--text-primary)]">
                        {position.base}/{position.quote} ·{' '}
                        {formatNumber(position.amount, position.amount >= 100 ? 0 : 2, language)}{' '}
                        {position.base}
                      </p>
                      <p
                        className="num mt-1 font-mono text-2xl font-extrabold leading-tight tracking-tight"
                        style={{ color: pnlColor }}
                      >
                        {live.pnlMga >= 0 ? '+' : '−'}
                        {fmtDisplayAmount(Math.abs(live.pnlMga))} {displayCode}
                        <span className="ml-2 text-sm font-bold">
                          {live.pnlPct >= 0 ? '+' : ''}
                          {live.pnlPct.toFixed(2)}%
                        </span>
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-[9px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                        {expired ? t('closingSoon') : t('expiresIn')}
                      </p>
                      <p
                        className="num font-mono text-xl font-black leading-tight tracking-tight"
                        style={{ color: urgent ? 'var(--negative)' : 'var(--text-primary)' }}
                      >
                        {expired ? '…' : formatCountdown(live.remaining, language)}
                      </p>
                      <div className="mt-1 ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-[color:var(--bg-elevated)]">
                        <div
                          className="h-full rounded-full transition-all duration-1000 ease-linear"
                          style={{
                            width: `${live.progress}%`,
                            background: urgent ? 'var(--negative)' : 'var(--accent)',
                          }}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={closingTimedId !== null || busy}
                        onClick={() => void cancelTimedPosition(position.id)}
                        className="btn btn-secondary btn-sm mt-2 disabled:opacity-50"
                      >
                        {closingTimedId === position.id ? t('cancelling') : t('cancelTimedNow')}
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* Holdings */}
      <section className="panel panel-pad" aria-label={t('wMyAssets')}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
            {t('wMyAssets')}
            {inDemo && (
              <span
                className="rounded-md px-1.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-wider"
                style={{ background: 'color-mix(in srgb, #f59e0b 18%, transparent)', color: '#f59e0b' }}
              >
                {t('paperPortfolio')}
              </span>
            )}
          </h2>
          <select
            value={walletCurrency}
            onChange={(e) => setWalletCurrency(e.target.value as AnyCurrency)}
            className="field w-auto py-1.5 text-[12px]"
            aria-label={t('walletCurrency')}
          >
            {WALLET_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {currencyMeta(code)?.flag ?? ''} {code}
              </option>
            ))}
          </select>
        </div>
        <ul className="mt-2 divide-y divide-[color:var(--border-subtle)]">
          {(displayCode === 'MGA' || mgaBalance > 0) && (
            <li className="flex items-center justify-between gap-3 py-2.5">
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-[color:var(--text-primary)]">
                <span>🇲🇬 MGA</span>
                {displayCode === 'MGA' && (
                  <span className="rounded-md bg-[color:var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--accent)]">
                    {t('walletCurrencyBadge')}
                  </span>
                )}
              </p>
              <div className="shrink-0 text-right">
                <p className="num font-mono text-sm font-semibold text-[color:var(--text-primary)]">
                  {fmtDisplayAmount(mgaBalance)} {displayCode}
                </p>
                {showArEquivalent && (
                  <p className="num mt-0.5 font-mono text-[11px] text-[color:var(--text-muted)]">
                    ≈ {formatNumber(mgaBalance, 0, language)} Ar
                  </p>
                )}
                {displayCode !== 'MGA' && mgaBalance > 0 && (
                  <button
                    type="button"
                    onClick={() => void convertToWalletCurrency('MGA')}
                    disabled={convertingCurrency !== null || busy}
                    className="btn btn-secondary btn-sm mt-1.5 w-full whitespace-nowrap disabled:opacity-50"
                  >
                    {convertingCurrency === 'MGA'
                      ? t('convertConverting')
                      : tf('convertToWalletCurrency', { currency: displayCode })}
                  </button>
                )}
              </div>
            </li>
          )}
          {displayHoldings.map((h) => {
            const meta = currencyMeta(h.currency);
            const qty = displayBalances[h.currency] ?? h.amount;
            const rate = h.currency === 'MGA' ? 1 : quotes?.[h.currency]?.bidMga ?? h.avgRateMga ?? 0;
            const value = qty * rate;
            const pnl =
              h.avgRateMga && h.avgRateMga > 0
                ? ((rate - h.avgRateMga) / h.avgRateMga) * 100
                : null;
            return (
              <li key={h.currency} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-[color:var(--text-primary)]">
                    <span>
                      {meta?.flag ?? ''} {h.currency}
                    </span>
                    {h.currency === displayCode && (
                      <span className="rounded-md bg-[color:var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[color:var(--accent)]">
                        {t('walletCurrencyBadge')}
                      </span>
                    )}
                  </p>
                  <p className="num mt-0.5 font-mono text-[11px] text-[color:var(--text-muted)]">
                    {formatNumber(qty, qty >= 100 ? 0 : qty >= 1 ? 2 : 6, language)} {h.currency}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="num font-mono text-sm font-semibold text-[color:var(--text-primary)]">
                    ≈ {fmtDisplayAmount(value)} {displayCode}
                  </p>
                  {pnl !== null && (
                    <p
                      className="num mt-0.5 font-mono text-[11px]"
                      style={{ color: pnl >= 0 ? 'var(--positive)' : 'var(--negative)' }}
                    >
                      {pnl >= 0 ? '+' : ''}
                      {pnl.toFixed(2)}%
                    </p>
                  )}
                  {h.currency !== displayCode && (
                    <button
                      type="button"
                      onClick={() => void convertToWalletCurrency(h.currency)}
                      disabled={convertingCurrency !== null || busy}
                      aria-label={`${tf('convertToWalletCurrency', { currency: displayCode })} ${h.currency}`}
                      className="btn btn-secondary btn-sm mt-1.5 w-full whitespace-nowrap disabled:opacity-50"
                    >
                      {convertingCurrency === h.currency
                        ? t('convertConverting')
                        : tf('convertToWalletCurrency', { currency: displayCode })}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {displayHoldings.length === 0 && (
          <p className="mt-2 text-[12px] text-[color:var(--text-muted)]">{t('noHoldings')}</p>
        )}
      </section>

      {/* Deposit / Withdraw popup */}
      {modal && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-modal-title"
            className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] shadow-2xl sm:rounded-3xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-2.5">
                {modal === 'deposit' && depositMethod && (
                  <button
                    type="button"
                    onClick={() => setDepositMethod(null)}
                    aria-label={t('wBack')}
                    title={t('wBack')}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[color:var(--border-subtle)] text-[color:var(--text-secondary)] transition hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M15 18l-6-6 6-6" />
                    </svg>
                  </button>
                )}
                <div className="min-w-0">
                  <h2 id="wallet-modal-title" className="truncate text-base font-semibold text-[color:var(--text-primary)]">
                    {modal === 'withdraw'
                      ? withdrawMethod
                        ? t('wWithdraw')
                        : t('wChooseWithdrawTitle')
                      : depositMethod === 'crypto'
                        ? t('cryptoDeposit')
                        : depositMethod === 'card'
                          ? t('depositMethodCard')
                          : depositMethod === 'mobile'
                            ? t('depositMethodMobile')
                            : t('wChooseDepositTitle')}
                  </h2>
                  {modal === 'deposit' && !depositMethod && (
                    <p className="mt-0.5 text-[11px] text-[color:var(--text-muted)]">{t('wChooseDepositHint')}</p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label={t('wClose')}
                title={t('wClose')}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[color:var(--border-subtle)] text-[color:var(--text-secondary)] transition hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)]"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <div className="space-y-4 p-5">
              {error && (
                <p
                  role="alert"
                  className="rounded-xl border px-3 py-2 text-[12px]"
                  style={{
                    borderColor: 'color-mix(in srgb, var(--negative) 30%, transparent)',
                    background: 'color-mix(in srgb, var(--negative) 8%, transparent)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {error}
                </p>
              )}

              {/* Deposit: step 1 — choose the method */}
              {modal === 'deposit' && !depositMethod && (
                <>
                  {!depositsEnabled && (
                    <p
                      role="alert"
                      className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
                      style={{
                        borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
                        background: 'color-mix(in srgb, var(--warning) 8%, transparent)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {t('depositsSuspended')}
                    </p>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setDepositMethod('mobile')}
                      disabled={!depositsEnabled}
                      className="group flex items-start gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-4 text-left transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
                        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
                          <path d="M10.5 18.5h3" />
                        </svg>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-[color:var(--text-primary)]">
                          {t('depositMethodMobile')}
                        </span>
                        <span className="mt-1 block text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                          {t('wDepositMobileDesc')}
                        </span>
                      </span>
                      <svg viewBox="0 0 24 24" className="mt-1 h-4 w-4 shrink-0 text-[color:var(--text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--accent)]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 6l6 6-6 6" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDepositMethod('crypto')}
                      disabled={!depositsEnabled}
                      className="group flex items-start gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-4 text-left transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-500/15">
                        <img src={bitcoinLogo.src} alt="" className="h-6 w-6" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold text-[color:var(--text-primary)]">
                          {t('depositMethodCrypto')}
                        </span>
                        <span className="mt-1 block text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                          {t('wDepositCryptoDesc')}
                        </span>
                      </span>
                      <svg viewBox="0 0 24 24" className="mt-1 h-4 w-4 shrink-0 text-[color:var(--text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--accent)]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M9 6l6 6-6 6" />
                      </svg>
                    </button>
                  </div>

                  {/* Card & wallet payments (UI preview, not enabled yet) */}
                  <div className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-sky-500/15 text-sky-400">
                          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
                            <path d="M2.5 10h19M6.5 15h3" />
                          </svg>
                        </span>
                        <div>
                          <p className="text-sm font-semibold text-[color:var(--text-primary)]">{t('depositMethodCard')}</p>
                          <p className="text-[11px] text-[color:var(--text-muted)]">{t('wDepositCardDesc')}</p>
                        </div>
                      </div>
                      <span className="rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                        {t('wDepositCardSoon')}
                      </span>
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                      {PAYMENT_BRANDS.map((brand) => (
                        <button
                          key={brand.id}
                          type="button"
                          onClick={() => setDepositMethod('card')}
                          className="group flex flex-col items-center gap-2 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-2.5 transition hover:-translate-y-0.5 hover:border-[color:var(--accent)] hover:shadow-lg"
                        >
                          <span className="payment-brand-surface flex h-12 w-full items-center justify-center overflow-hidden rounded-xl bg-white px-2 shadow-sm ring-1 ring-black/5">
                            <img
                              src={brand.src}
                              alt={brand.label}
                              loading="lazy"
                              className="max-h-9 w-auto max-w-full scale-110 object-contain"
                            />
                          </span>
                          <span className="text-[10px] font-semibold leading-none text-[color:var(--text-secondary)] group-hover:text-[color:var(--text-primary)]">
                            {brand.label}
                          </span>
                        </button>
                      ))}
                    </div>
                    <p className="mt-3 flex items-start gap-2 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3 py-2 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                      <span aria-hidden className="mt-0.5 text-amber-400">ℹ</span>
                      <span>{t('wDepositCardUnavailable')}</span>
                    </p>
                  </div>
                </>
              )}

              {/* Deposit: step 2 — Card / wallets (informational only) */}
              {modal === 'deposit' && depositMethod === 'card' && (
                <div className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-5 text-center">
                  <div className="mx-auto grid max-w-lg grid-cols-3 gap-2.5 sm:grid-cols-5">
                    {PAYMENT_BRANDS.map((brand) => (
                      <span
                        key={brand.id}
                        className="payment-brand-surface flex h-14 items-center justify-center rounded-xl bg-white px-2 shadow-sm ring-1 ring-black/5"
                      >
                        <img
                          src={brand.src}
                          alt={brand.label}
                          className="max-h-9 w-auto max-w-full scale-110 object-contain"
                        />
                      </span>
                    ))}
                  </div>
                  <p
                    role="status"
                    className="mx-auto mt-4 max-w-md rounded-xl border px-3 py-2.5 text-[12px] font-semibold leading-relaxed"
                    style={{
                      borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
                      background: 'color-mix(in srgb, var(--warning) 10%, transparent)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {t('wDepositCardUnavailable')}
                  </p>
                  <button
                    type="button"
                    onClick={() => setDepositMethod(null)}
                    className="btn btn-secondary btn-sm mt-4"
                  >
                    {t('wBack')}
                  </button>
                </div>
              )}

              {/* Deposit: step 2 — Mobile Money form */}
              {modal === 'deposit' && depositMethod === 'mobile' && (
                <>
                  {!depositsEnabled && (
                    <p
                      role="alert"
                      className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
                      style={{
                        borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
                        background: 'color-mix(in srgb, var(--warning) 8%, transparent)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {t('depositsSuspended')}
                    </p>
                  )}
                  <form
                    onSubmit={(event) =>
                      submitRequest(event, 'deposits', {
                        amount: depositAmount,
                        operator: depositOperator,
                        reference: depositReference,
                      })
                    }
                    className="grid gap-5 sm:grid-cols-2"
                  >
                    <div className="space-y-4">
                      <div className="flex gap-3">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[12px] font-bold text-[color:var(--accent)]">
                          1
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('wStep1')}</p>
                          <select
                            value={depositOperator}
                            onChange={(event) => setDepositOperator(event.target.value as MobileMoneyOperator)}
                            aria-label={t('wStep1')}
                            className="field mt-2 text-[14px]"
                          >
                            {depositOperators.map((operator) => (
                              <option key={operator} value={operator}>
                                {OPERATOR_LABELS[operator]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex gap-3">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[12px] font-bold text-[color:var(--accent)]">
                          2
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('wStep2')}</p>
                          {selectedMerchant?.number ? (
                            <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[color:var(--accent)] bg-[color:var(--accent-soft)] px-3 py-2.5">
                              <div className="min-w-0">
                                <p className="num truncate font-mono text-[15px] font-semibold text-[color:var(--text-primary)]">
                                  {selectedMerchant.number}
                                </p>
                                {selectedMerchant.name && (
                                  <p className="truncate text-[11px] text-[color:var(--text-secondary)]">
                                    {selectedMerchant.name}
                                  </p>
                                )}
                              </div>
                              <button type="button" onClick={copyMerchant} className="btn btn-secondary btn-sm shrink-0">
                                {copied ? t('wCopied') : t('wCopy')}
                              </button>
                            </div>
                          ) : (
                            <p
                              className="mt-2 rounded-xl border px-3 py-2.5 text-[12px]"
                              style={{
                                borderColor: 'color-mix(in srgb, var(--warning) 30%, transparent)',
                                background: 'color-mix(in srgb, var(--warning) 8%, transparent)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {t('wMerchantMissing')}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-4">
                      <div className="flex gap-3">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[12px] font-bold text-[color:var(--accent)]">
                          3
                        </span>
                        <div className="min-w-0 flex-1 space-y-3">
                          <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">{t('wStep3')}</p>

                          <label className="block">
                            <span className="field-label">{t('wAmount')}</span>
                            <input
                              required
                              type="number"
                              min={settings?.minDepositAmount ?? 1}
                              max={settings?.maxDepositAmount ?? 10000000}
                              step="1"
                              value={depositAmount}
                              onChange={(event) => setDepositAmount(event.target.value)}
                              className="field num font-mono"
                            />
                            {settings && (
                              <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                                min {formatNumber(settings.minDepositAmount, 0, language)} · max{' '}
                                {formatNumber(settings.maxDepositAmount, 0, language)} Ar
                              </span>
                            )}
                          </label>

                          <label className="block">
                            <span className="field-label">{t('wRef')}</span>
                            <input
                              required
                              minLength={3}
                              maxLength={120}
                              value={depositReference}
                              onChange={(event) => setDepositReference(event.target.value)}
                              className="field"
                              placeholder={t('wRefPlaceholder')}
                            />
                          </label>

                          <button
                            disabled={busy || !selectedMerchant?.number || !depositsEnabled}
                            className="btn btn-primary w-full"
                          >
                            {t('wSubmitDeposit')}
                          </button>
                        </div>
                      </div>
                    </div>
                  </form>
                </>
              )}

              {/* Deposit: step 2 — Crypto form */}
              {modal === 'deposit' && depositMethod === 'crypto' && (
                <form onSubmit={submitCryptoDeposit} className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-4">
                    <label className="block">
                      <span className="field-label">{t('cryptoAsset')}</span>
                      <select
                        value={cryptoAsset}
                        onChange={(e) => {
                          setCryptoAsset(e.target.value);
                          cryptoDepositTouchedRef.current = false;
                          setCryptoDepositConfirmed(false);
                          setShowLargeQr(false);
                          const code = isCryptoWalletCode(e.target.value) ? e.target.value : 'USD';
                          const networks = cryptoNetworksFor(code);
                          const preferred =
                            networks.find(
                              (network) =>
                                cryptoDepositNetworkConfig(
                                  code,
                                  settings?.cryptoDeposits?.[code],
                                  network,
                                ).address.trim(),
                            ) ?? networks[0];
                          setCryptoDepositNetworkId(preferred.id);
                        }}
                        className="field text-[14px]"
                        aria-label={t('cryptoAsset')}
                      >
                        <option value="USD">🇺🇸 USD (stablecoin)</option>
                        {CRYPTO_ASSETS.map((asset) => (
                          <option key={asset.code} value={asset.code}>
                            {asset.flag} {asset.code} — {asset.nameFr}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div>
                      <span className="field-label">{t('cryptoNetwork')}</span>
                      <div className="mt-1.5 flex flex-wrap gap-1.5" role="tablist" aria-label={t('cryptoNetwork')}>
                        {cryptoDepositNetworks.map((network) => {
                          const configured =
                            cryptoDepositNetworkConfig(cryptoTargetCode, cryptoDepositConfig, network)
                              .address.trim().length > 0;
                          const selected = network.id === cryptoDepositNetwork.id;
                          return (
                            <button
                              key={network.id}
                              type="button"
                              role="tab"
                              aria-selected={selected}
                              onClick={() => {
                                cryptoDepositTouchedRef.current = true;
                                setCryptoDepositNetworkId(network.id);
                                setCryptoDepositConfirmed(false);
                                setShowLargeQr(false);
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-semibold transition ${
                                selected
                                  ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                                  : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                              }`}
                            >
                              <span
                                aria-hidden
                                className="h-1.5 w-1.5 rounded-full"
                                style={{
                                  background: configured
                                    ? 'var(--positive)'
                                    : 'color-mix(in srgb, currentColor 35%, transparent)',
                                }}
                              />
                              {network.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                        {t('cryptoNetwork')} · {cryptoDepositNetwork.label}
                      </p>
                      {selectedDepositConfig.address ? (
                        <>
                          <p className="mt-2 text-[11px] text-[color:var(--text-muted)]">
                            {t('cryptoDepositAddress')}
                          </p>
                          <div className="mt-1 flex items-start justify-between gap-2">
                            <p className="break-all font-mono text-[12px] font-semibold text-[color:var(--text-primary)]">
                              {selectedDepositConfig.address}
                            </p>
                            <button
                              type="button"
                              onClick={() => void copyValue(selectedDepositConfig.address)}
                              className="btn btn-secondary btn-sm shrink-0"
                            >
                              {copied ? t('wCopied') : t('wCopy')}
                            </button>
                          </div>
                          {selectedDepositConfig.memo && (
                            <p className="mt-2 text-[11px] text-[color:var(--text-secondary)]">
                              {t('cryptoMemo')} :{' '}
                              <span className="break-all font-mono text-[color:var(--text-primary)]">
                                {selectedDepositConfig.memo}
                              </span>
                            </p>
                          )}
                          {cryptoQrUrl && (
                            <div className="mt-4 flex flex-col items-center text-center">
                              <button
                                type="button"
                                onClick={() => setShowLargeQr(true)}
                                aria-label={t('cryptoEnlargeQr')}
                                className="rounded-2xl bg-white p-2.5 shadow-lg ring-1 ring-black/5 transition hover:scale-[1.02] active:scale-[0.99]"
                              >
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={cryptoQrUrl}
                                  alt={t('cryptoScanTrustWallet')}
                                  width={208}
                                  height={208}
                                  className="h-44 w-44 sm:h-52 sm:w-52"
                                />
                              </button>
                              <p className="mt-2.5 text-[12px] font-semibold text-[color:var(--text-primary)]">
                                {t('cryptoScanTrustWallet')}
                              </p>
                              <p className="text-[11px] text-[color:var(--text-muted)]">
                                {t('cryptoEnlargeQr')}
                              </p>
                              <a
                                href={cryptoQrUrl}
                                download={`arx-depot-${cryptoTargetCode.toLowerCase()}-${cryptoDepositNetwork.id}.png`}
                                className="btn btn-secondary btn-sm mt-2.5 no-underline"
                              >
                                {t('cryptoDownloadQr')}
                              </a>
                            </div>
                          )}
                          <div className="mt-4 space-y-2">
                            <p className="text-[12px] font-semibold text-[color:var(--text-primary)]">
                              {t('trustWalletSendTitle')}
                            </p>
                            {[
                              tf('trustWalletSendStep1', {
                                asset: cryptoTargetCode,
                                network: cryptoDepositNetwork.label,
                              }),
                              t('trustWalletSendStep2'),
                              tf('trustWalletSendStep3', {
                                network: cryptoDepositNetwork.label,
                              }),
                            ].map((step, index) => (
                              <div key={index} className="flex items-start gap-2.5">
                                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[10px] font-bold text-[color:var(--accent)]">
                                  {index + 1}
                                </span>
                                <p className="text-[11px] leading-relaxed text-[color:var(--text-secondary)]">
                                  {step}
                                </p>
                              </div>
                            ))}
                          </div>
                          <p
                            className="mt-2 text-[11px] leading-relaxed"
                            style={{ color: 'var(--warning)' }}
                          >
                            {tf('cryptoDepositAddressHint', {
                              asset: cryptoTargetCode,
                              network: cryptoDepositNetwork.label,
                            })}
                          </p>
                        </>
                      ) : (
                        <p
                          className="mt-2 rounded-lg border px-2.5 py-2 text-[11px]"
                          style={{
                            borderColor: 'color-mix(in srgb, var(--warning) 30%, transparent)',
                            background: 'color-mix(in srgb, var(--warning) 8%, transparent)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          {tf('cryptoDepositUnavailable', {
                            asset: cryptoTargetCode,
                            network: cryptoDepositNetwork.label,
                          })}
                        </p>
                      )}
                    </div>
                    <p className="text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                      {t('cryptoDepositNote')}
                    </p>
                  </div>
                  <div className="space-y-3">
                    <label className="block">
                      <span className="field-label">
                        {t('wAmount')} ({cryptoAsset})
                      </span>
                      <input
                        required
                        type="number"
                        inputMode="decimal"
                        min={cryptoAsset === 'USD' ? '1' : '0.001'}
                        step="any"
                        value={cryptoAmount}
                        onChange={(e) => setCryptoAmount(e.target.value)}
                        className="field num font-mono"
                        placeholder={cryptoAsset === 'USD' ? '100' : '0.01'}
                      />
                      <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                        {cryptoAsset === 'USD'
                          ? `min 1 USD · ${t('cryptoAsset')} → ${t('walletCurrency')} ${walletCurrency}`
                          : `min 0,001 ${cryptoAsset}`}
                      </span>
                    </label>
                    <label className="block">
                      <span className="field-label">{t('cryptoTxRef')}</span>
                      <input
                        required
                        minLength={3}
                        maxLength={120}
                        value={cryptoReference}
                        onChange={(e) => setCryptoReference(e.target.value)}
                        className="field num font-mono"
                        placeholder="0x… / txid"
                      />
                    </label>
                    <label className="flex items-start gap-2 text-[12px] leading-relaxed text-[color:var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={cryptoDepositConfirmed}
                        onChange={(e) => setCryptoDepositConfirmed(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        {tf('cryptoConfirmSent', { network: cryptoDepositNetwork.label })}
                      </span>
                    </label>
                    <button
                      disabled={
                        busy ||
                        !depositsEnabled ||
                        !selectedDepositConfig.address ||
                        !cryptoDepositConfirmed
                      }
                      className="btn btn-primary w-full"
                    >
                      {t('wSubmitDeposit')}
                    </button>
                  </div>
                </form>
              )}

              {/* Withdraw form */}
              {modal === 'withdraw' && (
                <>
                  {!withdrawalsEnabled && (
                    <p
                      role="alert"
                      className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
                      style={{
                        borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
                        background: 'color-mix(in srgb, var(--warning) 8%, transparent)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {t('withdrawalsSuspended')}
                    </p>
                  )}
                  {withdrawMethod === null && (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setWithdrawMethod('mobile');
                          setError('');
                        }}
                        className="group flex items-start gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-4 text-left transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)]"
                      >
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[color:var(--accent-soft)] text-[color:var(--accent)]">
                          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
                            <path d="M10.5 18.5h3" />
                          </svg>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                            {t('withdrawMethodMobile')}
                            <span className="rounded-full bg-emerald-400/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-300">
                              🇲🇬 Madagascar
                            </span>
                          </span>
                          <span className="mt-1 block text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                            {t('withdrawMethodMobileDesc')}
                          </span>
                        </span>
                        <span aria-hidden className="mt-1 text-[color:var(--text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--accent)]">→</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setWithdrawMethod('crypto');
                          setError('');
                        }}
                        className="group flex items-start gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-4 text-left transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)]"
                      >
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-500/15">
                          <img src={bitcoinLogo.src} alt="" className="h-6 w-6" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-[color:var(--text-primary)]">
                            {t('withdrawMethodCrypto')}
                          </span>
                          <span className="mt-1 block text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                            {t('withdrawMethodCryptoDesc')}
                          </span>
                        </span>
                        <span aria-hidden className="mt-1 text-[color:var(--text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--accent)]">→</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setWithdrawMethod('bank');
                          setError('');
                        }}
                        className="group flex items-start gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-4 text-left transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)]"
                      >
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-sky-500/15 text-sky-400">
                          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M3 9.5 12 4l9 5.5M4.5 10.5v8M9.5 10.5v8M14.5 10.5v8M19.5 10.5v8M3 20h18" />
                          </svg>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                            {t('withdrawMethodBank')}
                            <span className="rounded-full border border-[color:var(--border-subtle)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
                              {t('wDepositCardSoon')}
                            </span>
                          </span>
                          <span className="mt-1 block text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                            {t('withdrawMethodBankDesc')}
                          </span>
                        </span>
                        <span aria-hidden className="mt-1 text-[color:var(--text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--accent)]">→</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setWithdrawMethod('paypal');
                          setError('');
                        }}
                        className="group flex items-start gap-3 rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-4 text-left transition hover:border-[color:var(--accent)] hover:bg-[color:var(--bg-hover)]"
                      >
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white p-2 shadow-sm ring-1 ring-black/5">
                          <img src={paypalLogo.src} alt="PayPal" className="h-6 w-6 object-contain" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[color:var(--text-primary)]">
                            {t('withdrawMethodPaypal')}
                            <span className="rounded-full border border-[color:var(--border-subtle)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
                              {t('wDepositCardSoon')}
                            </span>
                          </span>
                          <span className="mt-1 block text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                            {t('withdrawMethodPaypalDesc')}
                          </span>
                        </span>
                        <span aria-hidden className="mt-1 text-[color:var(--text-muted)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--accent)]">→</span>
                      </button>
                    </div>
                  )}

                  {withdrawMethod !== null && (
                    <button
                      type="button"
                      onClick={() => {
                        setWithdrawMethod(null);
                        setError('');
                      }}
                      className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[color:var(--text-secondary)] transition hover:text-[color:var(--text-primary)]"
                    >
                      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="M19 12H5M11 6l-6 6 6 6" />
                      </svg>
                      {t('wChangeWithdrawMethod')}
                    </button>
                  )}
                  {withdrawMethod === 'mobile' && (
                    <p className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
                      <span aria-hidden>🇲🇬</span>
                      {t('withdrawMobileNote')}
                    </p>
                  )}
                  {withdrawMethod === 'mobile' && (
                    <>
                  <p className="text-[12px] text-[color:var(--text-secondary)]">
                    {t('wWithdrawAvailable')} :{' '}
                    <span className="num font-mono font-bold text-[color:var(--text-primary)]">
                      {formatNumber(Math.floor(mobileWithdrawable), 0, language)} Ar
                    </span>
                    {showArEquivalent && (
                      <span className="num font-mono text-[color:var(--text-muted)]">
                        {' '}· ≈ {fmtDisplayAmount(mobileWithdrawable)} {displayCode}
                      </span>
                    )}
                  </p>
                  <p className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-3 py-2 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                    {t('wAutoConvertNote')}
                  </p>
                  <form
                    onSubmit={(event) =>
                      submitRequest(event, 'withdrawals', {
                        amount: withdrawalAmount,
                        operator: withdrawalOperator,
                        phone,
                        accountName,
                      })
                    }
                    className="grid gap-5 sm:grid-cols-2"
                  >
                    <div className="flex gap-3">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[12px] font-bold text-[color:var(--accent)]">
                        1
                      </span>
                      <div className="min-w-0 flex-1 space-y-3">
                        <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">
                          {t('wWithdrawStep1')}
                        </p>
                        <label className="block">
                          <span className="field-label">{t('wAmount')}</span>
                          <div className="relative">
                            <input
                              required
                              type="number"
                              min={settings?.minWithdrawalAmount ?? 1}
                              max={mobileWithdrawable > 0 ? Math.floor(mobileWithdrawable) : undefined}
                              step="1"
                              value={withdrawalAmount}
                              onChange={(event) => setWithdrawalAmount(event.target.value)}
                              className="field num pr-24 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => setWithdrawalAmount(String(Math.floor(mobileWithdrawable)))}
                              disabled={mobileWithdrawable <= 0}
                              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[color:var(--accent)] disabled:opacity-40"
                            >
                              {t('walletMax')}
                            </button>
                          </div>
                          {settings && (
                            <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                              min {formatNumber(settings.minWithdrawalAmount, 0, language)} Ar ·{' '}
                              {t('wWithdrawAvailable')} {formatNumber(Math.floor(mobileWithdrawable), 0, language)} Ar
                              {showArEquivalent
                                ? ` · ≈ ${fmtDisplayAmount(mobileWithdrawable)} ${displayCode}`
                                : ''}
                            </span>
                          )}
                          {Number(withdrawalAmount) > mobileWithdrawable && (
                            <span className="mt-1 block text-[11px] font-semibold text-[color:var(--negative)]">
                              {t('insufficientBalance')}
                            </span>
                          )}
                        </label>
                        <label className="block">
                          <span className="field-label">{t('wOperator')}</span>
                          <select
                            value={withdrawalOperator}
                            onChange={(event) => setWithdrawalOperator(event.target.value as MobileMoneyOperator)}
                            className="field text-[14px]"
                          >
                            {OPERATORS.map((operator) => (
                              <option key={operator} value={operator}>
                                {OPERATOR_LABELS[operator]}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>

                    <div className="flex gap-3">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[12px] font-bold text-[color:var(--accent)]">
                        2
                      </span>
                      <div className="min-w-0 flex-1 space-y-3">
                        <p className="text-[13px] font-semibold text-[color:var(--text-primary)]">
                          {t('wWithdrawStep2')}
                        </p>
                        <label className="block">
                          <span className="field-label">{t('wPhone')}</span>
                          <input
                            required
                            autoComplete="tel"
                            value={phone}
                            onChange={(event) => setPhone(event.target.value)}
                            className="field"
                            placeholder="+261 34 00 000 00"
                          />
                        </label>
                        <label className="block">
                          <span className="field-label">{t('wHolder')}</span>
                          <input
                            required
                            minLength={2}
                            maxLength={80}
                            autoComplete="name"
                            value={accountName}
                            onChange={(event) => setAccountName(event.target.value)}
                            className="field"
                          />
                        </label>
                      </div>
                    </div>

                    <div className="space-y-3 sm:col-span-2">
                      {settings && Number(withdrawalAmount) > 0 && (
                        <p className="panel-inset p-3 text-[12px] text-[color:var(--text-secondary)]">
                          {tf('wFee', { pct: String(settings.withdrawalFeePercent) })} :{' '}
                          <span className="num font-mono">{formatNumber(withdrawalFee, 0, language)} Ar</span>
                          {' · '}
                          {t('wNet')} :{' '}
                          <span className="num font-mono text-[color:var(--text-primary)]">
                            {formatNumber(Math.max(0, Number(withdrawalAmount) - withdrawalFee), 0, language)} Ar
                          </span>
                        </p>
                      )}
                      <button
                        disabled={
                          busy ||
                          !withdrawalsEnabled ||
                          (Number(withdrawalAmount) > 0 && Number(withdrawalAmount) > mobileWithdrawable)
                        }
                        className="btn btn-primary w-full"
                      >
                        {t('wSubmitWithdraw')}
                      </button>
                    </div>
                  </form>
                    </>
                  )}

                  {(withdrawMethod === 'bank' || withdrawMethod === 'paypal') && (
                    <div className="rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-elevated)] p-5 text-center">
                      <p className="text-sm font-semibold text-[color:var(--text-primary)]">
                        {withdrawMethod === 'bank'
                          ? t('withdrawMethodBank')
                          : t('withdrawMethodPaypal')}
                      </p>
                      <div className="mx-auto mt-4 grid max-w-lg grid-cols-3 gap-2.5 sm:grid-cols-5">
                        {PAYMENT_BRANDS.map((brand) => (
                          <span
                            key={brand.id}
                            className="flex h-14 items-center justify-center rounded-xl bg-white px-2 shadow-sm ring-1 ring-black/5"
                          >
                            <img
                              src={brand.src}
                              alt={brand.label}
                              className="max-h-9 w-auto max-w-full scale-110 object-contain"
                            />
                          </span>
                        ))}
                      </div>
                      <p
                        role="status"
                        className="mx-auto mt-4 max-w-md rounded-xl border px-3 py-2.5 text-[12px] font-semibold leading-relaxed"
                        style={{
                          borderColor: 'color-mix(in srgb, var(--warning) 35%, transparent)',
                          background: 'color-mix(in srgb, var(--warning) 10%, transparent)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {t('withdrawOtherUnavailable')}
                      </p>
                      <button
                        type="button"
                        onClick={() => setWithdrawMethod(null)}
                        className="btn btn-secondary btn-sm mt-4"
                      >
                        {t('wBack')}
                      </button>
                    </div>
                  )}

                  {withdrawMethod === 'crypto' && (
                    <form onSubmit={submitCryptoWithdrawal} className="grid gap-5 sm:grid-cols-2">
                      <div className="space-y-4">
                        <label className="block">
                          <span className="field-label">{t('cryptoAsset')}</span>
                          <select
                            value={cryptoWithdrawAsset}
                            onChange={(event) => {
                              const next = event.target.value;
                              if (isCryptoWalletCode(next)) {
                                setCryptoWithdrawAsset(next);
                                setCryptoWithdrawNetworkId(cryptoNetworksFor(next)[0].id);
                                setCryptoMemo('');
                                setCryptoSavedAddressId('');
                              }
                            }}
                            className="field text-[14px]"
                          >
                            {CRYPTO_CODES.map((code) => (
                              <option key={code} value={code}>
                                {code} · {formatNumber(balances[code] ?? 0, cryptoDecimals(code), language)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div>
                          <span className="field-label">{t('cryptoNetwork')}</span>
                          <div className="mt-1.5 flex flex-wrap gap-1.5" role="tablist" aria-label={t('cryptoNetwork')}>
                            {cryptoWithdrawNetworks.map((network) => {
                              const selected = network.id === cryptoWithdrawNetwork.id;
                              return (
                                <button
                                  key={network.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={selected}
                                  onClick={() => {
                                    setCryptoWithdrawNetworkId(network.id);
                                    setCryptoSavedAddressId('');
                                    if (!network.memoLabel) setCryptoMemo('');
                                  }}
                                  className={`rounded-full border px-3 py-1.5 text-[12px] font-semibold transition ${
                                    selected
                                      ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                                      : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                                  }`}
                                >
                                  {network.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-3">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
                            {t('cryptoNetwork')} · {cryptoWithdrawNetwork.label}
                          </p>
                          <p className="mt-2 text-[12px] text-[color:var(--text-secondary)]">
                            {t('cryptoAvailable')} :{' '}
                            <span className="num font-mono font-bold text-[color:var(--text-primary)]">
                              {formatNumber(cryptoWithdrawAvailable, cryptoWithdrawDecimals, language)} {cryptoWithdrawAsset}
                            </span>
                          </p>
                          <p className="mt-1 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                            {t('cryptoWithdrawNote')}
                          </p>
                          <p className="mt-1.5 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-2.5 py-2 text-[11px] leading-relaxed text-[color:var(--text-muted)]">
                            {t('wAutoConvertNote')}
                          </p>
                          <div className="mt-3 space-y-2">
                            <p className="text-[12px] font-semibold text-[color:var(--text-primary)]">
                              {t('trustWalletReceiveTitle')}
                            </p>
                            {[
                              tf('trustWalletReceiveStep1', {
                                asset: cryptoWithdrawAsset,
                                network: cryptoWithdrawNetwork.label,
                              }),
                              t('trustWalletReceiveStep2'),
                            ].map((step, index) => (
                              <div key={index} className="flex items-start gap-2.5">
                                <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color:var(--accent-soft)] text-[10px] font-bold text-[color:var(--accent)]">
                                  {index + 1}
                                </span>
                                <p className="text-[11px] leading-relaxed text-[color:var(--text-secondary)]">
                                  {step}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3">
                        <label className="block">
                          <span className="field-label">
                            {t('wAmount')} ({cryptoWithdrawAsset})
                          </span>
                          <div className="relative">
                            <input
                              required
                              type="number"
                              inputMode="decimal"
                              min={cryptoWithdrawAsset === 'USD' ? '1' : '0.001'}
                              max={cryptoWithdrawAvailable > 0 ? cryptoWithdrawAvailable : undefined}
                              step="any"
                              value={cryptoWithdrawAmount}
                              onChange={(event) => setCryptoWithdrawAmount(event.target.value)}
                              className="field num pr-24 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() => setCryptoWithdrawAmount(String(Number(cryptoWithdrawAvailable.toFixed(6))))}
                              disabled={cryptoWithdrawAvailable <= 0}
                              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[color:var(--accent)] disabled:opacity-40"
                            >
                              {t('walletMax')}
                            </button>
                          </div>
                          <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                            min {cryptoWithdrawAsset === 'USD' ? '1' : '0,001'} {cryptoWithdrawAsset}
                          </span>
                          {cryptoWithdrawAmountMicro > 0 &&
                            cryptoWithdrawAmountMicro > Math.round(cryptoWithdrawAvailable * 1_000_000) && (
                            <span className="mt-1 block text-[11px] font-semibold text-[color:var(--negative)]">
                              {t('insufficientBalance')}
                            </span>
                          )}
                        </label>

                        {cryptoSavedForSelection.length > 0 && (
                          <label className="block">
                            <span className="field-label">{t('cryptoSavedAddresses')}</span>
                            <div className="flex gap-2">
                              <select
                                value={cryptoSavedAddressId}
                                onChange={(event) => selectSavedCryptoAddress(event.target.value)}
                                className="field text-[13px]"
                              >
                                <option value="">{t('cryptoSavedAddresses')}…</option>
                                {cryptoSavedForSelection.map((entry) => (
                                  <option key={entry.id} value={entry.id}>
                                    {entry.label} · {entry.address.slice(0, 10)}…{entry.address.slice(-6)}
                                  </option>
                                ))}
                              </select>
                              {cryptoSavedAddressId && (
                                <button
                                  type="button"
                                  onClick={() => void deleteSavedCryptoAddress(cryptoSavedAddressId)}
                                  disabled={busy}
                                  className="btn btn-secondary btn-sm shrink-0"
                                  aria-label={t('cryptoDeleteSavedAddress')}
                                  title={t('cryptoDeleteSavedAddress')}
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          </label>
                        )}

                        <label className="block">
                          <span className="field-label">{t('cryptoAddress')}</span>
                          <div className="relative">
                            <input
                              required
                              minLength={10}
                              maxLength={200}
                              value={cryptoAddress}
                              onChange={(event) => handleCryptoAddressChange(event.target.value)}
                              className="field font-mono pr-20"
                              placeholder={t('cryptoAddressPlaceholder')}
                              spellCheck={false}
                              autoComplete="off"
                            />
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const text = await navigator.clipboard.readText();
                                  if (text.trim()) handleCryptoAddressChange(text.trim());
                                } catch {
                                  // Clipboard read needs permission; paste manually.
                                }
                              }}
                              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-2 py-1 text-[11px] font-semibold text-[color:var(--accent)]"
                            >
                              {t('cryptoPaste')}
                            </button>
                          </div>
                          {cryptoAddress.trim().length > 0 && !cryptoAddressValid && (
                            <span className="mt-1 block text-[11px] font-semibold text-[color:var(--negative)]">
                              {tf('cryptoInvalidAddress', {
                                asset: cryptoWithdrawAsset,
                                network: cryptoWithdrawNetwork.label,
                              })}
                            </span>
                          )}
                          {cryptoDetectedNetworks.length === 1 && (
                            <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
                              {tf('cryptoDetectedNetwork', {
                                network: cryptoDetectedNetworks[0].label,
                              })}
                            </span>
                          )}
                          {cryptoAddressValid && (
                            <span
                              className="mt-1 block text-[11px] font-semibold"
                              style={{ color: 'var(--positive)' }}
                            >
                              ✓{' '}
                              {tf('cryptoValidAddress', { network: cryptoWithdrawNetwork.label })}
                            </span>
                          )}
                        </label>

                        {cryptoAddressValid && !cryptoSavedAddressId && (
                          <div className="flex gap-2">
                            <input
                              maxLength={40}
                              value={cryptoAddressLabel}
                              onChange={(event) => setCryptoAddressLabel(event.target.value)}
                              className="field text-[12px]"
                              placeholder={t('cryptoAddressLabelPlaceholder')}
                              aria-label={t('cryptoAddressLabelPlaceholder')}
                            />
                            <button
                              type="button"
                              onClick={() => void saveCurrentCryptoAddress()}
                              disabled={busy}
                              className="btn btn-secondary btn-sm shrink-0"
                            >
                              {t('cryptoSaveThisAddress')}
                            </button>
                          </div>
                        )}

                        {cryptoWithdrawNetwork.memoLabel && (
                          <label className="block">
                            <span className="field-label">
                              {cryptoWithdrawNetwork.memoLabel}
                              {cryptoWithdrawNetwork.requiresMemo ? ' *' : ''}
                            </span>
                            <input
                              required={cryptoWithdrawNetwork.requiresMemo}
                              maxLength={100}
                              value={cryptoMemo}
                              onChange={(event) => {
                                setCryptoMemo(event.target.value);
                                setCryptoSavedAddressId('');
                              }}
                              className="field font-mono"
                              placeholder={t('cryptoMemoPlaceholder')}
                            />
                          </label>
                        )}

                        {settings && cryptoWithdrawAmountMicro > 0 && (
                          <p className="panel-inset p-3 text-[12px] text-[color:var(--text-secondary)]">
                            {tf('wFee', { pct: String(settings.withdrawalFeePercent) })} :{' '}
                            <span className="num font-mono">
                              {formatNumber(cryptoWithdrawFeeMicro / 1_000_000, cryptoWithdrawDecimals, language)} {cryptoWithdrawAsset}
                            </span>
                            {' · '}
                            {t('wNet')} :{' '}
                            <span className="num font-mono text-[color:var(--text-primary)]">
                              {formatNumber(cryptoWithdrawNetMicro / 1_000_000, cryptoWithdrawDecimals, language)} {cryptoWithdrawAsset}
                            </span>
                          </p>
                        )}

                        <button
                          disabled={
                            busy ||
                            !withdrawalsEnabled ||
                            !cryptoAddressValid ||
                            !cryptoMemo.trim() && cryptoWithdrawNetwork.requiresMemo ||
                            cryptoWithdrawAmountMicro < cryptoMinWithdrawalMicro(cryptoWithdrawAsset) ||
                            cryptoWithdrawAmountMicro > Math.round(cryptoWithdrawAvailable * 1_000_000) ||
                            cryptoWithdrawNetMicro <= 0
                          }
                          className="btn btn-primary w-full"
                        >
                          {t('wSubmitWithdraw')}
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {showLargeQr && cryptoQrUrl && selectedDepositConfig.address && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('cryptoScanTrustWallet')}
          onClick={() => setShowLargeQr(false)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-white p-5 text-center shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={cryptoQrUrl}
              alt={t('cryptoScanTrustWallet')}
              width={320}
              height={320}
              className="mx-auto h-[min(72vw,320px)] w-[min(72vw,320px)]"
            />
            <p className="mt-3 text-sm font-semibold text-neutral-800">
              {cryptoTargetCode} · {cryptoDepositNetwork.label}
            </p>
            <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-neutral-500">
              {selectedDepositConfig.address}
            </p>
            <button
              type="button"
              onClick={() => setShowLargeQr(false)}
              className="btn btn-primary mt-4 w-full"
            >
              {t('wClose')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
