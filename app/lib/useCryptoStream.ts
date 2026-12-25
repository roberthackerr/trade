'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  API_BASE_PATH,
  CRYPTO_ASSETS,
  isCryptoCode,
  type AssetCode,
  type CryptoCode,
  type PairQuote,
} from './fx';
import type { AnyCurrency } from './pairs';

export type StreamSource = 'ws' | 'cb-ws' | 'poll' | 'idle';

export interface LiveTick {
  mid: number;
  bid: number;
  ask: number;
  /** Exchange or arrival timestamp (ms). */
  timestamp: number;
  /** Local arrival timestamp (ms). */
  receivedAt: number;
  /** Direction relative to the previous mid price. */
  dir: 'up' | 'down' | 'flat';
  /** Executed trade size (when emitted from the trade channel). */
  size?: number;
  /** Estimated one-way feed latency in ms (when exchange timestamp available). */
  latencyMs?: number;
}

interface KrakenWsTickerItem {
  symbol?: string;
  bid?: number;
  ask?: number;
  last?: number;
  timestamp?: string;
}

interface KrakenWsTradeItem {
  symbol?: string;
  price?: number;
  qty?: number;
  timestamp?: string;
}

interface KrakenWsMessage {
  channel?: string;
  type?: string;
  data?: (KrakenWsTickerItem & KrakenWsTradeItem)[];
}

interface CoinbaseWsMessage {
  type?: string;
  product_id?: string;
  price?: string;
  best_bid?: string;
  best_ask?: string;
  last_size?: string;
  time?: string;
}

type TickListener = (tick: LiveTick) => void;

function wsSymbolOf(code: CryptoCode): string | null {
  return CRYPTO_ASSETS.find((c) => c.code === code)?.krakenWsSymbol ?? null;
}

function coinbaseProductOf(code: CryptoCode): string {
  return `${code}-USD`;
}

function parseExchTs(raw?: string): number | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/**
 * Ultra-low-latency multi-exchange crypto stream:
 * 1. Primary: Kraken WebSocket v2 (`ticker` with `event_trigger: "bbo"` + `trade` channel)
 *    for instant bid/ask & real executed trade prints with volume.
 * 2. Fast backup WS: Coinbase Exchange public WS (real USD) if Kraken lags > 1.5s.
 * 3. Fallback: 750ms `/api/crypto` HTTP polling while sockets connect or reconnect.
 *
 * Exposes `subscribe(listener)` for zero-React-render canvas updates via rAF,
 * plus throttled React `tick` state for crisp UI price readouts & SELL/BUY buttons.
 */
