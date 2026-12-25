'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  API_BASE_PATH,
  CORRIDORS,
  type AssetCode,
  type CurrencyCode,
  type FxSnapshotResponse,
  type PairQuote,
} from '../lib/fx';
import { isAnyCurrency, isWalletCurrency, parsePairInput, type AnyCurrency } from '../lib/pairs';

interface MarketContextValue {
  quotes: Record<AssetCode, PairQuote> | null;
  loading: boolean;
  /** Raw error message when the first load fails; cleared on success. */
  error: string | null;
  lastUpdated: number | null;
  refresh: () => void;
  selectedCurrency: CurrencyCode;
  selectCurrency: (code: CurrencyCode) => void;
  /** Tradable pair: 1 base = price quote (e.g. USD/EUR). */
  pairBase: AnyCurrency;
  pairQuote: AnyCurrency;
  selectPair: (base: AnyCurrency, quote: AnyCurrency) => void;
  swapPair: () => void;
  /** User's own wallet currency (MGA by default when never picked). */
  walletCurrency: AnyCurrency;
  setWalletCurrency: (code: AnyCurrency) => void;
}

const MarketContext = createContext<MarketContextValue | null>(null);

const STORAGE_KEY = 'arx-mga-currency';
const PAIR_STORAGE_KEY = 'arx-pair-v1';
const WALLET_CURRENCY_STORAGE_KEY = 'arx-wallet-currency-v1';

function isCurrencyCode(value: string | null): value is CurrencyCode {
  return !!value && CORRIDORS.some((c) => c.code === value);
}

