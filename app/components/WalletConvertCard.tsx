'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import { API_BASE_PATH, CORRIDORS, CRYPTO_ASSETS, formatNumber } from '../lib/fx';
import { WALLET_CURRENCIES, currencyMeta, pairRate, type AnyCurrency } from '../lib/pairs';

const DESTINATION_CURRENCIES: AnyCurrency[] = [
  'MGA',
  ...(CORRIDORS.map((c) => c.code) as AnyCurrency[]),
  ...(CRYPTO_ASSETS.map((c) => c.code) as AnyCurrency[]),
];

interface ConvertResponse {
  error?: string;
  toAmount?: number;
  toCurrency?: string;
  balances?: Record<string, number>;
}

function fmtAmount(code: AnyCurrency, value: number, language: 'mg' | 'fr' | 'en'): string {
  if (code === 'MGA') return formatNumber(value, 0, language);
  const decimals = Math.abs(value) >= 100 ? 2 : Math.abs(value) >= 1 ? 4 : 6;
  return formatNumber(value, decimals, language);
}

/**
 * Real wallet conversion: pick your own wallet currency (MGA by default),
 * then convert any held balance (MGA, USD from a crypto deposit, BTC...)
 * into another currency at the live server rate.
 */
export default function WalletConvertCard() {
  const { t, tf, language } = useLanguage();
  const { walletCurrency, setWalletCurrency, quotes } = useMarket();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [balances, setBalances] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [fromCurrency, setFromCurrency] = useState<AnyCurrency>('USD');
  const [toCurrency, setToCurrency] = useState<AnyCurrency>('MGA');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const toTouchedRef = useMemo(() => ({ current: false }), []);
  const seededRef = useMemo(() => ({ current: false }), []);

  const loadBalances = useCallback(async () => {
    try {
      const meRes = await fetch(`${API_BASE_PATH}/api/auth/me`, { cache: 'no-store' });
      if (meRes.status === 401) {
        setSignedIn(false);
        setBalances({});
        setError('');
        return;
      }
      if (!meRes.ok) throw new Error(`HTTP ${meRes.status}`);
      const me = (await meRes.json()) as { user?: { wallet_currency?: string } | null };
      if (!me?.user) {
        setSignedIn(false);
        setBalances({});
        setError('');
        return;
      }
      setSignedIn(true);
      const res = await fetch(`${API_BASE_PATH}/api/trade`, { cache: 'no-store' });
      if (res.status === 401) {
        setSignedIn(false);
        setBalances({});
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { balances?: Record<string, number> };
      setBalances(data.balances ?? {});
      setError('');
    } catch (cause) {
      // Transient network/5xx errors keep the current session state and retry.
      setError(cause instanceof Error ? cause.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBalances();
    // Guests are definitively signed out (401) — don't keep polling auth.
    if (signedIn === false) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadBalances();
    }, 5000);
    return () => window.clearInterval(id);
  }, [loadBalances, signedIn]);

  // Default destination is the user's own wallet currency until they pick
  // an explicit target; default source is the first funded foreign balance
  // (e.g. USD credited by a crypto deposit).
  useEffect(() => {
    if (!toTouchedRef.current) setToCurrency(walletCurrency);
  }, [walletCurrency, toTouchedRef]);

  const sourceCurrencies = useMemo(() => {
    const codes = Object.entries(balances)
      .filter(([, value]) => value > 0)
      .map(([code]) => code as AnyCurrency);
    const withDefaults = Array.from(new Set<AnyCurrency>([fromCurrency, ...codes]));
    return withDefaults;
  }, [balances, fromCurrency]);

  useEffect(() => {
    if (seededRef.current || loading) return;
    const funded = Object.entries(balances)
      .filter(([, value]) => value > 0)
      .map(([code]) => code as AnyCurrency);
    const preferred =
      funded.find((code) => code === walletCurrency) ?? funded[0] ?? walletCurrency;
    setFromCurrency(preferred);
    seededRef.current = true;
  }, [balances, loading, walletCurrency]);

  const available = balances[fromCurrency] ?? 0;
  const parsedAmount = useMemo(() => {
    const v = Number(amount.replace(',', '.').replace(/[^\s\d.]/g, ''));
    return Number.isFinite(v) && v > 0 ? v : 0;
  }, [amount]);

  // Estimated received amount at the live SELL (bid) rate — the same rate the
  // server executes with — for the typed amount (or the full balance).
  const estimatedReceived = useMemo(() => {
    const amt = parsedAmount > 0 ? parsedAmount : available;
    if (amt <= 0 || fromCurrency === toCurrency) return null;
    const pair = pairRate(quotes, fromCurrency, toCurrency);
    if (!pair || !(pair.bid > 0)) return null;
    return { amount: amt * pair.bid, rate: pair.bid };
  }, [parsedAmount, available, fromCurrency, toCurrency, quotes]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || available <= 0) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`${API_BASE_PATH}/api/wallet/convert`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromCurrency,
          toCurrency,
          ...(parsedAmount > 0 ? { amount: parsedAmount } : {}),
        }),
      });
      const raw = await response.text();
      let data: ConvertResponse | null = null;
      try {
        data = raw ? (JSON.parse(raw) as ConvertResponse) : null;
      } catch {
        data = null;
      }
      if (!response.ok) {
        throw new Error(data?.error ?? `Erreur HTTP ${response.status}`);
      }
      if (data?.balances) setBalances(data.balances);
      else await loadBalances();
      setAmount('');
      const received = data?.toAmount ?? 0;
      setNotice(
        `✓ +${fmtAmount(toCurrency, received, language)} ${toCurrency} (${fromCurrency} → ${toCurrency})`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Conversion impossible.');
    } finally {
      setBusy(false);
    }
  }

  function swap() {
    setFromCurrency(toCurrency);
    setToCurrency(fromCurrency);
    toTouchedRef.current = true;
  }

  if (signedIn === false) {
    return (
      <section className="panel panel-pad">
        <h2 className="text-base font-semibold text-[color:var(--text-primary)]">
          {t('walletConvertTitle')}
        </h2>
        <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--text-muted)]">
          {t('walletCurrencyHint')}
        </p>
        <a
          href="/login?next=%2Fconvert"
          className="btn btn-primary btn-sm mt-3 no-underline"
        >
          {t('signIn')}
        </a>
      </section>
    );
  }

  return (
    <section className="panel panel-pad">
      <h2 className="text-base font-semibold text-[color:var(--text-primary)]">
        {t('walletConvertTitle')}
      </h2>
      <p className="mt-1 text-[12px] leading-relaxed text-[color:var(--text-muted)]">
        {t('walletConvertHint')}
      </p>

      <form onSubmit={submit} className="mt-4 space-y-3">
        <label className="block">
          <span className="field-label">{t('walletCurrency')}</span>
          <select
            value={walletCurrency}
            onChange={(e) => setWalletCurrency(e.target.value as AnyCurrency)}
            className="field text-[14px]"
          >
            {WALLET_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {currencyMeta(code)?.flag ?? ''} {code}
                {code === 'MGA' ? ' — Ar' : ''}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-[11px] text-[color:var(--text-muted)]">
            {t('walletCurrencyHint')}
          </span>
        </label>

        <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr]">
          <label className="block">
            <span className="field-label">{t('convertFromLabel')}</span>
            <select
              value={fromCurrency}
              onChange={(e) => setFromCurrency(e.target.value as AnyCurrency)}
              className="field text-[14px]"
              disabled={loading}
            >
              {sourceCurrencies.map((code) => (
                <option key={code} value={code}>
                  {code} · {fmtAmount(code, balances[code] ?? 0, language)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={swap}
            aria-label="Swap"
            title="Swap"
            className="mx-auto grid h-10 w-10 place-items-center self-end rounded-xl border border-[color:var(--border-subtle)] text-[color:var(--accent)]"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 7h13M13 3l4 4-4 4M20 17H7M11 21l-4-4 4-4" />
            </svg>
          </button>
          <label className="block">
            <span className="field-label">{t('convertToLabel')}</span>
            <select
              value={toCurrency}
              onChange={(e) => {
                toTouchedRef.current = true;
                setToCurrency(e.target.value as AnyCurrency);
              }}
              className="field text-[14px]"
            >
              {DESTINATION_CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {currencyMeta(code)?.flag ?? ''} {code}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block">
          <span className="field-label">
            {t('amountLabel')} ({fromCurrency}) · {t('liveValue')}:{' '}
            {fmtAmount(fromCurrency, available, language)} {fromCurrency}
          </span>
          <div className="flex gap-2">
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={fmtAmount(fromCurrency, available, language)}
              className="field num min-w-0 flex-1 font-mono"
            />
            <button
              type="button"
              onClick={() => setAmount(String(available))}
              className="btn btn-secondary btn-sm shrink-0"
            >
              {t('walletMax')}
            </button>
          </div>
        </label>

        {estimatedReceived && (
          <p className="num flex items-baseline justify-between gap-2 text-[11.5px] text-[color:var(--text-muted)]">
            <span>{t('convertEstimated')}</span>
            <span className="font-mono font-bold text-[color:var(--text-primary)]">
              ≈ {fmtAmount(toCurrency, estimatedReceived.amount, language)} {toCurrency}
              <span className="ml-2 font-normal text-[color:var(--text-muted)]">
                1 {fromCurrency} = {fmtAmount(toCurrency, estimatedReceived.rate, language)} {toCurrency}
              </span>
            </span>
          </p>
        )}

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
        {notice && (
          <p
            role="status"
            className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
            style={{
              borderColor: 'color-mix(in srgb, var(--positive) 30%, transparent)',
              background: 'color-mix(in srgb, var(--positive) 8%, transparent)',
              color: 'var(--text-primary)',
            }}
          >
            {notice}
          </p>
        )}

        <button
          type="submit"
          disabled={busy || loading || signedIn === null || available <= 0 || fromCurrency === toCurrency}
          className="btn btn-primary w-full disabled:opacity-50"
        >
          {busy ? t('convertConverting') : tf('convertAction', { from: fromCurrency, to: toCurrency })}
        </button>
        <p className="text-[11px] text-[color:var(--text-muted)]">
          {t('wMyAssets')}:{' '}
          {Object.entries(balances)
            .filter(([, v]) => v > 0)
            .map(([code, v]) => `${fmtAmount(code as AnyCurrency, v, language)} ${code}`)
            .join(' · ') || '—'}
        </p>
      </form>
    </section>
  );
}