export function useCryptoStream(
  base: AnyCurrency,
  quote: AnyCurrency,
  quotes: Record<AssetCode, PairQuote> | null
): {
  tick: LiveTick | null;
  source: StreamSource;
  connected: boolean;
  subscribe: (listener: TickListener) => () => void;
} {
  const baseIsCrypto = isCryptoCode(base);
  const quoteIsCrypto = isCryptoCode(quote);
  const hasCryptoLeg = baseIsCrypto || quoteIsCrypto;
  // Any valid pair (crypto, listed market, fiat or MGA) gets a live stream:
  // crypto uses exchange WebSockets, everything else polls the fast ticker.
  const active = base !== quote;

  const [tick, setTick] = useState<LiveTick | null>(null);
  const [source, setSource] = useState<StreamSource>('idle');
  const [connected, setConnected] = useState(false);

  const quotesRef = useRef(quotes);
  useEffect(() => {
    quotesRef.current = quotes;
  }, [quotes]);

  const listenersRef = useRef<Set<TickListener>>(new Set());
  const subscribe = useCallback((listener: TickListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const legPricesRef = useRef<Map<string, { mid: number; bid: number; ask: number }>>(new Map());
  const lastMidRef = useRef<number>(0);
  const lastUiPushRef = useRef<number>(0);
  const pendingUiTimerRef = useRef<number | null>(null);
  const pendingUiTickRef = useRef<LiveTick | null>(null);
  const recomputeRef = useRef<((ts: number, exchTs?: number | null, tradeSize?: number) => void) | null>(null);

  useEffect(() => {
    // Whenever FX quotes finish loading, immediately recompute fiat/MGA crypto crosses
    // if we already received crypto WS prices (prevents blank/delayed start).
    if (quotes && active && legPricesRef.current.size > 0 && lastMidRef.current === 0) {
      recomputeRef.current?.(Date.now());
    }
  }, [quotes, active]);

  useEffect(() => {
    setTick(null);
    lastMidRef.current = 0;
    legPricesRef.current.clear();
    pendingUiTickRef.current = null;
    if (pendingUiTimerRef.current !== null) {
      window.clearTimeout(pendingUiTimerRef.current);
      pendingUiTimerRef.current = null;
    }

    if (!active) {
      setSource('idle');
      setConnected(false);
      recomputeRef.current = null;
      return;
    }

    let disposed = false;
    let krakenWs: WebSocket | null = null;
    let cbWs: WebSocket | null = null;
    let reconnectTimer: number | undefined;
    let pingTimer: number | undefined;
    let watchdogTimer: number | undefined;
    let fallbackTimer: number | undefined;
    let pollTimer: number | undefined;
    let pollPending = false;
    let reconnectDelay = 900;
    let krakenActive = false;
    let cbActive = false;
    let lastKrakenMsgAt = 0;
    let lastCbMsgAt = 0;
    let curSource: StreamSource = 'idle';
    let curConnected = false;

    const setStatus = (nextSource: StreamSource, nextConnected: boolean) => {
      if (disposed) return;
      if (curSource !== nextSource) {
        curSource = nextSource;
        setSource(nextSource);
      }
      if (curConnected !== nextConnected) {
        curConnected = nextConnected;
        setConnected(nextConnected);
      }
    };

    const pushUiTick = (next: LiveTick) => {
      const now = next.receivedAt;
      const elapsed = now - lastUiPushRef.current;
      // Fast UI updates (max ~12 fps) while canvas listeners get EVERY tick immediately.
      if (elapsed >= 80 || lastMidRef.current === 0) {
        lastUiPushRef.current = now;
        pendingUiTickRef.current = null;
        if (pendingUiTimerRef.current !== null) {
          window.clearTimeout(pendingUiTimerRef.current);
          pendingUiTimerRef.current = null;
        }
        setTick(next);
      } else {
        pendingUiTickRef.current = next;
        if (pendingUiTimerRef.current === null) {
          pendingUiTimerRef.current = window.setTimeout(() => {
            pendingUiTimerRef.current = null;
            if (!disposed && pendingUiTickRef.current) {
              lastUiPushRef.current = Date.now();
              setTick(pendingUiTickRef.current);
              pendingUiTickRef.current = null;
            }
          }, Math.max(16, 80 - elapsed));
        }
      }
    };

    const emit = (
      mid: number,
      bid: number,
      ask: number,
      ts: number,
      exchTs?: number | null,
      tradeSize?: number
    ) => {
      if (disposed || !Number.isFinite(mid) || mid <= 0) return;
      const receivedAt = Date.now();
      const prev = lastMidRef.current;
      const dir: LiveTick['dir'] =
        prev > 0 ? (mid > prev ? 'up' : mid < prev ? 'down' : 'flat') : 'flat';
      const latencyMs =
        exchTs && exchTs > 0 ? Math.max(0, Math.min(30_000, receivedAt - exchTs)) : undefined;
      const next: LiveTick = {
        mid,
        bid: bid > 0 ? bid : mid,
        ask: ask > 0 ? ask : mid,
        timestamp: ts,
        receivedAt,
        dir,
        size: tradeSize && tradeSize > 0 ? tradeSize : undefined,
        latencyMs,
      };
      // 1. Instant zero-React-render dispatch to canvas listeners!
      for (const listener of listenersRef.current) {
        listener(next);
      }
      // 2. Smoothly paced React state update for header / SELL / BUY buttons.
      pushUiTick(next);
      lastMidRef.current = mid;
    };

    const computePairFromLegs = (ts: number, exchTs?: number | null, tradeSize?: number) => {
      const qSnap = quotesRef.current;
      const usdMga = qSnap?.USD?.rateMga ?? 0;

      const legOf = (
        code: AnyCurrency
      ): { mid: number; bid: number; ask: number } | null => {
        if (code === 'USD') {
          const directMgaPair =
            (base === 'USD' && quote === 'MGA') || (base === 'MGA' && quote === 'USD');
          const half = directMgaPair ? 0.0018 : 0;
          return { mid: 1, bid: 1 - half, ask: 1 + half };
        }
        if (code === 'MGA') {
          return usdMga > 0
            ? { mid: 1 / usdMga, bid: 1 / usdMga, ask: 1 / usdMga }
            : null;
        }
        if (isCryptoCode(code)) {
          return legPricesRef.current.get(code) ?? null;
        }
        const f = qSnap?.[code];
        if (!f || !(f.rateMga > 0) || !(usdMga > 0)) return null;
        return {
          mid: f.rateMga / usdMga,
          bid: f.bidMga / usdMga,
          ask: f.askMga / usdMga,
        };
      };

      const b = legOf(base);
      const q = legOf(quote);
      if (!b || !q || !(q.mid > 0)) return;
      emit(b.mid / q.mid, b.bid / q.ask, b.ask / q.bid, ts, exchTs, tradeSize);
    };

    recomputeRef.current = computePairFromLegs;

    const codeByKrakenSym = new Map<string, CryptoCode>();
    const codeByCbProd = new Map<string, CryptoCode>();
    const krakenSymbols: string[] = [];
    const cbProducts: string[] = [];

    if (baseIsCrypto) {
      const ks = wsSymbolOf(base);
      if (ks) {
        krakenSymbols.push(ks);
        codeByKrakenSym.set(ks, base);
      }
      const cp = coinbaseProductOf(base);
      cbProducts.push(cp);
      codeByCbProd.set(cp, base);
    }
    if (quoteIsCrypto) {
      const ks = wsSymbolOf(quote);
      if (ks && !krakenSymbols.includes(ks)) {
        krakenSymbols.push(ks);
        codeByKrakenSym.set(ks, quote);
      }
      const cp = coinbaseProductOf(quote);
      if (!cbProducts.includes(cp)) {
        cbProducts.push(cp);
        codeByCbProd.set(cp, quote);
      }
    }

    const startPolling = (intervalMs = 750) => {
      if (disposed || pollTimer !== undefined) return;
      const pollOnce = async () => {
        if (disposed || pollPending) return;
        const now = Date.now();
        if ((krakenActive && now - lastKrakenMsgAt < 4000) || (cbActive && now - lastCbMsgAt < 4000)) {
          return;
        }
        pollPending = true;
        try {
          const res = await fetch(
            `${API_BASE_PATH}/api/crypto?base=${base}&quote=${quote}`,
            { cache: 'no-store' }
          );
          if (!res.ok) return;
          const data = (await res.json()) as {
            mid: number;
            bid: number;
            ask: number;
            timestamp: number;
          };
          if (!disposed && data.mid > 0) {
            const freshWs =
              (krakenActive && Date.now() - lastKrakenMsgAt < 4000) ||
              (cbActive && Date.now() - lastCbMsgAt < 4000);
            if (!freshWs) {
              setStatus('poll', true);
              emit(data.mid, data.bid, data.ask, data.timestamp || Date.now());
            }
          }
        } catch {
          // Keep last tick; next poll retries shortly.
        } finally {
          pollPending = false;
        }
      };
      void pollOnce();
      pollTimer = window.setInterval(() => {
        void pollOnce();
      }, intervalMs);
    };

    const stopPolling = () => {
      if (pollTimer !== undefined) {
        window.clearInterval(pollTimer);
        pollTimer = undefined;
      }
    };

    const closeCoinbase = () => {
      cbActive = false;
      if (cbWs) {
        try {
          cbWs.close();
        } catch {
          // Ignore.
        }
        cbWs = null;
      }
    };

    // Fast backup WebSocket (Coinbase Exchange, real USD ticks)
    const connectCoinbase = () => {
      if (disposed || cbWs || cbProducts.length === 0 || typeof WebSocket === 'undefined') {
        startPolling();
        return;
      }
      try {
        cbWs = new WebSocket('wss://ws-feed.exchange.coinbase.com');
      } catch {
        startPolling();
        return;
      }
      cbWs.onopen = () => {
        if (disposed || !cbWs) return;
        cbWs.send(
          JSON.stringify({
            type: 'subscribe',
            product_ids: cbProducts,
            channels: ['ticker'],
          })
        );
      };
      cbWs.onmessage = (event) => {
        if (disposed) return;
        // Kraken is healthier right now; close Coinbase backup cleanly.
        if (krakenActive && Date.now() - lastKrakenMsgAt < 2500) {
          closeCoinbase();
          return;
        }
        try {
          const msg = JSON.parse(String(event.data)) as CoinbaseWsMessage;
          if (msg.type !== 'ticker' || !msg.product_id) return;
          const code = codeByCbProd.get(msg.product_id);
          if (!code) return;
          const price = Number(msg.price);
          const bid = Number(msg.best_bid);
          const ask = Number(msg.best_ask);
          const mid = price > 0 ? price : bid > 0 && ask > 0 ? (bid + ask) / 2 : 0;
          if (!(mid > 0)) return;
          const exchTs = parseExchTs(msg.time);
          const now = Date.now();
          lastCbMsgAt = now;
          cbActive = true;
          setStatus('cb-ws', true);
          stopPolling();
          legPricesRef.current.set(code, {
            mid,
            bid: bid > 0 ? bid : mid,
            ask: ask > 0 ? ask : mid,
          });
          const tradeSize = Number(msg.last_size);
          computePairFromLegs(exchTs ?? now, exchTs, tradeSize > 0 ? tradeSize : undefined);
        } catch {
          // Ignore malformed frame.
        }
      };
      cbWs.onerror = () => {
        if (!disposed) {
          cbActive = false;
          startPolling();
        }
      };
      cbWs.onclose = () => {
        cbActive = false;
        cbWs = null;
        if (!disposed && !krakenActive) startPolling();
      };
    };

    // Primary WebSocket: Kraken v2 (`event_trigger: "bbo"` + `trade`)
    const connectKraken = () => {
      if (disposed || krakenSymbols.length === 0 || typeof WebSocket === 'undefined') {
        connectCoinbase();
        return;
      }
      try {
        krakenWs = new WebSocket('wss://ws.kraken.com/v2');
      } catch {
        connectCoinbase();
        return;
      }

      // Fast failover: if Kraken hasn't pushed a real tick in 1.4s, spin up Coinbase WS + poll immediately.
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      fallbackTimer = window.setTimeout(() => {
        if (!disposed && (!krakenActive || Date.now() - lastKrakenMsgAt > 2000)) {
          connectCoinbase();
          startPolling();
        }
      }, 1400);

      krakenWs.onopen = () => {
        if (disposed || !krakenWs) return;
        reconnectDelay = 900;
        // 1) BBO ticker → fires instantly on every best bid/ask change
        krakenWs.send(
          JSON.stringify({
            method: 'subscribe',
            params: {
              channel: 'ticker',
              symbol: krakenSymbols,
              event_trigger: 'bbo',
            },
          })
        );
        // 2) Trade channel → real executed prints with exact qty & exchange timestamp
        krakenWs.send(
          JSON.stringify({
            method: 'subscribe',
            params: {
              channel: 'trade',
              symbol: krakenSymbols,
            },
          })
        );
        // Keepalive ping every 20s to avoid zombie sockets on mobile networks
        if (pingTimer) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (krakenWs && krakenWs.readyState === WebSocket.OPEN) {
            krakenWs.send(JSON.stringify({ method: 'ping' }));
          }
        }, 20_000);
      };

      krakenWs.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(String(event.data)) as KrakenWsMessage;
          const now = Date.now();
          if (msg.channel === 'heartbeat' || msg.channel === 'pong') {
            lastKrakenMsgAt = Math.max(lastKrakenMsgAt, now - 1000);
            return;
          }
          if ((msg.channel !== 'ticker' && msg.channel !== 'trade') || !Array.isArray(msg.data)) {
            return;
          }

          let updated = false;
          let latestExchTs: number | null = null;
          let latestSize: number | undefined;

          for (const item of msg.data) {
            if (!item.symbol) continue;
            const code = codeByKrakenSym.get(item.symbol);
            if (!code) continue;
            const exchTs = parseExchTs(item.timestamp);
            if (exchTs && (!latestExchTs || exchTs > latestExchTs)) latestExchTs = exchTs;

            if (msg.channel === 'trade') {
              const price = Number(item.price);
              if (!(price > 0)) continue;
              const prev = legPricesRef.current.get(code);
              const qty = Number(item.qty);
              if (qty > 0) latestSize = qty;
              // Keep tight BBO spread around the new trade print
              const halfSpread =
                prev && prev.ask > prev.bid && prev.mid > 0
                  ? Math.min(prev.mid * 0.002, (prev.ask - prev.bid) / 2)
                  : 0;
              legPricesRef.current.set(code, {
                mid: price,
                bid: halfSpread > 0 ? Math.min(price, prev?.bid ?? price - halfSpread) : price,
                ask: halfSpread > 0 ? Math.max(price, prev?.ask ?? price + halfSpread) : price,
              });
              updated = true;
            } else {
              const last = Number(item.last);
              const bid = Number(item.bid);
              const ask = Number(item.ask);
              const mid =
                bid > 0 && ask > 0
                  ? (bid + ask) / 2
                  : last > 0
                    ? last
                    : 0;
              if (!(mid > 0)) continue;
              legPricesRef.current.set(code, {
                mid,
                bid: bid > 0 ? bid : mid,
                ask: ask > 0 ? ask : mid,
              });
              updated = true;
            }
          }

          if (updated) {
            krakenActive = true;
            lastKrakenMsgAt = now;
            setStatus('ws', true);
            stopPolling();
            if (cbWs) closeCoinbase();
            computePairFromLegs(latestExchTs ?? now, latestExchTs, latestSize);
          }
        } catch {
          // Ignore malformed frame.
        }
      };

      krakenWs.onerror = () => {
        if (!disposed) {
          krakenActive = false;
          connectCoinbase();
          startPolling();
        }
      };

      krakenWs.onclose = () => {
        krakenActive = false;
        krakenWs = null;
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = undefined;
        }
        if (disposed) return;
        connectCoinbase();
        startPolling();
        reconnectTimer = window.setTimeout(() => {
          reconnectDelay = Math.min(reconnectDelay * 1.6, 8_000);
          connectKraken();
        }, reconnectDelay);
      };

      // Zombie watchdog: if Kraken goes completely silent for > 12s, recycle it.
      if (watchdogTimer) window.clearInterval(watchdogTimer);
      watchdogTimer = window.setInterval(() => {
        if (disposed) return;
        const now = Date.now();
        if (krakenWs && krakenActive && now - lastKrakenMsgAt > 12_000) {
          try {
            krakenWs.close();
          } catch {
            // Ignore.
          }
        }
      }, 4_000);
    };

    if (hasCryptoLeg) {
      connectKraken();
    } else {
      // Listed markets and fiat pairs have no public tick WebSocket:
      // fast HTTP polling against the server ticker.
      startPolling(800);
    }

    return () => {
      disposed = true;
      recomputeRef.current = null;
      stopPolling();
      closeCoinbase();
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      if (watchdogTimer) window.clearInterval(watchdogTimer);
      if (pingTimer) window.clearInterval(pingTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (pendingUiTimerRef.current !== null) {
        window.clearTimeout(pendingUiTimerRef.current);
        pendingUiTimerRef.current = null;
      }
      if (krakenWs) {
        try {
          krakenWs.close();
        } catch {
          // Ignore close errors.
        }
      }
    };
  }, [active, base, quote, baseIsCrypto, quoteIsCrypto, hasCryptoLeg]);

  return { tick, source, connected, subscribe };
}
