'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  API_BASE_PATH,
  formatNumber,
  isCryptoCode,
  isMarketCode,
  marketMeta,
  type HistoryPoint,
  type HistoryResponse,
} from '../lib/fx';
import { pairDecimals, type AnyCurrency } from '../lib/pairs';
import type { LiveTick, StreamSource } from '../lib/useCryptoStream';

export type LiveChartRange = 'live' | 'today' | '7d' | '1m' | '3m';

interface LiveChartProps {
  base: AnyCurrency;
  quote: AnyCurrency;
  todayStyle?: ChartStyle;
  liveStyle?: ChartStyle;
  range: LiveChartRange;
  pairRateNow: number;
  lastUpdated: number | null;
  liveBid?: number;
  liveAsk?: number;
  latencyMs?: number;
  streamSource?: StreamSource;
  streamDir?: 'up' | 'down' | 'flat';
  /** True 24h change % of the displayed pair (from /api/fx). */
  change24hPct?: number | null;
  /** Zero-lag tick subscription from useCryptoStream (bypasses React render cascade). */
  subscribeTick?: (listener: (tick: LiveTick) => void) => () => void;
  /** Top clearance for floating overlays (px). Defaults to 74 for legacy overlay mode. */
  topPadPx?: number;
  /** Bottom clearance for the trading execution dock (px). */
  bottomPadPx?: number;
  /** Render compactly inside another panel: settings open as a centered modal. */
  embedded?: boolean;
}

interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number;
}

interface CandleAnim {
  pairKey: string;
  t: number;
  from: { o: number; h: number; l: number; c: number };
  to: { o: number; h: number; l: number; c: number };
  start: number;
  duration: number;
  pulseStart: number;
  pulseDuration: number;
}

function sampleCandleAnim(
  anim: CandleAnim | null,
  now: number,
): { o: number; h: number; l: number; c: number } | null {
  if (!anim) return null;
  const p = Math.min(1, Math.max(0, (now - anim.start) / anim.duration));
  const e = 1 - Math.pow(1 - p, 3);
  return {
    o: anim.from.o + (anim.to.o - anim.from.o) * e,
    h: anim.from.h + (anim.to.h - anim.from.h) * e,
    l: anim.from.l + (anim.to.l - anim.from.l) * e,
    c: anim.from.c + (anim.to.c - anim.from.c) * e,
  };
}

interface RawHistPoint {
  t: number;
  rate: number;
  o?: number;
  h?: number;
  l?: number;
  c?: number;
  v?: number;
}

type ChartStyle = 'candles' | 'line' | 'area' | 'bars';

type DrawTool = 'cursor' | 'hline' | 'trend';

interface ChartDrawing {
  id: string;
  kind: 'hline' | 'trend';
  color: string;
  /** Horizontal line price level. */
  price?: number;
  /** Trend line endpoints (epoch ms + price). */
  t1?: number;
  p1?: number;
  t2?: number;
  p2?: number;
}

const DRAW_COLORS = ['#f59e0b', '#38bdf8', '#a78bfa', '#34d399', '#fb7185'];

const drawingsStorageKey = (base: string, quote: string) =>
  `arx-chart-drawings-v1:${base}/${quote}`;
type PresetId = 'tv' | 'emerald' | 'gold' | 'violet';

const PRESETS: Record<PresetId, { up: string; down: string }> = {
  tv: { up: '#26a69a', down: '#ef5350' },
  emerald: { up: '#34d399', down: '#fb7185' },
  gold: { up: '#eab308', down: '#94a3b8' },
  violet: { up: '#a78bfa', down: '#f472b6' },
};

const STYLE_STORAGE_KEY = 'arx-chart-style-v1';
const TOP_PAD = 74;
const TIME_AXIS_H = 26;
const TZ = 'Indian/Antananarivo';
const LIVE_BUCKET_MS = 60_000;
const MAX_LIVE_BUFFER = 1200;
const MIN_VISIBLE_COUNT = 3;

interface ChartPrefs {
  style: ChartStyle;
  preset: PresetId;
  grid: boolean;
  lastLine: boolean;
  volume: boolean;
  ma: boolean;
  spread: boolean;
}

const DEFAULT_PREFS: ChartPrefs = {
  style: 'candles',
  preset: 'tv',
  grid: true,
  lastLine: true,
  volume: true,
  ma: false,
  spread: true,
};

function formatVal(v: number, language: 'mg' | 'fr' | 'en', fixedDecimals?: number): string {
  if (!Number.isFinite(v) || v <= 0) return '—';
  const decimals =
    typeof fixedDecimals === 'number'
      ? fixedDecimals
      : v >= 1000
        ? 2
        : v >= 0.01
          ? 5
          : 6;
  return formatNumber(v, decimals, language);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function crisp(v: number): number {
  return Math.round(v) + 0.5;
}

function computeEma(candles: Candle[], period: number): (number | null)[] {
  if (candles.length === 0) return [];
  const k = 2 / (period + 1);
  const out: (number | null)[] = [];
  let ema: number | null = null;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i].c;
    ema = ema === null ? c : c * k + ema * (1 - k);
    out.push(i + 1 >= Math.min(period, 4) ? ema : null);
  }
  return out;
}

function parseHistoryPoints(points: HistoryPoint[]): RawHistPoint[] {
  return points
    .map((p) => ({
      t: Date.parse(p.date),
      rate: p.rate,
      o: p.o,
      h: p.h,
      l: p.l,
      c: p.c,
      v: p.v,
    }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.rate) && p.rate > 0)
    .sort((a, b) => a.t - b.t);
}

function aggregateToCandles(
  points: { t: number; v: number; o?: number; h?: number; l?: number; c?: number; vol?: number }[],
  bucketMs: number,
  options?: { chainOpen?: boolean; fillGaps?: boolean; maxCandles?: number }
): Candle[] {
  const buckets = new Map<number, Candle>();
  // Defensive chronological sort: bucket open/close are first/last points seen,
  // so unsorted input (mixed exchange clocks) would shuffle candle extremes.
  const ordered = [...points].sort((a, b) => a.t - b.t);
  for (const p of ordered) {
    if (!(p.v > 0)) continue;
    const bucket = Math.floor(p.t / bucketMs) * bucketMs;
    const po = p.o && p.o > 0 ? p.o : p.v;
    const pc = p.c && p.c > 0 ? p.c : p.v;
    const ph = p.h && p.h > 0 ? Math.max(p.h, po, pc) : Math.max(po, pc);
    const pl = p.l && p.l > 0 ? Math.min(p.l, po, pc) : Math.min(po, pc);
    const existing = buckets.get(bucket);
    if (!existing) {
      buckets.set(bucket, { t: bucket, o: po, h: ph, l: pl, c: pc, v: p.vol ?? 0 });
    } else {
      existing.c = pc;
      existing.h = Math.max(existing.h, ph);
      existing.l = Math.min(existing.l, pl);
      existing.v = (existing.v ?? 0) + (p.vol ?? 0);
    }
  }
  const raw = [...buckets.values()].sort((a, b) => a.t - b.t);
  if (raw.length === 0) return raw;

  // Chain open price to previous close & optionally fill small uniform time gaps
  // so candles sit on a strictly regular time axis (TradingView behavior).
  const out: Candle[] = [];
  const maxCandles = options?.maxCandles ?? 240;
  for (let i = 0; i < raw.length; i++) {
    const cur = raw[i];
    const prev = out[out.length - 1];
    if (prev && options?.fillGaps) {
      const gapSlots = Math.round((cur.t - prev.t) / bucketMs) - 1;
      if (gapSlots > 0 && gapSlots <= 24) {
        for (let g = 1; g <= gapSlots; g++) {
          out.push({
            t: prev.t + g * bucketMs,
            o: prev.c,
            h: prev.c,
            l: prev.c,
            c: prev.c,
            v: 0,
          });
        }
      }
    }
    if (prev && options?.chainOpen) {
      const chainedO = prev.c;
      out.push({
        t: cur.t,
        o: chainedO,
        h: Math.max(cur.h, chainedO, cur.c),
        l: Math.min(cur.l, chainedO, cur.c),
        c: cur.c,
        v: cur.v,
      });
    } else {
      out.push(cur);
    }
  }
  return out.length > maxCandles ? out.slice(-maxCandles) : out;
}

type DragState =
  | {
      mode: 'plot';
      startX: number;
      startY: number;
      startEnd: number;
      stepX0: number;
      yMin0: number;
      ySpan0: number;
      allowYPairPan: boolean;
    }
  | {
      mode: 'price-zoom';
      startY: number;
      yMin0: number;
      ySpan0: number;
      yMid0: number;
      panOnly: boolean;
    }
  | {
      mode: 'time-zoom';
      startX: number;
      count0: number;
      end0: number;
    };

/**
 * Extreme real-time TradingView-grade chart:
 * - Zero-lag WS tick ingestion directly into mutable buffer + rAF repainting
 * - Live Bid/Ask spread band + prominent Current Trade price line + candle countdown
 * - Smooth float-precision zoom down to 3 candles, right-edge whitespace panning,
 *   axis-drag X & Y zoom, trackpad pinch, 2D pan when Y manual, quick live presets
 * - Floating crosshair tooltip card with O/H/L/C/Vol/Δ%, volume bars, EMA(20), H/L tags
 */
/** True when history points are daily bars (funds: 5d/1mo/3mo daily). */
function isDailySeries(points: RawHistPoint[]): boolean {
  if (points.length === 0) return false;
  if (points.length === 1) return true;
  let total = 0;
  for (let i = 1; i < points.length; i++) total += points[i].t - points[i - 1].t;
  const avg = total / (points.length - 1);
  return avg >= 12 * 3600 * 1000;
}

function rawToCandle(p: RawHistPoint, prevClose?: number): Candle {
  const c = p.c && p.c > 0 ? p.c : p.rate;
  const o = p.o && p.o > 0 ? p.o : prevClose && prevClose > 0 ? prevClose : c;
  const h = p.h && p.h > 0 ? Math.max(p.h, o, c) : Math.max(o, c);
  const l = p.l && p.l > 0 ? Math.min(p.l, o, c) : Math.min(o, c);
  return { t: p.t, o, h, l, c, v: p.v };
}

