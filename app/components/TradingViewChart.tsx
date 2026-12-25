'use client';

import { useEffect, useId, useRef, useState, memo } from 'react';

interface TradingViewChartProps {
  symbol: string;
  theme?: 'dark' | 'light';
  locale?: string;
  /** Controls the outer box size. Defaults to filling its parent. */
  className?: string;
  /** Overrides the viewport-based default interval ('D' when compact). */
  interval?: string;
}

function TradingViewChart({
  symbol,
  theme = 'dark',
  locale = 'fr',
  className,
  interval,
}: TradingViewChartProps) {
  const container = useRef<HTMLDivElement>(null);
  // TradingView looks the container up by id — it MUST exist and match.
  const containerId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  // Compact = phone-sized viewport: hide TradingView's own toolbars so the
  // candles get the full width/height instead of fighting the UI chrome.
  // Always start false so SSR and the first client render match; the effect
  // below syncs the real viewport value right after mount.
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setCompact(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const el = container.current;
    if (!el) return;

    el.id = containerId;
    el.replaceChildren();

    const widget = document.createElement('div');
    widget.className = 'tradingview-widget-container__widget';
    widget.style.height = 'calc(100% - 32px)';
    widget.style.width = '100%';
    el.appendChild(widget);

    const copyright = document.createElement('div');
    copyright.className = 'tradingview-widget-copyright';
    copyright.style.height = '32px';
    copyright.innerHTML =
      '<a href="https://www.tradingview.com/" rel="noopener nofollow" target="_blank" style="color:var(--text-muted);font-size:11px;text-decoration:none">Track all markets on TradingView</a>';
    el.appendChild(copyright);

    const isLight = theme === 'light';
    const script = document.createElement('script');
    script.src =
      'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      autosize: true,
      symbol,
      // Daily candles when forced (MGA-first pairs are illiquid hourly)
      // or on phones: hourly MGA candles are mostly empty and unreadable.
      interval: interval ?? (compact ? 'D' : '60'),
      timezone: 'Indian/Antananarivo',
      theme: isLight ? 'light' : 'dark',
      style: '1',
      locale,
      backgroundColor: isLight ? '#ffffff' : '#0c131c',
      gridColor: isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.12)',
      // Always show TradingView's own toolbar/legend/drawing tools.
      // The chart page offsets the widget below our floating controls, so
      // these options are no longer covered by our interface — including
      // on phones, where hiding them made TradingView unusable.
      hide_top_toolbar: false,
      hide_side_toolbar: false,
      hide_legend: false,
      hide_volume: true,
      allow_symbol_change: false,
      save_image: false,
      calendar: false,
      details: false,
      withdateranges: true,
      support_host: 'https://www.tradingview.com',
      container_id: containerId,
    });
    el.appendChild(script);

    return () => {
      el.replaceChildren();
    };
  }, [symbol, theme, locale, containerId, compact, interval]);

  return (
    <div
      ref={container}
      className={`tradingview-widget-container h-full w-full overflow-hidden bg-[color:var(--bg-surface)] ${className ?? ''}`}
    />
  );
}

export default memo(TradingViewChart);
