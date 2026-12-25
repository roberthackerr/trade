'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useLanguage } from '../contexts/LanguageContext';
import { useTheme } from '../contexts/ThemeContext';
import {
  API_BASE_PATH,
  CORRIDORS,
  formatNumber,
  type CurrencyCode,
  type HistoryPoint,
  type HistoryResponse,
  type PairQuote,
} from '../lib/fx';
import { tradingViewFiatSymbol } from '../lib/pairs';

const TradingViewChart = dynamic(() => import('./TradingViewChart'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[420px] items-center justify-center rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] text-xs text-[color:var(--text-muted)]">
      Loading chart...
    </div>
  ),
});

interface SpotChartProps {
  currency: CurrencyCode;
  quote: PairQuote | null;
}

type ChartMode = 'mga' | 'tv-chart';
type RangeOption = '7d' | '1m' | '3m';

export default function SpotChart({ currency, quote }: SpotChartProps) {
  const { t, tf, language } = useLanguage();
  const { theme } = useTheme();
  const [mode, setMode] = useState<ChartMode>('tv-chart');
  const [range, setRange] = useState<RangeOption>('1m');
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const meta = useMemo(
    () => CORRIDORS.find((c) => c.code === currency) ?? CORRIDORS[0],
    [currency]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setHoverIdx(null);

    fetch(`${API_BASE_PATH}/api/history?currency=${currency}&range=${range}`)
      .then((res) => (res.ok ? (res.json() as Promise<HistoryResponse>) : null))
      .then((data) => {
        if (!active) return;
        setHistory(data);
      })
      .catch(() => {
        if (!active) return;
        setHistory(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [currency, range]);

  const points: HistoryPoint[] = useMemo(() => {
    if (!history?.points?.length) return [];
    const base = [...history.points];
    if (quote?.rateMga && quote.rateMga > 0) {
      const today = new Date().toISOString().slice(0, 10);
      if (base[base.length - 1]?.date === today) {
        base[base.length - 1] = { date: today, rate: quote.rateMga };
      } else {
        base.push({ date: today, rate: quote.rateMga });
      }
    }
    return base;
  }, [history, quote]);

  const svgGeom = useMemo(() => {
    const width = 820;
    const height = 300;
    const padL = 16;
    const padR = 72;
    const padT = 20;
    const padB = 28;

    if (points.length < 2) {
      return null;
    }

    const rates = points.map((p) => p.rate);
    const min = Math.min(...rates);
    const max = Math.max(...rates);
    const span = max - min || max * 0.01 || 1;
    const yMin = min - span * 0.12;
    const yMax = max + span * 0.12;
    const ySpan = yMax - yMin || 1;

    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const coords = points.map((p, idx) => {
      const x = padL + (idx / (points.length - 1)) * plotW;
      const y = padT + (1 - (p.rate - yMin) / ySpan) * plotH;
      return { x, y, ...p };
    });

    const linePath = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');

    const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(
      padT + plotH
    ).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

    const gridSteps = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
      const value = yMax - ratio * ySpan;
      const y = padT + ratio * plotH;
      return { y, value };
    });

    return { width, height, padL, padR, padT, padB, plotW, plotH, coords, linePath, areaPath, gridSteps, min, max };
  }, [points]);

  const activePoint =
    hoverIdx !== null && svgGeom?.coords[hoverIdx]
      ? svgGeom.coords[hoverIdx]
      : svgGeom?.coords[svgGeom.coords.length - 1] ?? null;

  const periodHigh = svgGeom ? svgGeom.max : history?.high ?? null;
  const periodLow = svgGeom ? svgGeom.min : history?.low ?? null;

  const periodChange = useMemo(() => {
    if (points.length < 2) return history?.changePct ?? null;
    const first = points[0].rate;
    const last = points[points.length - 1].rate;
    return first > 0 ? ((last - first) / first) * 100 : null;
  }, [points, history]);

  const isPositive = typeof periodChange === 'number' && periodChange >= 0;

  return (
    <div className="panel-flat overflow-hidden">
      {/* Pair headline & KPIs */}
      <div className="flex flex-col justify-between gap-4 border-b border-[color:var(--border-subtle)] p-4 lg:flex-row lg:items-end">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-lg leading-none">{meta.flag}</span>
            <h3 className="text-lg font-semibold tracking-tight text-[color:var(--text-primary)]">
              {currency} / MGA
            </h3>
            <span className="badge">
              {t('marketNote').split('·')[0].trim()}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-baseline gap-3">
            <span className="num font-mono text-3xl font-semibold tracking-tight text-[color:var(--text-primary)]">
              {quote ? formatNumber(quote.rateMga, meta.decimals, language) : '—'}
            </span>
            <span className="text-sm font-medium text-[color:var(--text-muted)]">MGA</span>
            {typeof periodChange === 'number' && (
              <span
                className="num font-mono text-xs font-semibold"
                style={{ color: isPositive ? 'var(--positive)' : 'var(--negative)' }}
              >
                {isPositive ? '+' : ''}
                {periodChange.toFixed(2)}% ({range.toUpperCase()})
              </span>
            )}
          </div>

          <p className="mt-2 text-[11px] text-[color:var(--text-muted)]">
            {tf('chartCaption', { code: currency })}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-5">
          {[
            { label: t('bid'), value: quote?.bidMga },
            { label: t('ask'), value: quote?.askMga },
            { label: t('high24'), value: periodHigh ?? undefined },
            { label: t('low24'), value: periodLow ?? undefined },
          ].map((item) => (
            <div key={item.label}>
              <p className="text-[10px] uppercase tracking-wider text-[color:var(--text-muted)]">
                {item.label}
              </p>
              <p className="num mt-0.5 font-mono text-[13px] text-[color:var(--text-secondary)]">
                {typeof item.value === 'number'
                  ? formatNumber(item.value, meta.decimals, language)
                  : '—'}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Mode & timeframe controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="flex items-center gap-1 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-1">
          {(
            [
              { id: 'mga' as const, label: t('chartSimple') },
              { id: 'tv-chart' as const, label: t('chartAdvanced') },
            ]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setMode(item.id)}
              aria-pressed={mode === item.id}
              className={`tab ${mode === item.id ? 'tab-active' : ''}`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {mode === 'mga' && (
          <div className="flex items-center gap-1 rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-1">
            {(
              [
                { id: '7d' as const, label: t('range7d') },
                { id: '1m' as const, label: t('range1m') },
                { id: '3m' as const, label: t('range3m') },
              ]
            ).map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setRange(r.id)}
                aria-pressed={range === r.id}
                className={`rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition ${
                  range === r.id
                    ? 'bg-[color:var(--text-primary)] text-[color:var(--bg-canvas)]'
                    : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
                }`}
              >
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {mode === 'mga' && (
        <div className="px-4 pb-4">
          <div className="rounded-xl border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] p-3">
            <div className="mb-2 flex items-center justify-between gap-3 text-[11px]">
              <span className="num font-mono text-[color:var(--text-muted)]">
                {activePoint ? activePoint.date : '—'}
              </span>
              <span className="num font-mono text-[color:var(--text-secondary)]">
                {activePoint
                  ? `1 ${currency} = ${formatNumber(activePoint.rate, meta.decimals, language)} MGA`
                  : '—'}
              </span>
            </div>

            {loading ? (
              <div className="flex h-[280px] items-center justify-center text-xs text-[color:var(--text-muted)]">
                {t('loading')}
              </div>
            ) : !svgGeom ? (
              <div className="flex h-[280px] items-center justify-center text-xs text-[color:var(--text-muted)]">
                {t('errorRate')}
              </div>
            ) : (
              <div className="relative w-full overflow-hidden">
                <svg
                  viewBox={`0 0 ${svgGeom.width} ${svgGeom.height}`}
                  className="h-[280px] w-full select-none"
                  onMouseLeave={() => setHoverIdx(null)}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const relX = ((e.clientX - rect.left) / rect.width) * svgGeom.width;
                    let best = 0;
                    let bestDist = Infinity;
                    svgGeom.coords.forEach((c, idx) => {
                      const dist = Math.abs(c.x - relX);
                      if (dist < bestDist) {
                        bestDist = dist;
                        best = idx;
                      }
                    });
                    setHoverIdx(best);
                  }}
                >
                  <defs>
                    <linearGradient id="mgaAreaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
                      <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
                    </linearGradient>
                  </defs>

                  {svgGeom.gridSteps.map((g, i) => (
                    <g key={i}>
                      <line
                        x1={svgGeom.padL}
                        y1={g.y}
                        x2={svgGeom.width - svgGeom.padR}
                        y2={g.y}
                        stroke="var(--border-subtle)"
                        strokeDasharray="3 4"
                      />
                      <text
                        x={svgGeom.width - svgGeom.padR + 8}
                        y={g.y + 3}
                        fill="var(--text-muted)"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {formatNumber(g.value, 0, language)}
                      </text>
                    </g>
                  ))}

                  <path d={svgGeom.areaPath} fill="url(#mgaAreaGrad)" />
                  <path
                    d={svgGeom.linePath}
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    style={{
                      strokeDasharray: '2000',
                      strokeDashoffset: '0',
                      animation: 'drawLine 1s ease-out forwards',
                    }}
                  />

                  {[0, Math.floor(svgGeom.coords.length / 2), svgGeom.coords.length - 1].map(
                    (idx) => {
                      const pt = svgGeom.coords[idx];
                      if (!pt) return null;
                      return (
                        <text
                          key={idx}
                          x={pt.x}
                          y={svgGeom.height - 6}
                          textAnchor={
                            idx === 0
                              ? 'start'
                              : idx === svgGeom.coords.length - 1
                                ? 'end'
                                : 'middle'
                          }
                          fill="var(--text-muted)"
                          fontSize="10"
                          fontFamily="monospace"
                        >
                          {pt.date.slice(5)}
                        </text>
                      );
                    }
                  )}

                  {activePoint && (
                    <g>
                      <line
                        x1={activePoint.x}
                        y1={svgGeom.padT}
                        x2={activePoint.x}
                        y2={svgGeom.padT + svgGeom.plotH}
                        stroke="var(--border-strong)"
                        strokeDasharray="2 3"
                      />
                      <circle
                        cx={activePoint.x}
                        cy={activePoint.y}
                        r="4"
                        fill="var(--accent)"
                        stroke="var(--bg-canvas)"
                        strokeWidth="2"
                      />
                    </g>
                  )}
                </svg>

                <style>{`
                  @keyframes drawLine {
                    from { stroke-dashoffset: 2000; }
                    to { stroke-dashoffset: 0; }
                  }
                `}</style>
              </div>
            )}
          </div>
        </div>
      )}

      {mode === 'tv-chart' && (
        <div className="px-4 pb-4">
          <div className="h-[min(62vh,640px)] min-h-[400px] w-full overflow-hidden rounded-xl border border-[color:var(--border-subtle)]">
            {tradingViewFiatSymbol(currency, 'MGA') ? (
              <TradingViewChart
                symbol={tradingViewFiatSymbol(currency, 'MGA')!}
                theme={theme}
              />
            ) : (
              <div className="grid h-full place-items-center px-6 text-center text-sm text-[color:var(--text-muted)]">
                {t('tvUnavailable')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
