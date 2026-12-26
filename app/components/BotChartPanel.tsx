'use client';

import { useState } from 'react';
import { useBot } from '../contexts/BotContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';
import { pairRate } from '../lib/pairs';
import { useCryptoStream } from '../lib/useCryptoStream';
import LiveChart, { type LiveChartRange } from './LiveChart';

const RANGES: { id: LiveChartRange; key: string }[] = [
  { id: 'live', key: 'tfLive' },
  { id: 'today', key: 'tfToday' },
  { id: '7d', key: 'range7d' },
  { id: '1m', key: 'range1m' },
  { id: '3m', key: 'range3m' },
];

/**
 * Live candlestick/bar chart of the pair the bot is configured on, embedded
 * directly in the bot page so users can follow price action while the bot
 * scans and executes. Reuses the full LiveChart (styles, zoom, drawings,
 * timeframes) with embedded mode keeping its panels inside the viewport.
 */
export default function BotChartPanel() {
  const { t } = useLanguage();
  const { quotes, lastUpdated } = useMarket();
  const { bot } = useBot();
  const [range, setRange] = useState<LiveChartRange>('live');

  const pair = pairRate(quotes, bot.base, bot.quote);
  const pairRateNow = pair?.mid ?? 0;
  const baseChange = bot.base === 'MGA' ? 0 : quotes?.[bot.base]?.change24hPct ?? null;
  const quoteChange = bot.quote === 'MGA' ? 0 : quotes?.[bot.quote]?.change24hPct ?? null;
  const pairChange =
    typeof baseChange === 'number' && typeof quoteChange === 'number'
      ? ((1 + baseChange / 100) / (1 + quoteChange / 100) - 1) * 100
      : null;

  const {
    tick: liveTick,
    source: streamSource,
    subscribe: subscribeTick,
  } = useCryptoStream(bot.base, bot.quote, quotes);

  const chartRateNow = liveTick?.mid ?? pairRateNow;
  const chartBidNow = liveTick?.bid ?? pair?.bid ?? chartRateNow;
  const chartAskNow = liveTick?.ask ?? pair?.ask ?? chartRateNow;
  const chartLastUpdated = liveTick?.timestamp ?? lastUpdated;

  return (
    <section className="panel overflow-hidden p-0" aria-label={t('botChartTitle')}>
      <div className="flex items-center justify-between gap-2 px-2.5 py-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="num truncate font-mono text-[13px] font-black text-[color:var(--text-primary)]">
            {bot.base}/{bot.quote}
          </span>
          {bot.active && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[color:var(--positive)] bg-[color:var(--accent-soft)] px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-wider text-[color:var(--positive)]">
              <span className="h-1.5 w-1.5 rounded-full bg-current pulse-dot" aria-hidden />
              {t('botActive')}
            </span>
          )}
          {typeof pairChange === 'number' && (
            <span
              className="num shrink-0 font-mono text-[10px] font-bold"
              style={{ color: pairChange >= 0 ? 'var(--positive)' : 'var(--negative)' }}
            >
              {pairChange >= 0 ? '+' : ''}
              {pairChange.toFixed(2)}%
            </span>
          )}
        </div>
        <a
          href={`/chart?pair=${bot.base}${bot.quote}`}
          className="shrink-0 rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-canvas)] px-2 py-1 text-[9.5px] font-semibold text-[color:var(--accent)] no-underline transition hover:border-[color:var(--accent)]"
        >
          {t('botChartOpen')} ↗
        </a>
      </div>

      <div className="flex items-center gap-1.5 border-y border-[color:var(--border-subtle)] px-2 py-0.5">
        <div
          className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
          role="group"
          aria-label={t('botChartTitle')}
        >
          {RANGES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setRange(item.id)}
              aria-pressed={range === item.id}
              className={`flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[10px] font-semibold transition ${
                range === item.id
                  ? 'border-transparent bg-[color:var(--accent)] text-[color:var(--accent-ink)]'
                  : 'border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]'
              }`}
            >
              {item.id === 'live' && (
                <span
                  className={`h-1.5 w-1.5 rounded-full pulse-dot ${
                    range === 'live' ? 'bg-[color:var(--accent-ink)]' : 'bg-[color:var(--accent)]'
                  }`}
                />
              )}
              {t(item.key)}
            </button>
          ))}
        </div>
      </div>

      <div className="bot-chart-frame relative">
        <LiveChart
          base={bot.base}
          quote={bot.quote}
          liveStyle="candles"
          range={range}
          pairRateNow={chartRateNow}
          lastUpdated={chartLastUpdated}
          liveBid={chartBidNow}
          liveAsk={chartAskNow}
          latencyMs={liveTick?.latencyMs}
          streamSource={streamSource}
          streamDir={liveTick?.dir ?? 'flat'}
          change24hPct={pairChange}
          subscribeTick={subscribeTick}
          topPadPx={32}
          bottomPadPx={23}
          embedded
        />
      </div>
    </section>
  );
}