export function MarketProvider({ children }: { children: ReactNode }) {
  const [quotes, setQuotes] = useState<Record<AssetCode, PairQuote> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [selectedCurrency, setSelectedCurrency] = useState<CurrencyCode>('USD');
  const [pairBase, setPairBase] = useState<AnyCurrency>('BTC');
  const [pairQuote, setPairQuote] = useState<AnyCurrency>('USD');
  // Own wallet currency: MGA by default, persisted server-side for signed-in
  // users and in localStorage as a guest fallback.
  const [walletCurrency, setWalletCurrencyState] = useState<AnyCurrency>('MGA');
  const mounted = useRef(true);
  const retryCount = useRef(0);
  const pairPrefsReadyRef = useRef(false);
  const pairUserRef = useRef(false);

  const savePairPreference = useCallback((base: AnyCurrency, quote: AnyCurrency) => {
    try {
      window.localStorage.setItem(PAIR_STORAGE_KEY, JSON.stringify({ base, quote }));
    } catch {
      // Persistence is optional.
    }
    if (pairUserRef.current) {
      void fetch(`${API_BASE_PATH}/api/preferences`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pairBase: base, pairQuote: quote }),
        cache: 'no-store',
        keepalive: true,
      }).catch(() => {
        // The in-memory pair still applies for this session.
      });
    }
  }, []);

  const persistPair = useCallback(
    (base: AnyCurrency, quote: AnyCurrency) => {
      if (pairPrefsReadyRef.current) savePairPreference(base, quote);
    },
    [savePairPreference],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Default pair is BTC/USD. `?pair=XXX` deep links focus a currency while
  // keeping USD as the quote, and `?pair=BASEQUOTE` (e.g. EURUSD) selects an
  // exact pair (validated against the tradable asset list).
  useEffect(() => {
    try {
      const savedWallet = window.localStorage.getItem(WALLET_CURRENCY_STORAGE_KEY);
      if (isWalletCurrency(savedWallet)) setWalletCurrencyState(savedWallet);
    } catch {
      // Guest preference is optional.
    }
    try {
      const params = new URLSearchParams(window.location.search);
      // Canonical deep link is ?pair=BASEQUOTE (e.g. pair=BTCUSD). Legacy ?c=
      // shared links are still resolved once and rewritten to ?pair= by /chart.
      const rawUrl = (params.get('pair') ?? params.get('c'))?.toUpperCase() ?? null;
      const parsedUrl = parsePairInput(rawUrl ?? '');
      if (parsedUrl) {
        setPairBase(parsedUrl.base);
        setPairQuote(parsedUrl.quote);
        if (isCurrencyCode(parsedUrl.base)) setSelectedCurrency(parsedUrl.base);
        else if (rawUrl === 'USD') setSelectedCurrency('USD');
        return;
      }
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (isCurrencyCode(saved)) {
        setSelectedCurrency(saved);
        if (saved !== 'USD') {
          setPairBase(saved);
          setPairQuote((quote) => (quote === saved ? 'MGA' : quote));
        }
      }
    } catch {
      // Storage / URL access is optional.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const urlParams = new URLSearchParams(window.location.search);
    const rawUrl = (urlParams.get('pair') ?? urlParams.get('c'))?.toUpperCase() ?? null;
    const parsedUrl = parsePairInput(rawUrl ?? '');
    const hasUrlPair = !!parsedUrl;
    (async () => {
      try {
        // Check the session first so guests don't trigger a 401 in console.
        // Retry transient failures so a slow edge never resets user prefs.
        let meData: { user?: unknown } | null = null;
        let sessionUnavailable = false;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const meRes = await fetch(`${API_BASE_PATH}/api/auth/me`, { cache: 'no-store' });
            if (meRes.status === 401) break;
            if (meRes.ok) {
              meData = (await meRes.json()) as { user?: unknown };
              break;
            }
          } catch {
            // Network hiccup: retry below.
          }
          if (cancelled) return;
          if (attempt < 2) {
            await new Promise((resolve) => window.setTimeout(resolve, 1200 * (attempt + 1)));
          } else {
            sessionUnavailable = true;
          }
        }
        // When the session check is unavailable, skip server prefs and fall
        // through to the guest localStorage pair below instead of returning.
        const res = !sessionUnavailable && meData?.user
          ? await fetch(`${API_BASE_PATH}/api/preferences`, { cache: 'no-store' })
          : null;
        if (res?.ok) {
          const data = (await res.json()) as {
            pairBase?: string;
            pairQuote?: string;
            walletCurrency?: string;
          };
          if (!cancelled && isWalletCurrency(data.walletCurrency)) {
            setWalletCurrencyState(data.walletCurrency);
            try {
              window.localStorage.setItem(WALLET_CURRENCY_STORAGE_KEY, data.walletCurrency);
            } catch {
              // Persistence is optional.
            }
          }
          if (!cancelled && isAnyCurrency(data.pairBase) && isAnyCurrency(data.pairQuote)) {
            pairUserRef.current = true;
            if (!hasUrlPair && data.pairBase !== data.pairQuote) {
              setPairBase(data.pairBase);
              setPairQuote(data.pairQuote);
              if (isCurrencyCode(data.pairBase)) setSelectedCurrency(data.pairBase);
            } else if (hasUrlPair && parsedUrl) {
              // The deep link wins this visit; remember it for future reloads.
              savePairPreference(parsedUrl.base, parsedUrl.quote);
            }
          }
        }
      } catch {
        // Fall through to the guest preference below.
      }
      if (cancelled) return;
      pairPrefsReadyRef.current = true;
      if (hasUrlPair && parsedUrl) {
        // Guests remember the deep-linked pair too.
        if (!pairUserRef.current) savePairPreference(parsedUrl.base, parsedUrl.quote);
        return;
      }
      if (!pairUserRef.current) {
        try {
          const raw = window.localStorage.getItem(PAIR_STORAGE_KEY);
          if (raw) {
            const saved = JSON.parse(raw) as { base?: string; quote?: string };
            if (isAnyCurrency(saved.base) && isAnyCurrency(saved.quote) && saved.base !== saved.quote) {
              setPairBase(saved.base);
              setPairQuote(saved.quote);
              if (isCurrencyCode(saved.base)) setSelectedCurrency(saved.base);
            }
          }
        } catch {
          // Guest preference is optional.
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [savePairPreference]);

  const selectCurrency = useCallback(
    (code: CurrencyCode) => {
      if (!isCurrencyCode(code)) return;
      setSelectedCurrency(code);
      setPairBase(code);
      setPairQuote((quote) => (quote === code ? 'MGA' : quote));
      persistPair(code, pairQuote === code ? 'MGA' : pairQuote);
      try {
        window.localStorage.setItem(STORAGE_KEY, code);
      } catch {
        // Persistence is optional.
      }
    },
    [pairQuote, persistPair],
  );

  const selectPair = useCallback(
    (base: AnyCurrency, quote: AnyCurrency) => {
      if (base === quote) return;
      setPairBase(base);
      setPairQuote(quote);
      persistPair(base, quote);
    },
    [persistPair],
  );

  const swapPair = useCallback(() => {
    setPairBase(pairQuote);
    setPairQuote(pairBase);
    persistPair(pairQuote, pairBase);
  }, [pairBase, pairQuote, persistPair]);

  const setWalletCurrency = useCallback((code: AnyCurrency) => {
    if (!isWalletCurrency(code)) return;
    setWalletCurrencyState(code);
    try {
      window.localStorage.setItem(WALLET_CURRENCY_STORAGE_KEY, code);
    } catch {
      // Persistence is optional.
    }
    // Persist server-side for signed-in users (401 for guests is ignored).
    void fetch(`${API_BASE_PATH}/api/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ walletCurrency: code }),
      cache: 'no-store',
      keepalive: true,
    }).catch(() => {
      // The in-memory wallet currency still applies for this session.
    });
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE_PATH}/api/fx`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as FxSnapshotResponse;
      if (!mounted.current) return;
      setQuotes(data.quotes);
      setLastUpdated(data.timestamp);
      setError(null);
      retryCount.current = 0;
    } catch (err) {
      if (!mounted.current) return;
      setError(err instanceof Error ? err.message : 'FX fetch failed');
      // A cold edge or a transient upstream hiccup should not leave the app
      // showing "—" for a whole minute: retry quickly, then fall back to
      // the regular polling interval.
      if (retryCount.current < 3) {
        retryCount.current += 1;
        window.setTimeout(() => {
          if (mounted.current) void refresh();
        }, 2500 * retryCount.current);
      }
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 15_000);
    return () => clearInterval(id);
  }, [refresh]);

  return (
    <MarketContext.Provider
      value={{
        quotes,
        loading,
        error,
        lastUpdated,
        refresh,
        selectedCurrency,
        selectCurrency,
        pairBase,
        pairQuote,
        selectPair,
        swapPair,
        walletCurrency,
        setWalletCurrency,
      }}
    >
      {children}
    </MarketContext.Provider>
  );
}

export function useMarket() {
  const ctx = useContext(MarketContext);
  if (!ctx) throw new Error('useMarket must be used within MarketProvider');
  return ctx;
}