export default function LiveChart({
  base,
  quote,
  todayStyle,
  liveStyle = 'candles',
  range,
  pairRateNow,
  lastUpdated,
  liveBid = 0,
  liveAsk = 0,
  latencyMs,
  streamSource = 'idle',
  streamDir = 'flat',
  change24hPct = null,
  subscribeTick,
  topPadPx,
  bottomPadPx = 196,
  embedded = false,
}: LiveChartProps) {
  const { t, language } = useLanguage();
  const { theme } = useTheme();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 480 });

  const [rawHist, setRawHist] = useState<RawHistPoint[]>([]);
  const histCacheRef = useRef<Map<string, RawHistPoint[]>>(new Map());
  const [todayOhlc, setTodayOhlc] = useState<RawHistPoint[]>([]);
  const [rawTicks, setRawTicks] = useState<{ t: number; rate: number }[]>([]);
  const [liveSeed, setLiveSeed] = useState<RawHistPoint[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);

  // Zero-lag mutable buffer fed directly by WebSocket listener + rAF flush!
  const liveBufferRef = useRef<{ t: number; rate: number; vol?: number }[]>([]);
  const liveHeadRef = useRef<{
    mid: number;
    bid: number;
    ask: number;
    dir: 'up' | 'down' | 'flat';
    ts: number;
    latencyMs?: number;
  }>({ mid: 0, bid: 0, ask: 0, dir: 'flat', ts: 0 });
  const [liveRev, setLiveRev] = useState(0);
  const rafScheduledRef = useRef(false);
  // Live candle animation: smooth interpolation of the last candle + glow pulse.
  const candleAnimRef = useRef<CandleAnim | null>(null);
  const animRafRef = useRef<number | null>(null);
  const [animRev, setAnimRev] = useState(0);

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number | null>(null);
  const [hoverY, setHoverY] = useState<number | null>(null);

  // Floating-point view state + optional right-edge whitespace offset (in candles)
  const [view, setView] = useState<{ end: number; count: number; follow: boolean } | null>(null);
  const [yView, setYView] = useState<{ min: number; max: number } | null>(null);
  const zoomFloatRef = useRef<{ count: number; end: number; follow: boolean } | null>(null);

  const dragRef = useRef<DragState | null>(null);
  const dragSamplesRef = useRef<{ t: number; x: number }[]>([]);
  const momentumRef = useRef<number | null>(null);
  const styleTouchedRef = useRef(false);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{
    dist0: number;
    count0: number;
    anchorGlobal: number;
    frac: number;
    midX0: number;
    stepX0: number;
    mode: 'time' | 'price';
    ySpan0: number;
    yAnchor: number;
    yFrac: number;
  } | null>(null);

  const [prefs, setPrefs] = useState<ChartPrefs>(DEFAULT_PREFS);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    if (!helpOpen && !settingsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (helpOpen) setHelpOpen(false);
      else setSettingsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [helpOpen, settingsOpen]);
  const [drawTool, setDrawTool] = useState<DrawTool>('cursor');
  const [drawings, setDrawings] = useState<ChartDrawing[]>([]);
  const [pendingPoint, setPendingPoint] = useState<{ t: number; p: number } | null>(null);
  const drawingsPairRef = useRef<string | null>(null);
  const [nowTick, setNowTick] = useState<number | null>(null);

  const isLive = range === 'live';
  const isToday = range === 'today';
  const isIntraday = isLive || isToday;
  const involvesCrypto = isCryptoCode(base) || isCryptoCode(quote);
  const involvesMarket = isMarketCode(base) || isMarketCode(quote);
  const isFiatPair = !involvesCrypto && !involvesMarket;
  // Fiat pairs now have real 1m Yahoo FX history too (live/today).
  const hasIntradayFeed = true;
  const marketInfo = marketMeta(base) ?? marketMeta(quote);
  const isDailyMarket = involvesMarket && marketInfo?.intraday === 'daily';

  useEffect(() => {
    stopMomentum();
    setYView(null);
    setView(null);
    zoomFloatRef.current = null;
  }, [base, quote, range]);

  // --- user drawings: load per pair, then persist edits -------------------
  useEffect(() => {
    let loaded: ChartDrawing[] = [];
    try {
      const raw = window.localStorage.getItem(drawingsStorageKey(base, quote));
      if (raw) {
        const parsed = JSON.parse(raw) as ChartDrawing[];
        if (Array.isArray(parsed)) {
          loaded = parsed.filter(
            (d) =>
              d &&
              typeof d.id === 'string' &&
              typeof d.color === 'string' &&
              ((d.kind === 'hline' && typeof d.price === 'number' && Number.isFinite(d.price)) ||
                (d.kind === 'trend' &&
                  [d.t1, d.p1, d.t2, d.p2].every((v) => typeof v === 'number' && Number.isFinite(v)))),
          );
        }
      }
    } catch {
      loaded = [];
    }
    setDrawings(loaded);
    setPendingPoint(null);
    setDrawTool('cursor');
    drawingsPairRef.current = `${base}/${quote}`;
  }, [base, quote]);

  useEffect(() => {
    if (drawingsPairRef.current !== `${base}/${quote}`) return;
    try {
      window.localStorage.setItem(drawingsStorageKey(base, quote), JSON.stringify(drawings));
    } catch {
      // Storage unavailable (private mode): drawings simply will not persist.
    }
  }, [drawings, base, quote]);

  const activePairKey = `${base}/${quote}`;
  const locale = language === 'en' ? 'en-GB' : 'fr-FR';
  const preset = PRESETS[prefs.preset];

  const effectiveStyle: ChartStyle = styleTouchedRef.current
    ? prefs.style
    : isLive
      ? involvesCrypto
        ? liveStyle
        : involvesMarket
          ? isDailyMarket
            ? 'line'
            : prefs.style
          : liveStyle
      : isToday && todayStyle
        ? todayStyle
        : isDailyMarket
          ? 'line'
          : prefs.style;

  // --- prefs load/save -----------------------------------------------------
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STYLE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ChartPrefs>;
        setPrefs({ ...DEFAULT_PREFS, ...parsed });
      }
    } catch {
      // Defaults apply.
    }
    setPrefsLoaded(true);
  }, []);

  useEffect(() => {
    if (!prefsLoaded) return;
    try {
      window.localStorage.setItem(STYLE_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Best-effort persistence.
    }
  }, [prefs, prefsLoaded]);

  // --- live clock for "live" & "today" -------------------------------------
  useEffect(() => {
    if (!isIntraday) {
      setNowTick(null);
      return;
    }
    setNowTick(Date.now());
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isIntraday]);

  // --- sizing ---------------------------------------------------------------
  useEffect(() => stopMomentum, []);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset per-pair buffers on pair change.
  const histKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (histKeyRef.current !== activePairKey) {
      histKeyRef.current = activePairKey;
      setRawTicks([]);
      setRawHist([]);
      setTodayOhlc([]);
      setLiveSeed([]);
      liveBufferRef.current = [];
      liveHeadRef.current = { mid: 0, bid: 0, ask: 0, dir: 'flat', ts: 0 };
      candleAnimRef.current = null;
      if (animRafRef.current !== null) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
      setLiveRev((r) => r + 1);
    }
  }, [activePairKey]);

  // --- Zero-lag WS subscription (bypasses parent React render cascade!) ----
  useEffect(() => {
    if (!subscribeTick) return;
    const scheduleFlush = () => {
      if (rafScheduledRef.current) return;
      rafScheduledRef.current = true;
      requestAnimationFrame(() => {
        rafScheduledRef.current = false;
        setLiveRev((r) => (r + 1) % 1_000_000);
      });
    };
    const unsubscribe = subscribeTick((tick) => {
      // Exchange clocks (Kraken ticker vs trade, Coinbase failover) can skew or
      // replay stale frames after a reconnect. Clamp wildly off timestamps to
      // local arrival time so a tick can never be backdated out of order.
      const receivedAt = tick.receivedAt > 0 ? tick.receivedAt : Date.now();
      const ts =
        tick.timestamp >= receivedAt - 30_000 && tick.timestamp <= receivedAt + 30_000
          ? tick.timestamp
          : receivedAt;
      liveHeadRef.current = {
        mid: tick.mid,
        bid: tick.bid,
        ask: tick.ask,
        dir: tick.dir,
        ts,
        latencyMs: tick.latencyMs,
      };
      const buf = liveBufferRef.current;
      const last = buf[buf.length - 1];
      // Coalesce ultra-fast duplicate timestamps in same 50ms slot (keeps trade size summed)
      if (last && ts >= last.t && ts - last.t < 50) {
        last.rate = tick.mid;
        if (tick.size) last.vol = (last.vol ?? 0) + tick.size;
      } else if (!last || ts >= last.t) {
        buf.push({ t: ts, rate: tick.mid, vol: tick.size });
        if (buf.length > MAX_LIVE_BUFFER) buf.splice(0, buf.length - MAX_LIVE_BUFFER);
      } else {
        // Out-of-order tick: insert at its chronological position instead of
        // appending — appending shuffled candle open/close extremes until the
        // next page reload rebuilt the buffer from scratch.
        let lo = 0;
        let hi = buf.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (buf[mid].t < ts) lo = mid + 1;
          else hi = mid;
        }
        const at = buf[lo];
        if (at && at.t === ts) {
          at.rate = tick.mid;
          if (tick.size) at.vol = (at.vol ?? 0) + tick.size;
        } else {
          buf.splice(lo, 0, { t: ts, rate: tick.mid, vol: tick.size });
        }
        if (buf.length > MAX_LIVE_BUFFER) buf.splice(0, buf.length - MAX_LIVE_BUFFER);
      }
      scheduleFlush();
    });
    return () => {
      unsubscribe();
    };
  }, [subscribeTick]);

  // Sync fallback props into liveHeadRef when non-WS (e.g. fiat polling).
  // A wildly different price means the head still holds the PREVIOUS pair's
  // tick (e.g. switching BTC/MGA -> USD/MGA): force-resync immediately
  // instead of showing the old pair's price until the next FX refresh.
  useEffect(() => {
    const headNow = liveHeadRef.current;
    const stalePair =
      headNow.mid > 0 &&
      pairRateNow > 0 &&
      (pairRateNow / headNow.mid > 2 || pairRateNow / headNow.mid < 0.5);
    if (pairRateNow > 0 && lastUpdated && (lastUpdated > headNow.ts || stalePair)) {
      if (stalePair) liveBufferRef.current = [];
      liveHeadRef.current = {
        mid: pairRateNow,
        bid: liveBid > 0 ? liveBid : pairRateNow,
        ask: liveAsk > 0 ? liveAsk : pairRateNow,
        dir: streamDir,
        ts: lastUpdated,
        latencyMs,
      };
      if (!subscribeTick || !hasIntradayFeed) {
        const buf = liveBufferRef.current;
        const last = buf[buf.length - 1];
        if (!last || last.t !== lastUpdated) {
          buf.push({ t: lastUpdated, rate: pairRateNow });
          if (buf.length > MAX_LIVE_BUFFER) buf.splice(0, buf.length - MAX_LIVE_BUFFER);
          setLiveRev((r) => (r + 1) % 1_000_000);
        }
      }
    }
  }, [pairRateNow, lastUpdated, liveBid, liveAsk, streamDir, latencyMs, subscribeTick, hasIntradayFeed]);

  // --- daily history (7d / 1m / 3m, plus fallback for non-crypto today) ----
  useEffect(() => {
    if (isLive) return;
    if (isToday && hasIntradayFeed) return;
    let active = true;
    let attempt = 0;
    let timer: number | undefined;
    const histRange = isToday ? '7d' : range;
    const cacheKey = `${activePairKey}:${histRange}`;
    const cached = histCacheRef.current.get(cacheKey);
    if (cached && cached.length > 0) setRawHist(cached);
    const load = () => {
      const params = new URLSearchParams({ currency: base, quote, range: histRange });
      fetch(`${API_BASE_PATH}/api/history?${params.toString()}`)
        .then((res) => (res.ok ? (res.json() as Promise<HistoryResponse>) : null))
        .then((data) => {
          if (!active) return;
          if (!data || !Array.isArray(data.points) || data.points.length === 0) {
            throw new Error('empty history');
          }
          const pts = parseHistoryPoints(data.points);
          histCacheRef.current.set(cacheKey, pts);
          setRawHist(pts);
        })
        .catch(() => {
          if (!active || attempt >= 4) return;
          attempt += 1;
          timer = window.setTimeout(load, 1200 * attempt);
        });
    };
    load();
    return () => {
      active = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [base, quote, range, activePairKey, isLive, isToday, hasIntradayFeed]);

  // --- Seed "live" mode with real recent daily/intraday history -----------
  // Re-fetched every minute (and on visibility regain): the tick buffer only
  // retains the most recent ~1200 ticks (~1 min at BTC BBO rates), so a seed
  // loaded once at page-open drifts away from "now" and a growing time gap
  // opened between historical candles and live ones — candles looked shuffled
  // until a manual reload. Periodic re-seeding keeps the axis contiguous.
  useEffect(() => {
    if (!isLive) return;
    let active = true;
    let inFlight = false;
    const load = () => {
      if (inFlight) return;
      inFlight = true;
      const params = new URLSearchParams({ currency: base, quote, range: 'live' });
      fetch(`${API_BASE_PATH}/api/history?${params.toString()}`, { cache: 'no-store' })
        .then((res) => (res.ok ? (res.json() as Promise<HistoryResponse>) : null))
        .then((data) => {
          if (!active || !data || !Array.isArray(data.points)) return;
          const pts = parseHistoryPoints(data.points);
          if (pts.length > 0) {
            setLiveSeed(pts);
            // Drop buffered ticks the fresh seed already covers; keep ticks
            // from the seed's last candle onward (current-minute overlay).
            const lastSeedT = pts[pts.length - 1].t;
            const buf = liveBufferRef.current;
            if (buf.length > 0 && buf[0].t < lastSeedT - 500) {
              liveBufferRef.current = buf.filter((tk) => tk.t >= lastSeedT - 500);
            }
          }
        })
        .catch(() => {
          // Real-time stream ticks still build the live curve from here.
        })
        .finally(() => {
          inFlight = false;
          if (active) setLiveLoading(false);
        });
    };
    setLiveLoading(true);
    load();
    const id = window.setInterval(load, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      active = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [base, quote, isLive]);

  // --- Seed "today" mode with real Kraken 1-minute OHLC candles ------------
  // Re-fetched every minute like the live seed so completed minutes keep real
  // exchange OHLC instead of frozen page-open values.
  useEffect(() => {
    if (!isToday || !hasIntradayFeed) return;
    let active = true;
    let inFlight = false;
    const load = () => {
      if (inFlight) return;
      inFlight = true;
      const params = new URLSearchParams({ currency: base, quote, range: 'today' });
      fetch(`${API_BASE_PATH}/api/history?${params.toString()}`, { cache: 'no-store' })
        .then((res) => (res.ok ? (res.json() as Promise<HistoryResponse>) : null))
        .then((data) => {
          if (!active || !data || !Array.isArray(data.points)) return;
          const pts = parseHistoryPoints(data.points);
          if (pts.length > 0) setTodayOhlc(pts);
        })
        .catch(() => {
          // Live ticks still build the intraday view from here.
        })
        .finally(() => {
          inFlight = false;
        });
    };
    load();
    const id = window.setInterval(load, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      active = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [base, quote, isToday, hasIntradayFeed]);

  // --- Accumulate throttled ticks for "today" (1m) across visits -----------
  useEffect(() => {
    if (!lastUpdated || !(pairRateNow > 0)) return;
    setRawTicks((prev) => {
      const lastTick = prev[prev.length - 1];
      if (lastTick?.t === lastUpdated) return prev;
      if (lastTick && lastUpdated - lastTick.t < 15_000) return prev;
      return [...prev.slice(-(24 * 60)), { t: lastUpdated, rate: pairRateNow }];
    });
  }, [pairRateNow, lastUpdated]);

  const ticksStorageKey = `arx-live-rate-${base}-${quote}`;
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(ticksStorageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { t: number; rate: number }[];
      if (!Array.isArray(parsed)) return;
      setRawTicks((prev) => {
        const by = new Map(prev.map((p) => [p.t, p]));
        for (const p of parsed) {
          if (p && Number.isFinite(p.t) && Number.isFinite(p.rate) && p.rate > 0) by.set(p.t, p);
        }
        return [...by.values()].sort((a, b) => a.t - b.t).slice(-(24 * 60));
      });
    } catch {
      // Stored ticks are optional.
    }
  }, [ticksStorageKey]);

  useEffect(() => {
    if (rawTicks.length === 0) return;
    try {
      window.localStorage.setItem(ticksStorageKey, JSON.stringify(rawTicks.slice(-(24 * 60))));
    } catch {
      // Best-effort persistence.
    }
  }, [rawTicks, ticksStorageKey]);

  const head = liveHeadRef.current;
  const activeMid = head.mid > 0 ? head.mid : pairRateNow;
  const activeBid = head.bid > 0 ? head.bid : liveBid;
  const activeAsk = head.ask > 0 ? head.ask : liveAsk;
  const activeDir = head.mid > 0 ? head.dir : streamDir;
  const activeLatency = head.latencyMs ?? latencyMs;
  const activeTs = head.ts > 0 ? head.ts : lastUpdated;

  const pDec = pairDecimals(activeMid || pairRateNow || 1);

  // --- Daily candles (REAL OHLCV from Kraken) ------------------------------
  const dailyCandles = useMemo<Candle[]>(() => {
    const out: Candle[] = [];
    for (let i = 0; i < rawHist.length; i++) {
      const p = rawHist[i];
      const c = p.c && p.c > 0 ? p.c : p.rate;
      const prevC = i > 0 ? (rawHist[i - 1].c ?? rawHist[i - 1].rate) : c;
      const o = p.o && p.o > 0 ? p.o : prevC;
      const h = p.h && p.h > 0 ? Math.max(p.h, o, c) : Math.max(o, c);
      const l = p.l && p.l > 0 ? Math.min(p.l, o, c) : Math.min(o, c);
      out.push({ t: p.t, o, h, l, c, v: p.v });
    }
    if (out.length === 0 || activeMid <= 0 || !activeTs) return out;
    const dayStart = new Date(activeTs);
    dayStart.setUTCHours(0, 0, 0, 0);
    const last = out[out.length - 1];
    if (last.t === dayStart.getTime()) {
      out[out.length - 1] = {
        ...last,
        c: activeMid,
        h: Math.max(last.h, activeMid),
        l: Math.min(last.l, activeMid),
      };
    } else if (activeTs > last.t) {
      out.push({
        t: dayStart.getTime(),
        o: last.c,
        c: activeMid,
        h: Math.max(last.c, activeMid),
        l: Math.min(last.c, activeMid),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawHist, activeMid, activeTs, liveRev]);

  const isTickStream = isLive && (effectiveStyle === 'line' || effectiveStyle === 'area');

  const candles = useMemo<Candle[]>(() => {
    if (isLive) {
      if (isDailySeries(liveSeed)) {
        const out = liveSeed.map((p, i) =>
          rawToCandle(p, i > 0 ? (liveSeed[i - 1].c ?? liveSeed[i - 1].rate) : undefined)
        );
        if (out.length > 0 && activeMid > 0) {
          const last = out[out.length - 1];
          out[out.length - 1] = {
            ...last,
            c: activeMid,
            h: Math.max(last.h, activeMid),
            l: Math.min(last.l, activeMid),
          };
        }
        return out;
      }
      const combined: {
        t: number;
        v: number;
        o?: number;
        h?: number;
        l?: number;
        c?: number;
        vol?: number;
      }[] = [];
      let lastSeedT = 0;
      for (const s of liveSeed) {
        combined.push({ t: s.t, v: s.rate, o: s.o, h: s.h, l: s.l, c: s.c, vol: s.v });
        if (s.t > lastSeedT) lastSeedT = s.t;
      }
      for (const tk of liveBufferRef.current) {
        if (tk.t >= lastSeedT - 500) {
          combined.push({ t: tk.t, v: tk.rate, vol: tk.vol });
        }
      }
      if (!hasIntradayFeed) {
        // Fiat pairs have no trade tape: reuse today's accumulated snapshot
        // ticks (persisted per pair) so En direct shows today's real path.
        for (const tk of rawTicks) {
          combined.push({ t: tk.t, v: tk.rate });
        }
      }
      if (activeMid > 0 && activeTs && activeTs >= lastSeedT - 500) {
        combined.push({ t: activeTs, v: activeMid });
      }
      if (combined.length === 0) return [];
      combined.sort((a, b) => a.t - b.t);

      const dedup: typeof combined = [];
      for (const item of combined) {
        const prev = dedup[dedup.length - 1];
        if (prev && prev.t === item.t) {
          // Merge points sharing a timestamp without losing OHLC extremes:
          // keep the first open, extend high/low, take the latest close.
          const po = prev.o ?? prev.c ?? prev.v;
          const pc = item.c ?? item.v;
          const ph = Math.max(prev.h ?? po, item.h ?? pc, po, pc);
          const pl = Math.min(prev.l ?? po, item.l ?? pc, po, pc);
          dedup[dedup.length - 1] = {
            ...item,
            o: po,
            h: ph,
            l: pl,
            c: pc,
            vol: (prev.vol ?? 0) + (item.vol ?? 0),
          };
        } else {
          dedup.push(item);
        }
      }

      if (isTickStream) {
        return dedup.slice(-500).map((p) => {
          const val = p.c ?? p.v;
          return {
            t: p.t,
            o: p.o ?? val,
            h: p.h ?? val,
            l: p.l ?? val,
            c: val,
            v: p.vol,
          };
        });
      }
      return aggregateToCandles(dedup, LIVE_BUCKET_MS, {
        chainOpen: true,
        // Listed markets (especially CME futures) can have delayed Yahoo
        // history: never paint fake flat candles across the missing minutes.
        fillGaps: !involvesMarket,
        maxCandles: 240,
      });
    }

    if (isToday) {
      if (isDailySeries(todayOhlc)) {
        const out = todayOhlc.map((p, i) =>
          rawToCandle(p, i > 0 ? (todayOhlc[i - 1].c ?? todayOhlc[i - 1].rate) : undefined)
        );
        if (out.length > 0 && activeMid > 0 && activeTs) {
          const dayStart = new Date(activeTs);
          dayStart.setUTCHours(0, 0, 0, 0);
          const startMs = dayStart.getTime();
          const last = out[out.length - 1];
          if (last.t === startMs) {
            out[out.length - 1] = {
              ...last,
              c: activeMid,
              h: Math.max(last.h, activeMid),
              l: Math.min(last.l, activeMid),
            };
          } else if (startMs > last.t) {
            out.push({
              t: startMs,
              o: last.c,
              c: activeMid,
              h: Math.max(last.c, activeMid),
              l: Math.min(last.c, activeMid),
            });
          }
        }
        return out;
      }
      const now = activeTs ?? Date.now();
      const dayStart = new Date(now);
      dayStart.setUTCHours(0, 0, 0, 0);
      const startMs = dayStart.getTime();
      const hasKrakenIntraday = todayOhlc.length > 0;
      const merged: {
        t: number;
        v: number;
        o?: number;
        h?: number;
        l?: number;
        c?: number;
        vol?: number;
      }[] = [];

      if (hasKrakenIntraday) {
        const inDay = todayOhlc.filter((p) => p.t >= startMs);
        // Week-end / market closed: the API falls back to the last session's
        // candles, which are all older than today's UTC start. Show that
        // session instead of collapsing to a single flat point.
        const source = inDay.length > 0 ? inDay : todayOhlc;
        for (const p of source) {
          merged.push({ t: p.t, v: p.rate, o: p.o, h: p.h, l: p.l, c: p.c, vol: p.v });
        }
      } else {
        const lastDaily = dailyCandles[dailyCandles.length - 1];
        const seed = lastDaily
          ? lastDaily.t === startMs
            ? lastDaily.o
            : lastDaily.c
          : activeMid;
        if (seed > 0) merged.push({ t: startMs, v: seed });
      }

      const lastKrakenT = hasKrakenIntraday ? todayOhlc[todayOhlc.length - 1].t : 0;
      for (const tk of rawTicks) {
        if (tk.t >= startMs && (!hasKrakenIntraday || tk.t >= lastKrakenT)) {
          merged.push({ t: tk.t, v: tk.rate });
        }
      }
      if (activeTs && activeMid > 0 && activeTs >= startMs) {
        merged.push({ t: activeTs, v: activeMid });
      }

      merged.sort((a, b) => a.t - b.t);
      const minuteCandles = aggregateToCandles(merged, 60_000, {
        // Yahoo FX 1m points are close-only (O=H=L=C): chain each open to the
        // previous close so fiat candles get real bodies instead of dojis.
        chainOpen: isFiatPair || !hasKrakenIntraday,
        fillGaps: false,
        maxCandles: 24 * 60,
      });
      return minuteCandles.length > 0 ? minuteCandles : dailyCandles.slice(-1);
    }

    return dailyCandles;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, isToday, isTickStream, liveSeed, todayOhlc, rawTicks, dailyCandles, activeMid, activeTs, liveRev]);

  const emaAll = useMemo(() => (prefs.ma ? computeEma(candles, 20) : []), [candles, prefs.ma]);

  const lastCandle = candles.length > 0 ? candles[candles.length - 1] : null;

  // Animate the live candle on every new tick: smooth OHLC interpolation,
  // grow-from-open on a new minute candle, and a short glow pulse.
  useEffect(() => {
    const animStyle = isIntraday && effectiveStyle === 'candles';
    if (!animStyle || !lastCandle) {
      candleAnimRef.current = null;
      if (animRafRef.current !== null) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
      return;
    }
    const pairKey = `${base}/${quote}`;
    const now = performance.now();
    const prev = candleAnimRef.current;
    const to = { o: lastCandle.o, h: lastCandle.h, l: lastCandle.l, c: lastCandle.c };
    if (
      prev &&
      prev.pairKey === pairKey &&
      prev.t === lastCandle.t &&
      prev.to.o === to.o &&
      prev.to.h === to.h &&
      prev.to.l === to.l &&
      prev.to.c === to.c
    ) {
      return;
    }
    const newPair = !prev || prev.pairKey !== pairKey;
    const newCandle = !newPair && prev.t !== lastCandle.t;
    const from =
      newPair || newCandle
        ? { o: to.o, h: to.o, l: to.o, c: to.o }
        : sampleCandleAnim(prev, now) ?? { ...to };
    candleAnimRef.current = {
      pairKey,
      t: lastCandle.t,
      from,
      to,
      start: now,
      duration: newPair || newCandle ? 650 : 700,
      pulseStart: now,
      pulseDuration: newPair || newCandle ? 1400 : 1300,
    };
    if (animRafRef.current === null) {
      const step = () => {
        const a = candleAnimRef.current;
        if (!a) {
          animRafRef.current = null;
          return;
        }
        const tNow = performance.now();
        const done =
          tNow - a.start >= a.duration && tNow - a.pulseStart >= a.pulseDuration;
        setAnimRev((r) => (r + 1) % 1_000_000);
        if (done) {
          animRafRef.current = null;
          return;
        }
        animRafRef.current = requestAnimationFrame(step);
      };
      animRafRef.current = requestAnimationFrame(step);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isIntraday,
    effectiveStyle,
    lastCandle?.t,
    lastCandle?.o,
    lastCandle?.h,
    lastCandle?.l,
    lastCandle?.c,
    base,
    quote,
  ]);

  useEffect(
    () => () => {
      if (animRafRef.current !== null) cancelAnimationFrame(animRafRef.current);
    },
    [],
  );

  const total = candles.length;
  const minCount = Math.min(MIN_VISIBLE_COUNT, Math.max(1, total));
  const defaultCount = isLive ? Math.min(total, isTickStream ? 120 : 50) : Math.min(total, 120);
  const isFollowing = view?.follow ?? true;

  // Allow panning slightly into future whitespace past the last candle (TradingView feel)
  const maxRightOffset = Math.max(4, Math.round((view?.count ?? defaultCount) * 0.25));

  const effView = useMemo(() => {
    if (total === 0) return { start: 0, end: -1, count: 0, floatCount: 0, rightPadBars: 0 };
    const floatCount = Math.min(Math.max(minCount, view?.count ?? defaultCount), total);
    const count = Math.min(Math.max(1, Math.round(floatCount)), total);
    const rawEnd = view?.follow === false ? Math.round(view.end) : total - 1;
    const clampedEnd = Math.min(Math.max(rawEnd, count - 1), total - 1 + maxRightOffset);
    const rightPadBars = Math.max(0, clampedEnd - (total - 1));
    const dataEnd = Math.min(clampedEnd, total - 1);
    const start = Math.max(0, clampedEnd - count + 1);
    return { start, end: dataEnd, count, floatCount, rightPadBars, logicalEnd: clampedEnd };
  }, [view, total, defaultCount, minCount, maxRightOffset]);

  useEffect(() => {
    if (!view && total > 0) {
      zoomFloatRef.current = { count: defaultCount, end: total - 1, follow: true };
    }
  }, [view, total, defaultCount]);

  const visible = useMemo(
    () => candles.slice(effView.start, effView.end + 1),
    [candles, effView.start, effView.end]
  );
  const visibleEma = useMemo(
    () => (prefs.ma ? emaAll.slice(effView.start, effView.end + 1) : []),
    [prefs.ma, emaAll, effView.start, effView.end]
  );

  const hasVolume = useMemo(
    () => prefs.volume && visible.some((c) => typeof c.v === 'number' && c.v > 0),
    [prefs.volume, visible]
  );

  const isZoomed =
    total > 0 && (effView.count < Math.round(defaultCount) || yView !== null || !isFollowing);

  const geom = useMemo(() => {
    if (visible.length === 0 || size.w < 80) return null;
    const topPad =
      typeof topPadPx === 'number' ? topPadPx : size.h < 540 ? 58 : TOP_PAD;
    const bottomPad =
      bottomPadPx < 100
        ? bottomPadPx
        : size.h < 540
          ? Math.max(150, bottomPadPx - 20)
          : bottomPadPx;

    let min = Infinity;
    let max = -Infinity;
    let minIdx = 0;
    let maxIdx = 0;
    let maxVol = 0;
    for (let i = 0; i < visible.length; i++) {
      const c = visible[i];
      if (c.l < min) {
        min = c.l;
        minIdx = i;
      }
      if (c.h > max) {
        max = c.h;
        maxIdx = i;
      }
      if (c.v && c.v > maxVol) maxVol = c.v;
    }
    if (isLive && prefs.spread && activeBid > 0 && activeAsk >= activeBid) {
      // Only include spread in auto-scale if it's reasonable (avoids weird outliers)
      if (activeAsk - activeBid < activeMid * 0.05) {
        min = Math.min(min, activeBid);
        max = Math.max(max, activeAsk);
      }
    }
    if (prefs.ma && visibleEma.length === visible.length) {
      for (const e of visibleEma) {
        if (e !== null) {
          min = Math.min(min, e);
          max = Math.max(max, e);
        }
      }
    }
    const span = max - min || max * 0.0012 || 1;
    const topMarginRatio = isLive ? 0.14 : 0.1;
    const botMarginRatio = hasVolume ? 0.27 : isLive ? 0.14 : 0.1;
    let autoMin = min - span * botMarginRatio;
    let autoMax = max + span * topMarginRatio;
    // Minimum visible span so illiquid pairs (e.g. LTCUSD 1m tick bounce)
    // do not render as full-height random spikes on an over-zoomed axis.
    const midPrice = (min + max) / 2;
    // Tiny floor only: prevents an absurd zoom on a single flat candle while
    // still letting the price axis auto-fit (and zoom with) the visible candles.
    const minAutoSpan = midPrice * (isLive || isToday ? (involvesCrypto ? 0.0005 : isDailyMarket ? 0.005 : 0.0025) : 0.005);
    if (midPrice > 0 && autoMax - autoMin < minAutoSpan) {
      autoMin = midPrice - minAutoSpan / 2;
      autoMax = midPrice + minAutoSpan / 2;
    }
    const yMin = yView?.min ?? autoMin;
    const yMax = yView?.max ?? autoMax;
    const ySpan = yMax - yMin || 1;

    const rawStep = Math.abs(ySpan) / 6 || 1;
    const pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / pow10;
    const tickStep = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * pow10;
    const ticks: number[] = [];
    const firstTick = Math.ceil(yMin / tickStep) * tickStep;
    for (let v = firstTick; v <= yMax + tickStep * 0.5 && ticks.length < 14; v += tickStep) {
      ticks.push(v);
    }
    const axisDecimals = Math.min(
      8,
      Math.max(pDec, -Math.floor(Math.log10(tickStep)))
    );
    const labelSample = formatNumber(yMax, axisDecimals, language);
    const baseAxis = size.w < 480 ? 64 : 78;
    const axisW = Math.max(baseAxis, Math.round(labelSample.length * 6.9) + 16);
    const plotW = size.w - axisW;
    const plotH = size.h - topPad - bottomPad;
    if (plotW <= 0 || plotH <= 0) return null;

    const rightMarginPx = isLive
      ? Math.min(72, Math.max(30, plotW * 0.085))
      : Math.min(44, Math.max(18, plotW * 0.045));
    const drawW = Math.max(40, plotW - rightMarginPx);

    const totalSlots = Math.max(1, visible.length + effView.rightPadBars);
    const stepX = isTickStream
      ? totalSlots > 1
        ? drawW / (totalSlots - 1)
        : drawW
      : drawW / totalSlots;
    // Odd-integer body width ensures an EXACT 1px centered wick with zero offset!
    const rawBodyW = Math.max(1, Math.min(68, stepX * 0.7));
    const bodyW =
      rawBodyW < 2.2 ? 1 : Math.max(3, Math.floor(rawBodyW) % 2 === 1 ? Math.floor(rawBodyW) : Math.floor(rawBodyW) - 1);

    // Snap candle centers to pixel midpoints so wick & body NEVER misalign.
    const xAt = (i: number) =>
      isTickStream ? i * stepX : Math.floor((i + 0.5) * stepX) + 0.5;
    const yAt = (v: number) => topPad + (1 - (v - yMin) / ySpan) * plotH;
    const lastIdx = visible.length - 1;
    const lastPtX = xAt(lastIdx);
    const lastPtY = yAt(visible[lastIdx].c);

    return {
      axisW,
      axisDecimals,
      tickStep,
      ticks,
      autoSpan: autoMax - autoMin || 1,
      topPad,
      bottomPad,
      plotW,
      drawW,
      plotH,
      yMin,
      yMax,
      ySpan,
      stepX,
      bodyW,
      xAt,
      yAt,
      lastPtX,
      lastPtY,
      visMin: min,
      visMax: max,
      visMinIdx: minIdx,
      visMaxIdx: maxIdx,
      maxVol,
    };
  }, [
    visible,
    visibleEma,
    prefs.ma,
    prefs.spread,
    hasVolume,
    size,
    isLive,
    isTickStream,
    language,
    yView,
    pDec,
    topPadPx,
    bottomPadPx,
    effView.rightPadBars,
    activeBid,
    activeAsk,
    activeMid,
  ]);

  const fmtAxis = (ts: number) => {
    if (isLive) {
      return new Date(ts).toLocaleTimeString(locale, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZone: TZ,
      });
    }
    if (isToday) {
      return new Date(ts).toLocaleTimeString(locale, {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: TZ,
      });
    }
    return new Date(ts).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
      timeZone: TZ,
    });
  };

  const fmtFull = (ts: number) => {
    if (isLive) {
      return new Date(ts).toLocaleTimeString(locale, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZone: TZ,
      });
    }
    if (isToday) {
      return new Date(ts).toLocaleString(locale, {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: TZ,
      });
    }
    return new Date(ts).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: TZ,
    });
  };

  const countdownText = useMemo(() => {
    if (nowTick === null) return null;
    if (isLive && !isTickStream) {
      const rem = Math.ceil((LIVE_BUCKET_MS - (nowTick % LIVE_BUCKET_MS)) / 1000);
      return `${String(rem).padStart(2, '0')}s`;
    }
    if (isToday) {
      const rem = Math.ceil((60_000 - (nowTick % 60_000)) / 1000);
      return `${String(rem).padStart(2, '0')}s`;
    }
    return null;
  }, [isLive, isTickStream, isToday, nowTick]);

  // --- draw -------------------------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !geom) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.w * dpr);
    canvas.height = Math.round(size.h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);

    const isLight = theme === 'light';
    const gridColor = isLight ? 'rgba(15,23,42,0.06)' : 'rgba(148,163,184,0.09)';
    const dividerColor = isLight ? 'rgba(15,23,42,0.10)' : 'rgba(148,163,184,0.15)';
    const axisText = isLight ? '#64748b' : '#7b8fa3';
    const plotW = geom.plotW;
    const plotBottom = geom.topPad + geom.plotH;
    const up = preset.up;
    const down = preset.down;
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const axisLabel = (v: number) => formatNumber(v, geom.axisDecimals, language);
    ctx.textBaseline = 'middle';

    const clipPlot = () => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, geom.topPad, plotW, geom.plotH);
      ctx.clip();
    };

    // Axis dividers
    ctx.strokeStyle = dividerColor;
    ctx.beginPath();
    ctx.moveTo(crisp(plotW), geom.topPad);
    ctx.lineTo(crisp(plotW), plotBottom);
    ctx.moveTo(0, crisp(plotBottom));
    ctx.lineTo(plotW, crisp(plotBottom));
    ctx.stroke();

    // Horizontal grid + price labels
    for (const v of geom.ticks) {
      const y = geom.yAt(v);
      const cy = crisp(y);
      if (prefs.grid) {
        ctx.strokeStyle = gridColor;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(0, cy);
        ctx.lineTo(plotW, cy);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = axisText;
      if (y - geom.topPad > 14 && plotBottom - y > 10) {
        ctx.textAlign = 'right';
        ctx.fillText(axisLabel(v), size.w - 7, y);
      }
    }

    // Vertical grid + time labels
    ctx.textAlign = 'center';
    const labelY = plotBottom + 14;
    const minLabelGap = isLive ? 84 : 68;
    const targetLabels = Math.max(2, Math.floor(geom.drawW / minLabelGap));
    const labelEvery = Math.max(1, Math.ceil(visible.length / targetLabels));
    let lastDrawnX = -Infinity;
    for (let i = 0; i < visible.length; i++) {
      if (i % labelEvery !== 0 && i !== visible.length - 1) continue;
      const x = geom.xAt(i);
      if (x - lastDrawnX < minLabelGap * 0.72 && i !== visible.length - 1) continue;
      if (i === visible.length - 1 && x - lastDrawnX < minLabelGap * 0.65) continue;
      lastDrawnX = x;
      if (prefs.grid) {
        ctx.strokeStyle = gridColor;
        ctx.beginPath();
        ctx.moveTo(crisp(x), geom.topPad);
        ctx.lineTo(crisp(x), plotBottom);
        ctx.stroke();
      }
      ctx.fillStyle = axisText;
      const lx = Math.min(Math.max(x, 30), Math.max(30, plotW - 30));
      ctx.fillText(fmtAxis(visible[i].t), lx, labelY);
    }

    const seriesUp =
      visible.length > 1 ? visible[visible.length - 1].c >= visible[0].o : true;
    const lineColor = seriesUp ? up : down;

    // Smooth live candle animation (last candle only, at the live edge).
    const animNow = performance.now();
    let drawVisible = visible;
    let liveCandlePulse = 0;
    {
      const anim = candleAnimRef.current;
      const atLiveEdge = effView.end === total - 1;
      if (
        isIntraday &&
        effectiveStyle === 'candles' &&
        anim &&
        atLiveEdge &&
        visible.length > 0 &&
        visible[visible.length - 1].t === anim.t
      ) {
        const sampled = sampleCandleAnim(anim, animNow);
        if (sampled) {
          const lastVisibleCandle = visible[visible.length - 1];
          drawVisible = [
            ...visible.slice(0, -1),
            { ...lastVisibleCandle, ...sampled },
          ];
          const pp = Math.min(
            1,
            Math.max(0, (animNow - anim.pulseStart) / anim.pulseDuration),
          );
          // Persistent breathing halo: the live candle keeps glowing and
          // pulsing between two ticks to show the feed is real-time.
          const decay = Math.pow(1 - pp, 2);
          const breathe = 0.5 + 0.5 * Math.sin(animNow / 260);
          liveCandlePulse = Math.max(0.3, decay) * (0.78 + 0.22 * breathe);
        }
      }
    }

    clipPlot();

    // Live Bid / Ask Spread Band (ultra-pro Forex/Crypto terminal look!)
    if (
      isLive &&
      prefs.spread &&
      activeBid > 0 &&
      activeAsk > activeBid &&
      activeAsk - activeBid < activeMid * 0.05
    ) {
      const yAsk = geom.yAt(activeAsk);
      const yBid = geom.yAt(activeBid);
      const bandTop = Math.min(yAsk, yBid);
      const bandH = Math.max(1, Math.abs(yBid - yAsk));
      ctx.fillStyle = isLight ? 'rgba(15,23,42,0.045)' : 'rgba(148,163,184,0.08)';
      ctx.fillRect(0, bandTop, plotW, bandH);
      ctx.strokeStyle = up + '70';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, crisp(yAsk));
      ctx.lineTo(plotW, crisp(yAsk));
      ctx.stroke();
      ctx.strokeStyle = down + '70';
      ctx.beginPath();
      ctx.moveTo(0, crisp(yBid));
      ctx.lineTo(plotW, crisp(yBid));
      ctx.stroke();
    }

    // Volume histogram at bottom 18% of plot area (centered identically with candles)
    if (hasVolume && geom.maxVol > 0) {
      const volMaxH = geom.plotH * 0.18;
      const vbW = geom.bodyW;
      const halfVb = Math.floor(vbW / 2);
      for (let i = 0; i < visible.length; i++) {
        const c = visible[i];
        const vol = c.v ?? 0;
        if (vol <= 0) continue;
        const h = Math.max(1.5, (vol / geom.maxVol) * volMaxH);
        const cxInt = Math.floor(geom.xAt(i));
        ctx.fillStyle = (c.c >= c.o ? up : down) + '32';
        ctx.fillRect(cxInt - halfVb, plotBottom - h, vbW, h);
      }
    }

    // Reference open baseline in Live mode
    if (isLive && visible.length > 1) {
      const baseY = geom.yAt(visible[0].o);
      ctx.strokeStyle = isLight ? 'rgba(15,23,42,0.16)' : 'rgba(226,232,240,0.16)';
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(0, crisp(baseY));
      ctx.lineTo(geom.drawW, crisp(baseY));
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Series: bars / candles / line / area
    if (effectiveStyle === 'bars') {
      ctx.lineWidth = Math.max(1.2, Math.min(2.2, geom.bodyW * 0.22));
      visible.forEach((c, i) => {
        const x = geom.xAt(i);
        const cx = crisp(x);
        const color = c.c >= c.o ? up : down;
        const tick = Math.max(3, geom.bodyW / 2);
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(cx, geom.yAt(c.h));
        ctx.lineTo(cx, geom.yAt(c.l));
        ctx.moveTo(cx - tick, geom.yAt(c.o));
        ctx.lineTo(cx, geom.yAt(c.o));
        ctx.moveTo(cx, geom.yAt(c.c));
        ctx.lineTo(cx + tick, geom.yAt(c.c));
        ctx.stroke();
      });
      ctx.lineWidth = 1;
    } else if (effectiveStyle === 'candles') {
      const bw = geom.bodyW;
      const halfBw = Math.floor(bw / 2);
      drawVisible.forEach((c, i) => {
        const cx = geom.xAt(i); // already snapped to pixel center (integer + 0.5)
        const cxInt = Math.floor(cx);
        const color = c.c >= c.o ? up : down;
        const yH = geom.yAt(c.h);
        const yL = geom.yAt(c.l);
        const yO = geom.yAt(c.o);
        const yC = geom.yAt(c.c);
        const isLast = i === drawVisible.length - 1 && liveCandlePulse > 0;

        if (isLast) {
          ctx.save();
          ctx.shadowColor = color;
          ctx.shadowBlur = 18 * liveCandlePulse;
        }

        // Exact 1px centered wick spanning low → high
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx, Math.min(yH, yL));
        ctx.lineTo(cx, Math.max(yH, yL));
        ctx.stroke();

        // Body centered mathematically on cxInt (odd bw = exact symmetry around wick!)
        const rawH = Math.abs(yC - yO);
        const isDoji = rawH < 1.5;
        const bh = isDoji ? 1.5 : rawH;
        const by = isDoji ? (yO + yC) / 2 - 0.75 : Math.min(yO, yC);
        const bx = cxInt - halfBw;

        ctx.fillStyle = color;
        if (bw >= 7 && bh >= 5) {
          roundRect(ctx, bx, by, bw, bh, Math.min(2.2, bw * 0.14));
          ctx.fill();
        } else {
          ctx.fillRect(bx, by, bw, bh);
        }

        if (isLast) {
          ctx.restore();
          // Expanding ring pulse around the live close price.
          const ringR = 4 + (1 - liveCandlePulse) * 11;
          ctx.strokeStyle = color;
          ctx.globalAlpha = liveCandlePulse * 0.6;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, yC, ringR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
          ctx.lineWidth = 1;
        }
      });
      ctx.lineWidth = 1;
    } else {
      const pts = visible.map((c, i) => ({ x: geom.xAt(i), y: geom.yAt(c.c) }));
      const trace = () => {
        ctx.beginPath();
        pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      };
      if (effectiveStyle === 'area') {
        const grad = ctx.createLinearGradient(0, geom.topPad, 0, plotBottom);
        grad.addColorStop(0, lineColor + (isLive ? '6e' : '4a'));
        grad.addColorStop(0.68, lineColor + '16');
        grad.addColorStop(1, lineColor + '00');
        trace();
        ctx.lineTo(pts[pts.length - 1].x, plotBottom);
        ctx.lineTo(pts[0].x, plotBottom);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }
      trace();
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = isLive ? 2.4 : 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.shadowColor = lineColor;
      ctx.shadowBlur = isLive ? 14 : 7;
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 1;
    }

    // Optional EMA(20) overlay
    if (prefs.ma && visibleEma.length === visible.length) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < visibleEma.length; i++) {
        const val = visibleEma[i];
        if (val === null) continue;
        const x = geom.xAt(i);
        const y = geom.yAt(val);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (started) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.6;
        ctx.globalAlpha = 0.88;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1;
      }
    }

    // High / Low extreme markers
    if (visible.length >= 6 && geom.visMax > geom.visMin) {
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const drawExtreme = (idx: number, val: number, isHigh: boolean) => {
        const x = geom.xAt(idx);
        const y = geom.yAt(val);
        const text = `${isHigh ? 'H' : 'L'} ${axisLabel(val)}`;
        const tw = ctx.measureText(text).width + 8;
        const ly = isHigh
          ? Math.max(geom.topPad + 12, y - 12)
          : Math.min(plotBottom - 10, y + 12);
        const lx = Math.min(Math.max(x, tw / 2 + 4), Math.max(tw / 2 + 4, plotW - tw / 2 - 4));
        ctx.fillStyle = isLight ? 'rgba(255,255,255,0.84)' : 'rgba(12,19,28,0.84)';
        roundRect(ctx, lx - tw / 2, ly - 7, tw, 14, 4);
        ctx.fill();
        ctx.fillStyle = isHigh ? up : down;
        ctx.textAlign = 'center';
        ctx.fillText(text, lx, ly + 0.5);
      };
      drawExtreme(geom.visMaxIdx, geom.visMax, true);
      drawExtreme(geom.visMinIdx, geom.visMin, false);
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    }

    ctx.restore();

    // User drawings (horizontal + trend lines) in time/price coordinates, so
    // they stay glued to the right price/time across zoom, pan and live ticks.
    {
      const xAtTime = (t: number): number | null => {
        if (visible.length === 0) return null;
        if (visible.length === 1) return geom.xAt(0);
        let idx: number;
        if (t <= visible[0].t) {
          const dt = visible[1].t - visible[0].t;
          idx = dt > 0 ? (t - visible[0].t) / dt : 0;
        } else if (t >= visible[visible.length - 1].t) {
          const n = visible.length;
          const dt = visible[n - 1].t - visible[n - 2].t;
          idx = dt > 0 ? n - 1 + (t - visible[n - 1].t) / dt : n - 1;
        } else {
          idx = visible.length - 1;
          for (let i = 0; i < visible.length - 1; i++) {
            if (t >= visible[i].t && t <= visible[i + 1].t) {
              const dt = visible[i + 1].t - visible[i].t;
              idx = dt > 0 ? i + (t - visible[i].t) / dt : i;
              break;
            }
          }
        }
        return geom.xAt(idx);
      };
      const strokeLine = (x1: number, y1: number, x2: number, y2: number, color: string, dashed: boolean) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.setLineDash(dashed ? [6, 4] : []);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
      };
      const dot = (x: number, y: number, color: string) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isLight ? '#ffffff' : '#0c131c';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.lineWidth = 1;
      };
      clipPlot();
      for (const d of drawings) {
        if (d.kind === 'hline' && typeof d.price === 'number') {
          const y = geom.yAt(d.price);
          if (y < geom.topPad - 6 || y > plotBottom + 6) continue;
          strokeLine(0, y, plotW, y, d.color, true);
          dot(7, y, d.color);
          ctx.fillStyle = d.color;
          ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillText(formatVal(d.price, language, geom.axisDecimals), 16, Math.max(y - 9, geom.topPad + 9));
          ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        } else if (
          d.kind === 'trend' &&
          typeof d.t1 === 'number' &&
          typeof d.p1 === 'number' &&
          typeof d.t2 === 'number' &&
          typeof d.p2 === 'number'
        ) {
          const x1 = xAtTime(d.t1);
          const x2 = xAtTime(d.t2);
          if (x1 === null || x2 === null) continue;
          if ((x1 < -120 && x2 < -120) || (x1 > plotW + 120 && x2 > plotW + 120)) continue;
          const y1 = geom.yAt(d.p1);
          const y2 = geom.yAt(d.p2);
          strokeLine(x1, y1, x2, y2, d.color, false);
          if (x1 >= -20 && x1 <= plotW + 20 && y1 >= geom.topPad - 20 && y1 <= plotBottom + 20) dot(x1, y1, d.color);
          if (x2 >= -20 && x2 <= plotW + 20 && y2 >= geom.topPad - 20 && y2 <= plotBottom + 20) dot(x2, y2, d.color);
        }
      }
      if (drawTool === 'trend' && pendingPoint && hoverX !== null && hoverY !== null) {
        const x1 = xAtTime(pendingPoint.t);
        if (x1 !== null) {
          const y1 = geom.yAt(pendingPoint.p);
          dot(x1, y1, '#94a3b8');
          strokeLine(x1, y1, hoverX, hoverY, '#94a3b8', true);
        }
      }
      ctx.restore();
    }

    // Last-price dashed line + bold Current Trade axis pill + countdown
    const last = drawVisible[drawVisible.length - 1];
    if (last && prefs.lastLine) {
      const y = geom.yAt(last.c);
      const baseColor =
        effectiveStyle === 'line' || effectiveStyle === 'area'
          ? lineColor
          : last.c >= last.o
            ? up
            : down;
      const color =
        isLive && activeDir === 'up'
          ? up
          : isLive && activeDir === 'down'
            ? down
            : baseColor;
      if (y >= geom.topPad && y <= plotBottom) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.globalAlpha = 0.9;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, crisp(y));
        ctx.lineTo(plotW, crisp(y));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1;
      }

      const tagY = Math.min(Math.max(y, geom.topPad + 14), plotBottom - (countdownText ? 23 : 12));
      const tagH = countdownText ? 32 : 21;
      ctx.save();
      if (isIntraday && liveCandlePulse > 0) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 14 * liveCandlePulse;
      }
      ctx.fillStyle = color;
      roundRect(ctx, plotW + 2, tagY - 10.5, geom.axisW - 4, tagH, 4);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'right';
      ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(axisLabel(last.c), size.w - 6, tagY);
      if (countdownText) {
        ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.globalAlpha = 0.9;
        ctx.fillText(countdownText, size.w - 6, tagY + 13);
        ctx.globalAlpha = 1;
      }
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    }

    // Crosshair + hover dot
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < visible.length) {
      const c = visible[hoverIdx];
      const x = geom.xAt(hoverIdx);
      const cy = geom.yAt(c.c);
      ctx.strokeStyle = isLight ? 'rgba(15,23,42,0.34)' : 'rgba(234,240,247,0.34)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(crisp(x), geom.topPad);
      ctx.lineTo(crisp(x), plotBottom);
      ctx.stroke();

      if (hoverY !== null && hoverY >= geom.topPad && hoverY <= plotBottom) {
        ctx.beginPath();
        ctx.moveTo(0, crisp(hoverY));
        ctx.lineTo(plotW, crisp(hoverY));
        ctx.stroke();
        ctx.setLineDash([]);
        const v = geom.yMax - ((hoverY - geom.topPad) / geom.plotH) * geom.ySpan;
        const hoverTagY = Math.min(Math.max(hoverY, geom.topPad + 14), plotBottom - 12);
        ctx.fillStyle = isLight ? '#334155' : '#475569';
        roundRect(ctx, plotW + 2, hoverTagY - 10, geom.axisW - 4, 20, 4);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'right';
        ctx.fillText(axisLabel(v), size.w - 6, hoverTagY + 0.5);
      } else {
        ctx.setLineDash([]);
      }

      if (cy >= geom.topPad && cy <= plotBottom) {
        ctx.fillStyle = c.c >= c.o ? up : down;
        ctx.beginPath();
        ctx.arc(x, cy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = isLight ? '#ffffff' : '#0c131c';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      const label = fmtFull(c.t);
      const tw = ctx.measureText(label).width + 14;
      const tx = Math.min(Math.max(x - tw / 2, 0), Math.max(0, plotW - tw));
      ctx.fillStyle = isLight ? '#334155' : '#475569';
      roundRect(ctx, tx, plotBottom + 4, tw, 20, 5);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.fillText(label, tx + tw / 2, plotBottom + 14.5);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    geom,
    visible,
    visibleEma,
    hasVolume,
    size,
    theme,
    language,
    hoverIdx,
    hoverY,
    prefs,
    preset,
    range,
    locale,
    effectiveStyle,
    isLive,
    isToday,
    activeDir,
    activeBid,
    activeAsk,
    activeMid,
    countdownText,
    drawings,
    pendingPoint,
    drawTool,
    animRev,
    effView.end,
    total,
  ]);

  const legendCandle =
    hoverIdx !== null && visible[hoverIdx] ? visible[hoverIdx] : visible[visible.length - 1] ?? null;
  const firstVisible = visible[0] ?? null;
  const windowChange =
    firstVisible && legendCandle && firstVisible.o > 0
      ? ((legendCandle.c - firstVisible.o) / firstVisible.o) * 100
      : null;
  const candleChange =
    legendCandle && legendCandle.o > 0
      ? ((legendCandle.c - legendCandle.o) / legendCandle.o) * 100
      : null;
  const legendChange =
    isLive && hoverIdx === null
      ? typeof change24hPct === 'number'
        ? change24hPct
        : windowChange
      : candleChange;
  const legendUp = legendCandle ? legendCandle.c >= legendCandle.o : true;
  const seriesUpLegend =
    visible.length > 1 ? visible[visible.length - 1].c >= visible[0].o : true;
  const legendColor =
    effectiveStyle === 'line' || effectiveStyle === 'bars' || effectiveStyle === 'area'
      ? seriesUpLegend
        ? preset.up
        : preset.down
      : legendUp
        ? preset.up
        : preset.down;
  const liveDotColor = activeDir === 'up' ? preset.up : activeDir === 'down' ? preset.down : seriesUpLegend ? preset.up : preset.down;

  function canvasPos(e: React.PointerEvent | React.MouseEvent) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function pickIndex(x: number) {
    if (!geom || visible.length === 0) return null;
    if (isTickStream) {
      let best = 0;
      let bestDist = Infinity;
      for (let i = 0; i < visible.length; i++) {
        const d = Math.abs(geom.xAt(i) - x);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      return best;
    }
    const i = Math.floor(x / Math.max(geom.stepX, 0.5));
    return Math.min(Math.max(i, 0), visible.length - 1);
  }

  function stopMomentum() {
    if (momentumRef.current !== null) {
      cancelAnimationFrame(momentumRef.current);
      momentumRef.current = null;
    }
  }

  function zoomTo(rawCount: number, anchorGlobal: number, frac: number) {
    if (total === 0) return;
    const clampedFloat = Math.min(Math.max(minCount, rawCount), total);
    const clampedInt = Math.max(1, Math.round(clampedFloat));
    let start = Math.round(anchorGlobal - frac * Math.max(1, clampedInt - 1));
    start = Math.min(Math.max(start, 0), total - clampedInt);
    const end = start + clampedInt - 1;
    const follow = end >= total - 1;
    zoomFloatRef.current = { count: clampedFloat, end, follow };
    setView({ end, count: clampedFloat, follow });
  }

  function zoomByFactor(factor: number) {
    const baseCount = zoomFloatRef.current?.count ?? effView.floatCount;
    const anchorGlobal = isFollowing
      ? total - 1
      : effView.start + Math.floor(effView.count / 2);
    const frac = isFollowing ? 1 : 0.5;
    zoomTo(baseCount * factor, anchorGlobal, frac);
  }

  function panByCandles(delta: number) {
    if (total === 0 || effView.count === 0) return;
    const countFloat = zoomFloatRef.current?.count ?? effView.floatCount;
    const countInt = Math.max(1, Math.round(countFloat));
    const end = Math.min(
      Math.max(Math.round(effView.logicalEnd !== undefined ? effView.logicalEnd + delta : effView.end + delta), countInt - 1),
      total - 1 + maxRightOffset
    );
    const follow = end === total - 1;
    zoomFloatRef.current = { count: countFloat, end, follow };
    setView({ end, count: countFloat, follow });
  }

  function priceAtY(y: number): number | null {
    if (!geom) return null;
    const frac = (y - geom.topPad) / geom.plotH;
    return geom.yMax - frac * geom.ySpan;
  }

  function timeAtX(x: number): number | null {
    if (!geom || visible.length === 0) return null;
    if (visible.length === 1) return visible[0].t;
    const idxFloat = isTickStream
      ? x / Math.max(geom.stepX, 0.5)
      : x / Math.max(geom.stepX, 0.5) - 0.5;
    const clamped = Math.min(Math.max(idxFloat, 0), visible.length - 1);
    const i0 = Math.floor(clamped);
    const i1 = Math.min(i0 + 1, visible.length - 1);
    return visible[i0].t + (visible[i1].t - visible[i0].t) * (clamped - i0);
  }

  function zoomPriceTo(span: number, anchorValue: number, frac: number) {
    if (!geom || !(span > 0) || !Number.isFinite(anchorValue)) return;
    const minSpan = Math.max(Math.abs(anchorValue) * 1e-6, 1e-9);
    const maxSpan = geom.autoSpan * 16;
    const s = Math.min(Math.max(span, minSpan), maxSpan);
    const f = Math.min(Math.max(frac, 0), 1);
    setYView({ min: anchorValue - f * s, max: anchorValue + (1 - f) * s });
  }

  function zoomPriceByFactor(factor: number) {
    if (!geom) return;
    zoomPriceTo(geom.ySpan * factor, (geom.yMin + geom.yMax) / 2, 0.5);
  }

  function resetZoom() {
    stopMomentum();
    setView(null);
    setYView(null);
    zoomFloatRef.current = null;
  }

  function jumpToLive() {
    stopMomentum();
    const countFloat = zoomFloatRef.current?.count ?? effView.floatCount;
    const end = Math.max(0, total - 1);
    zoomFloatRef.current = { count: countFloat, end, follow: true };
    setView({ end, count: countFloat, follow: true });
    setYView(null);
  }

  // Native wheel listener: ultra-smooth float zoom + horizontal pan
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !geom || total === 0) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      stopMomentum();
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const deltaModeScale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
      const deltaX = event.deltaX * deltaModeScale;
      const deltaY = event.deltaY * deltaModeScale;

      if (x > geom.plotW) {
        const anchor = priceAtY(y);
        if (anchor === null) return;
        const frac = Math.min(Math.max((y - geom.topPad) / geom.plotH, 0), 1);
        const d = Math.max(-240, Math.min(240, deltaY || deltaX));
        zoomPriceTo(geom.ySpan * Math.exp(d * 0.0022), anchor, frac);
        return;
      }

      if (event.shiftKey || (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 2)) {
        if (geom.stepX > 0) panByCandles((deltaX || deltaY) / geom.stepX);
        return;
      }

      const d = Math.max(-240, Math.min(240, deltaY));
      const factor = Math.exp(d * (event.ctrlKey ? 0.006 : 0.0024));
      const currentFloat = zoomFloatRef.current?.count ?? effView.floatCount;
      const clampedX = Math.min(x, geom.drawW);
      const idx = pickIndex(clampedX) ?? effView.count - 1;
      if (x <= geom.drawW) {
        setHoverX(x);
        setHoverY(y);
        setHoverIdx(idx);
      }
      const frac = x > geom.drawW ? 1 : effView.count > 1 ? idx / (effView.count - 1) : 1;
      const anchorGlobal = x > geom.drawW ? total - 1 : effView.start + idx;
      zoomTo(currentFloat * factor, anchorGlobal, frac);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geom, effView, total, visible, range, isTickStream]);

  const styleOptions: { id: ChartStyle; label: string }[] = [
    { id: 'candles', label: t('styleCandles') },
    { id: 'line', label: t('styleLine') },
    { id: 'area', label: t('styleArea') },
    { id: 'bars', label: t('styleBars') },
  ];

  const marketResLabel = isDailyMarket ? '1D' : '1m';
  const resolutionLabel = isDailyMarket
    ? '1D'
    : isLive
      ? isTickStream && !involvesMarket
        ? 'LIVE · ticks'
        : `LIVE · ${marketResLabel}`
      : isToday
        ? marketResLabel
        : '1D';

  const sourceBadge =
    isLive && !isDailyMarket && streamSource !== 'idle'
      ? streamSource === 'ws'
        ? 'KRAKEN WS'
        : streamSource === 'cb-ws'
          ? 'CB WS'
          : involvesMarket
            ? 'LIVE HTTP'
            : involvesCrypto
              ? '1s HTTP'
              : 'LIVE FX'
      : null;

  return (
    <div
      ref={wrapRef}
      data-candles={total}
      data-view={`${effView.start}:${effView.end}:${effView.count}:${yView ? 'y' : '-'}`}
      className="relative h-full w-full overflow-hidden bg-[color:var(--bg-surface)]"
    >
      {visible.length === 0 ? (
        <div className="grid h-full place-items-center text-xs text-[color:var(--text-muted)]">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[color:var(--accent)] pulse-dot" />
            <span className="sr-only">{isLive && !liveLoading ? t('liveWaiting') : t('loading')}</span>
          </div>
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            style={{ width: size.w, height: size.h, touchAction: 'none', cursor: drawTool === 'cursor' ? 'crosshair' : 'cell' }}
            className="block"
            onMouseMove={(e) => {
              const p = canvasPos(e);
              setHoverX(p.x);
              setHoverY(p.y);
              const cv = canvasRef.current;
              if (geom) {
                const plotBottom = geom.topPad + geom.plotH;
                if (p.x > geom.plotW && p.y <= plotBottom) {
                  if (cv) cv.style.cursor = 'ns-resize';
                  setHoverIdx(null);
                  return;
                }
                if (p.y > plotBottom && p.y <= plotBottom + TIME_AXIS_H && p.x <= geom.plotW) {
                  if (cv) cv.style.cursor = 'ew-resize';
                  setHoverIdx(null);
                  return;
                }
                if (cv) cv.style.cursor = 'crosshair';
              }
              const i = pickIndex(p.x);
              if (i !== null) setHoverIdx(i);
            }}
            onMouseLeave={() => {
              setHoverIdx(null);
              setHoverX(null);
              setHoverY(null);
            }}
            onPointerDown={(e) => {
              stopMomentum();
              pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
              const pos = canvasPos(e);
              if (drawTool !== 'cursor' && pointersRef.current.size === 1 && geom) {
                const plotBottomNow = geom.topPad + geom.plotH;
                if (pos.x <= geom.plotW && pos.y >= geom.topPad && pos.y <= plotBottomNow) {
                  const price = priceAtY(pos.y);
                  if (price !== null && price > 0) {
                    if (drawTool === 'hline') {
                      setDrawings((prev) => [
                        ...prev,
                        {
                          id: `${Date.now()}-${prev.length}`,
                          kind: 'hline',
                          price,
                          color: DRAW_COLORS[prev.length % DRAW_COLORS.length],
                        },
                      ]);
                      setDrawTool('cursor');
                    } else {
                      const t = timeAtX(pos.x);
                      if (t !== null) {
                        if (!pendingPoint) {
                          setPendingPoint({ t, p: price });
                        } else if (Math.abs(t - pendingPoint.t) > 1000) {
                          setDrawings((prev) => [
                            ...prev,
                            {
                              id: `${Date.now()}-${prev.length}`,
                              kind: 'trend',
                              t1: pendingPoint.t,
                              p1: pendingPoint.p,
                              t2: t,
                              p2: price,
                              color: DRAW_COLORS[prev.length % DRAW_COLORS.length],
                            },
                          ]);
                          setPendingPoint(null);
                          setDrawTool('cursor');
                        }
                      }
                    }
                  }
                  return;
                }
              }
              if (pointersRef.current.size === 2 && geom) {
                const [a, b] = [...pointersRef.current.values()];
                const rect = canvasRef.current?.getBoundingClientRect();
                const midX = (a.x + b.x) / 2 - (rect?.left ?? 0);
                const midY = (a.y + b.y) / 2 - (rect?.top ?? 0);
                const idx = pickIndex(Math.min(midX, geom.drawW)) ?? effView.count - 1;
                pinchRef.current = {
                  dist0: Math.hypot(a.x - b.x, a.y - b.y),
                  count0: zoomFloatRef.current?.count ?? effView.floatCount,
                  anchorGlobal: effView.start + idx,
                  frac: effView.count > 1 ? idx / (effView.count - 1) : 1,
                  midX0: midX,
                  stepX0: Math.max(geom.stepX, 1),
                  mode: midX > geom.plotW ? 'price' : 'time',
                  ySpan0: geom.ySpan,
                  yAnchor: priceAtY(midY) ?? (geom.yMin + geom.yMax) / 2,
                  yFrac: Math.min(Math.max((midY - geom.topPad) / geom.plotH, 0), 1),
                };
                dragRef.current = null;
              } else if (pointersRef.current.size === 1 && geom) {
                const plotBottom = geom.topPad + geom.plotH;
                if (pos.x > geom.plotW && pos.y <= plotBottom) {
                  dragRef.current = {
                    mode: 'price-zoom',
                    startY: e.clientY,
                    yMin0: geom.yMin,
                    ySpan0: geom.ySpan,
                    yMid0: (geom.yMin + geom.yMax) / 2,
                    panOnly: e.shiftKey,
                  };
                } else if (pos.y > plotBottom && pos.y <= plotBottom + TIME_AXIS_H && pos.x <= geom.plotW) {
                  dragRef.current = {
                    mode: 'time-zoom',
                    startX: e.clientX,
                    count0: zoomFloatRef.current?.count ?? effView.floatCount,
                    end0: effView.end,
                  };
                } else {
                  dragRef.current = {
                    mode: 'plot',
                    startX: e.clientX,
                    startY: e.clientY,
                    startEnd: effView.logicalEnd ?? effView.end,
                    stepX0: Math.max(geom.stepX, 0.5),
                    yMin0: geom.yMin,
                    ySpan0: geom.ySpan,
                    allowYPairPan: yView !== null,
                  };
                  dragSamplesRef.current = [{ t: performance.now(), x: e.clientX }];
                }
              }
            }}
            onPointerMove={(e) => {
              if (pointersRef.current.has(e.pointerId)) {
                pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
              }
              const pinch = pinchRef.current;
              if (pinch && pointersRef.current.size >= 2 && geom) {
                const [a, b] = [...pointersRef.current.values()];
                const dist = Math.hypot(a.x - b.x, a.y - b.y);
                if (dist > 0 && pinch.dist0 > 0) {
                  if (pinch.mode === 'price') {
                    zoomPriceTo(pinch.ySpan0 * (pinch.dist0 / dist), pinch.yAnchor, pinch.yFrac);
                  } else {
                    const rect = canvasRef.current?.getBoundingClientRect();
                    const midX = (a.x + b.x) / 2 - (rect?.left ?? 0);
                    const shift = (midX - pinch.midX0) / pinch.stepX0;
                    zoomTo(
                      pinch.count0 * (pinch.dist0 / dist),
                      pinch.anchorGlobal - shift,
                      pinch.frac
                    );
                  }
                }
                return;
              }
              const drag = dragRef.current;
              if (!drag || !geom) return;

              if (drag.mode === 'price-zoom') {
                const dy = e.clientY - drag.startY;
                if (drag.panOnly) {
                  const shift = (dy / geom.plotH) * drag.ySpan0;
                  setYView({ min: drag.yMin0 + shift, max: drag.yMin0 + shift + drag.ySpan0 });
                } else {
                  zoomPriceTo(drag.ySpan0 * Math.exp(dy * 0.007), drag.yMid0, 0.5);
                }
                return;
              }

              if (drag.mode === 'time-zoom') {
                const dx = e.clientX - drag.startX;
                zoomTo(drag.count0 * Math.exp(-dx * 0.006), drag.end0, 1);
                return;
              }

              dragSamplesRef.current.push({ t: performance.now(), x: e.clientX });
              if (dragSamplesRef.current.length > 12) dragSamplesRef.current.shift();
              const delta = (drag.startX - e.clientX) / drag.stepX0;
              const countFloat = zoomFloatRef.current?.count ?? effView.floatCount;
              const countInt = Math.max(1, Math.round(countFloat));
              const end = Math.min(
                Math.max(Math.round(drag.startEnd + delta), countInt - 1),
                total - 1 + maxRightOffset
              );
              const follow = end === total - 1;
              zoomFloatRef.current = { count: countFloat, end, follow };
              setView({ end, count: countFloat, follow });

              if (drag.allowYPairPan) {
                const dy = e.clientY - drag.startY;
                const shift = (dy / geom.plotH) * drag.ySpan0;
                setYView({ min: drag.yMin0 + shift, max: drag.yMin0 + shift + drag.ySpan0 });
              }
            }}
            onPointerUp={(e) => {
              const drag = dragRef.current;
              const wasPlotDragging = drag?.mode === 'plot' && pointersRef.current.size === 1;
              pointersRef.current.delete(e.pointerId);
              if (pointersRef.current.size < 2) pinchRef.current = null;
              dragRef.current = null;

              if (wasPlotDragging && drag?.mode === 'plot') {
                const samples = dragSamplesRef.current;
                const last = samples[samples.length - 1];
                const first = samples.find((sm) => last && last.t - sm.t <= 120);
                if (last && first && last.t > first.t) {
                  const vx = (last.x - first.x) / (last.t - first.t);
                  let vel = (-vx * 16.67) / drag.stepX0;
                  if (Math.abs(vel) > 0.3 && Math.abs(vel) < 45) {
                    const countFloat = zoomFloatRef.current?.count ?? effView.floatCount;
                    const countInt = Math.max(1, Math.round(countFloat));
                    let current = zoomFloatRef.current?.end ?? effView.end;
                    let lastFrame = performance.now();
                    const step = (now: number) => {
                      const dt = Math.min(50, Math.max(4, now - lastFrame));
                      lastFrame = now;
                      current += vel * (dt / 16.67);
                      vel *= Math.pow(0.92, dt / 16.67);
                      const end = Math.min(
                        Math.max(Math.round(current), countInt - 1),
                        total - 1 + maxRightOffset
                      );
                      const follow = end === total - 1;
                      zoomFloatRef.current = { count: countFloat, end, follow };
                      setView({ end, count: countFloat, follow });
                      if (Math.abs(vel) >= 0.05 && pointersRef.current.size === 0 && !follow) {
                        momentumRef.current = requestAnimationFrame(step);
                      } else {
                        momentumRef.current = null;
                      }
                    };
                    momentumRef.current = requestAnimationFrame(step);
                  }
                }
              }
              dragSamplesRef.current = [];
            }}
            onPointerCancel={(e) => {
              pointersRef.current.delete(e.pointerId);
              pinchRef.current = null;
              dragRef.current = null;
              dragSamplesRef.current = [];
            }}
            onWheel={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              const pos = canvasPos(e);
              if (geom && pos.x > geom.plotW) setYView(null);
              else resetZoom();
            }}
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setPendingPoint(null);
                setDrawTool('cursor');
              } else if (e.key === '+' || e.key === '=') {
                e.preventDefault();
                zoomByFactor(0.75);
              } else if (e.key === '-' || e.key === '_') {
                e.preventDefault();
                zoomByFactor(1.33);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                panByCandles(-Math.max(1, Math.round(effView.count * 0.08)));
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                panByCandles(Math.max(1, Math.round(effView.count * 0.08)));
              } else if (e.key === 'ArrowUp' && e.shiftKey) {
                e.preventDefault();
                zoomPriceByFactor(0.8);
              } else if (e.key === 'ArrowDown' && e.shiftKey) {
                e.preventDefault();
                zoomPriceByFactor(1.25);
              } else if (e.key === 'r' || e.key === 'R' || e.key === '0') {
                e.preventDefault();
                resetZoom();
              } else if (e.key === 'End') {
                e.preventDefault();
                jumpToLive();
              }
            }}
          />

          {/* Pulsing GPU live head dot */}
          {isLive && geom && (effView.end === total - 1) && (
            <div
              className="pointer-events-none absolute z-[5]"
              style={{
                left: geom.lastPtX,
                top: geom.lastPtY,
                transform: 'translate(-50%, -50%)',
                transition: 'left 260ms ease-out, top 260ms ease-out',
              }}
            >
              <span
                className="live-ping absolute inset-0 rounded-full"
                style={{
                  width: 20,
                  height: 20,
                  marginLeft: -10,
                  marginTop: -10,
                  backgroundColor: liveDotColor,
                }}
              />
              <span
                className="block rounded-full ring-2 ring-[color:var(--bg-surface)]"
                style={{
                  width: 9,
                  height: 9,
                  backgroundColor: liveDotColor,
                  boxShadow: `0 0 14px ${liveDotColor}`,
                }}
              />
            </div>
          )}

          {/* Help (? button): all explanations live in the popup, chart stays bare */}
          {legendCandle && (
            <>
              <button
                type="button"
                onClick={() => setHelpOpen((v) => !v)}
                aria-expanded={helpOpen}
                aria-label={`${t('aiHelp')} — ${base}/${quote} · ${resolutionLabel}`}
                title={t('aiHelp')}
                className={`absolute z-20 grid place-items-center rounded-full border shadow-lg backdrop-blur transition ${
                  embedded
                    ? 'left-1.5 top-1.5 h-7 w-7'
                    : 'left-2.5 top-[94px] h-8 w-8 sm:top-[100px]'
                } ${
                  helpOpen
                    ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                    : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/92 text-[color:var(--accent)] hover:border-[color:var(--accent)]'
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M9.5 9a2.5 2.5 0 1 1 3.4 2.3c-.8.3-.9.9-.9 1.7" />
                  <path d="M12 17h.01" />
                </svg>
                <span
                  className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full pulse-dot ring-2 ring-[color:var(--bg-surface)]"
                  style={{ backgroundColor: helpOpen ? 'var(--accent-ink)' : liveDotColor }}
                />
              </button>

              {helpOpen && (
                <div
                  className="fixed inset-0 z-[100] flex items-center justify-center p-4"
                  role="dialog"
                  aria-modal="true"
                  aria-label={`${base}/${quote} · ${resolutionLabel}`}
                >
                  <button
                    type="button"
                    aria-label={t('wClose')}
                    onClick={() => setHelpOpen(false)}
                    className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
                  />
                  <div className="rise relative z-10 w-full max-w-[380px] rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] p-4 shadow-2xl">
                    <button
                      type="button"
                      onClick={() => setHelpOpen(false)}
                      aria-label={t('wClose')}
                      className="absolute right-2.5 top-2.5 grid h-7 w-7 place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)] transition hover:text-[color:var(--text-primary)]"
                    >
                      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 pr-8 text-[12px] sm:text-[13px]">
                      <span className="flex items-center gap-1.5 font-semibold text-[color:var(--text-primary)]">
                        {isLive && !isDailyMarket && (
                          <span
                            className="h-1.5 w-1.5 rounded-full pulse-dot"
                            style={{ backgroundColor: liveDotColor }}
                          />
                        )}
                        {base}/{quote} · {resolutionLabel}
                      </span>
                      {sourceBadge && (
                        <span className="flex items-center gap-1 rounded bg-[color:var(--accent-soft)] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-[color:var(--accent)]">
                          {sourceBadge}
                          {typeof activeLatency === 'number' && activeLatency <= 5000 && (
                            <span className="opacity-80">{Math.round(activeLatency)}ms</span>
                          )}
                        </span>
                      )}
                      {isIntraday && !isDailyMarket && (isToday || streamSource !== 'idle') && (
                        <span className="flex items-center gap-1 rounded-full bg-[color:var(--accent-soft)] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-[color:var(--accent)]">
                          <span className="h-1.5 w-1.5 rounded-full bg-current pulse-dot" />
                          {t('liveRealtime')}
                        </span>
                      )}
                      {isIntraday && nowTick !== null && (
                        <span className="num font-mono text-[10px] text-[color:var(--text-muted)]">
                          {new Date(nowTick).toLocaleTimeString(locale, {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            timeZone: TZ,
                          })}{' '}
                          EAT
                        </span>
                      )}
                      <span className="num w-full font-mono text-[13px] font-semibold" style={{ color: legendColor }}>
                        {isTickStream ? (
                          <>
                            {formatVal(legendCandle.c, language, pDec)}
                            {typeof legendChange === 'number' && (
                              <>
                                {' '}
                                {legendChange >= 0 ? '+' : ''}
                                {legendChange.toFixed(3)}%
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            O {formatVal(legendCandle.o, language, pDec)} H {formatVal(legendCandle.h, language, pDec)} L{' '}
                            {formatVal(legendCandle.l, language, pDec)} C {formatVal(legendCandle.c, language, pDec)}
                            {typeof legendChange === 'number' && (
                              <>
                                {' '}
                                {legendChange >= 0 ? '+' : ''}
                                {legendChange.toFixed(2)}%
                              </>
                            )}
                          </>
                        )}
                      </span>
                      {prefs.ma && (
                        <span className="font-mono text-[10px] font-semibold text-amber-400">EMA20</span>
                      )}
                    </div>
                    <div className="mt-3 space-y-2.5 border-t border-[color:var(--border-subtle)] pt-3 text-[11.5px] leading-snug text-[color:var(--text-secondary)]">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                        {t('aiHelp')}
                      </p>
                      <p>• {t('chartHelpLive')}</p>
                      <p>• {t('chartHelpGestures')}</p>
                      <p>
                        • {t('chartHelpDraw')} {t('drawHintHline')}. {t('drawHintTrend1')}, {t('drawHintTrend2')}.
                      </p>
                      <p>• {t('chartHelpZoom')}</p>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {/* Compact floating zoom pill (icon-only; details in the ? help) */}
          {geom && (
            <div
              style={{ bottom: geom.bottomPad + 10 }}
              className="absolute left-3 z-20 flex items-center gap-0.5 rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/92 p-0.5 shadow-lg backdrop-blur"
            >
              <button
                type="button"
                aria-label="Zoom out"
                title="Zoom −"
                onClick={() => zoomByFactor(1.38)}
                disabled={effView.count >= total}
                className="grid h-7 w-7 place-items-center rounded-full text-[15px] font-semibold text-[color:var(--text-secondary)] transition hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)] disabled:opacity-35"
              >
                −
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                title="Zoom +"
                onClick={() => zoomByFactor(0.72)}
                disabled={effView.count <= minCount}
                className="grid h-7 w-7 place-items-center rounded-full text-[15px] font-semibold text-[color:var(--text-secondary)] transition hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-primary)] disabled:opacity-35"
              >
                +
              </button>
              {isZoomed && (
                <button
                  type="button"
                  aria-label={t('resetZoom')}
                  title={t('resetZoom')}
                  onClick={resetZoom}
                  className="grid h-7 w-7 place-items-center rounded-full text-[color:var(--accent)] transition hover:bg-[color:var(--accent-soft)]"
                >
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" />
                  </svg>
                </button>
              )}
            </div>
          )}

          {/* Snap back to live edge button when panned into history (icon-only) */}
          {isLive && !isFollowing && (
            <button
              type="button"
              onClick={jumpToLive}
              aria-label={t('liveJumpNow')}
              title={t('liveJumpNow')}
              style={{ right: (geom?.axisW ?? 72) + 10, bottom: (geom?.bottomPad ?? bottomPadPx) + 10 }}
              className="absolute z-20 grid h-9 w-9 place-items-center rounded-full border border-[color:var(--accent)]/40 bg-[color:var(--bg-surface)]/95 text-[color:var(--accent)] shadow-lg backdrop-blur transition hover:bg-[color:var(--accent)] hover:text-[color:var(--accent-ink)]"
            >
              <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M5 12h13M13 6l6 6-6 6" />
                <path d="M5 5v14" />
              </svg>
              <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-current pulse-dot ring-2 ring-[color:var(--bg-surface)]" />
            </button>
          )}

          {/* Auto-scale icon button at bottom of right price axis */}
          {geom && (
            <button
              type="button"
              onClick={() => setYView(null)}
              aria-label={t('autoScale')}
              title={t('autoScale')}
              style={{
                width: Math.max(40, geom.axisW - 8),
                right: 4,
                top: geom.topPad + geom.plotH + 3,
              }}
              className={`absolute z-20 grid h-[20px] place-items-center rounded transition ${
                yView === null
                  ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                  : 'border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4" />
              </svg>
            </button>
          )}

          {/* Personalization */}
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-label={t('chartSettings')}
            title={t('chartSettings')}
            aria-expanded={settingsOpen}
            className={`absolute z-20 grid place-items-center rounded-full border backdrop-blur transition ${
              embedded
                ? 'right-1.5 top-1.5 h-7 w-7'
                : 'right-3 top-[102px] h-8 w-8'
            } ${
              settingsOpen
                ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/85 text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
            }`}
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M4 8h10M18 8h2M4 16h4M12 16h8" />
              <circle cx="16" cy="8" r="2.2" fill="currentColor" stroke="none" />
              <circle cx="10" cy="16" r="2.2" fill="currentColor" stroke="none" />
            </svg>
          </button>

          {/* Drawing tools (horizontal + trend lines, saved per pair) */}
          <div
            className={
              embedded
                ? 'absolute left-1/2 top-1.5 z-20 flex -translate-x-1/2 flex-row items-center gap-1'
                : 'absolute left-3 top-[136px] z-20 flex flex-col gap-1'
            }
          >
            {(
              [
                {
                  id: 'cursor' as const,
                  label: t('drawCursor'),
                  icon: (
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" stroke="none">
                      <path d="M5 3l13 7-5.5 1.8L10 17.5z" />
                    </svg>
                  ),
                },
                {
                  id: 'hline' as const,
                  label: t('drawHline'),
                  icon: (
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M3 12h18M7 8v8M17 8v8" />
                    </svg>
                  ),
                },
                {
                  id: 'trend' as const,
                  label: t('drawTrend'),
                  icon: (
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M5 19L19 5" />
                      <circle cx="5" cy="19" r="2.2" fill="currentColor" stroke="none" />
                      <circle cx="19" cy="5" r="2.2" fill="currentColor" stroke="none" />
                    </svg>
                  ),
                },
              ]
            ).map((tool) => (
              <button
                key={tool.id}
                type="button"
                aria-label={tool.label}
                title={tool.label}
                aria-pressed={drawTool === tool.id}
                onClick={() => {
                  setDrawTool(tool.id);
                  if (tool.id !== 'trend') setPendingPoint(null);
                }}
                className={`grid place-items-center rounded-full border backdrop-blur transition ${
                  embedded ? 'h-7 w-7' : 'h-8 w-8'
                } ${
                  drawTool === tool.id
                    ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                    : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/85 text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]'
                }`}
              >
                {tool.icon}
              </button>
            ))}
            {(drawings.length > 0 || pendingPoint) && (
              <button
                type="button"
                aria-label={t('drawClear')}
                title={t('drawClear')}
                onClick={() => {
                  setDrawings([]);
                  setPendingPoint(null);
                }}
                className={`grid place-items-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]/85 text-[color:var(--negative)] backdrop-blur transition hover:bg-[color:var(--negative-soft)] ${
                  embedded ? 'h-7 w-7' : 'h-8 w-8'
                }`}
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 7h16M9.5 7V5h5v2m-7 0l1 13h7l1-13M10 11v5M14 11v5" />
                </svg>
              </button>
            )}
          </div>

          {settingsOpen && (
            <div
              className={
                embedded
                  ? 'fixed inset-0 z-[110] flex items-center justify-center p-4'
                  : 'contents'
              }
            >
              {embedded && (
                <button
                  type="button"
                  aria-label={t('wClose')}
                  onClick={() => setSettingsOpen(false)}
                  className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
                />
              )}
              <div
                role="dialog"
                aria-modal={embedded || undefined}
                aria-label={t('chartSettings')}
                className={
                  embedded
                    ? 'rise relative z-10 max-h-[85vh] w-[270px] overflow-y-auto rounded-2xl border border-[color:var(--border-strong)] bg-[color:var(--bg-surface)] p-3.5 shadow-2xl backdrop-blur-xl'
                    : 'absolute right-3 top-[140px] z-30 w-[238px] rounded-2xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] p-3.5 shadow-2xl backdrop-blur-xl'
                }
              >
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                {t('chartStyle')}
              </p>
              <div className="mt-1.5 grid grid-cols-4 gap-0.5 rounded-full bg-[color:var(--bg-canvas)] p-0.5">
                {styleOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      styleTouchedRef.current = true;
                      setPrefs((p) => ({ ...p, style: opt.id }));
                    }}
                    aria-pressed={effectiveStyle === opt.id}
                    className={`h-7 rounded-full text-[10px] font-semibold transition ${
                      effectiveStyle === opt.id
                        ? 'bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                        : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <p className="mt-3.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
                {t('chartTheme')}
              </p>
              <div className="mt-1.5 flex gap-2">
                {(Object.keys(PRESETS) as PresetId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    aria-label={id}
                    aria-pressed={prefs.preset === id}
                    onClick={() => setPrefs((p) => ({ ...p, preset: id }))}
                    className="h-8 w-8 rounded-full transition"
                    style={{
                      background: `linear-gradient(135deg, ${PRESETS[id].up} 50%, ${PRESETS[id].down} 50%)`,
                      boxShadow:
                        prefs.preset === id
                          ? '0 0 0 2px var(--bg-surface), 0 0 0 4px var(--accent)'
                          : '0 0 0 1px var(--border-subtle)',
                    }}
                  />
                ))}
              </div>

              <div className="mt-3.5 space-y-2">
                {(
                  [
                    { key: 'grid' as const, label: t('showGrid') },
                    { key: 'lastLine' as const, label: t('showLastPrice') },
                    { key: 'volume' as const, label: t('showVolume') },
                    { key: 'ma' as const, label: t('showMa') },
                    { key: 'spread' as const, label: t('showSpread') },
                  ]
                ).map((row) => (
                  <button
                    key={row.key}
                    type="button"
                    role="switch"
                    aria-checked={prefs[row.key]}
                    onClick={() => setPrefs((p) => ({ ...p, [row.key]: !p[row.key] }))}
                    className="flex w-full items-center justify-between text-[12px] font-medium text-[color:var(--text-secondary)]"
                  >
                    {row.label}
                    <span
                      className="relative h-5 w-9 shrink-0 rounded-full transition"
                      style={{ background: prefs[row.key] ? 'var(--accent)' : 'var(--bg-hover)' }}
                    >
                      <span
                        className="absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all"
                        style={{ left: prefs[row.key] ? 18 : 2 }}
                      />
                    </span>
                  </button>
                ))}
              </div>

              <div className="mt-3.5 flex items-center justify-between">
                <span className="text-[12px] font-medium text-[color:var(--text-secondary)]">{t('zoomTime')}</span>
                <span className="flex gap-1.5">
                  <button
                    type="button"
                    aria-label={t('resetZoom')}
                    title={t('resetZoom')}
                    onClick={resetZoom}
                    className="grid h-7 w-9 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)]"
                  >
                    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom out"
                    onClick={() => zoomByFactor(1.45)}
                    className="grid h-7 w-9 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)]"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom in"
                    onClick={() => zoomByFactor(0.68)}
                    className="grid h-7 w-9 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)]"
                  >
                    +
                  </button>
                </span>
              </div>

              <div className="mt-2 flex items-center justify-between">
                <span className="text-[12px] font-medium text-[color:var(--text-secondary)]">{t('zoomPrice')}</span>
                <span className="flex gap-1.5">
                  <button
                    type="button"
                    aria-label="Price zoom out"
                    onClick={() => zoomPriceByFactor(1.5)}
                    className="grid h-7 w-9 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)]"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Price zoom in"
                    onClick={() => zoomPriceByFactor(0.65)}
                    className="grid h-7 w-9 place-items-center rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-[color:var(--text-secondary)]"
                  >
                    +
                  </button>
                </span>
              </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
