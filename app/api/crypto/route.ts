import { getPairTicker } from '@/app/lib/fx-server';
import { isAnyCurrency } from '@/app/lib/pairs';

/**
 * Fast ticker for the live chart: crypto pairs (Kraken/Coinbase) and
 * fiat / listed-market pairs (live FX overlay + Yahoo quotes).
 * Returns the live cross rate (mid/bid/ask) for `base`/`quote`.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const baseRaw = (params.get('base') || 'BTC').toUpperCase();
  const quoteRaw = (params.get('quote') || 'USD').toUpperCase();

  if (!isAnyCurrency(baseRaw) || !isAnyCurrency(quoteRaw) || baseRaw === quoteRaw) {
    return Response.json({ error: 'Paire invalide.' }, { status: 400 });
  }

  const ticker = await getPairTicker(baseRaw, quoteRaw);
  if (!ticker || !(ticker.mid > 0)) {
    return Response.json(
      { error: 'Cours indisponible, réessayez dans un instant.' },
      { status: 502 },
    );
  }

  return Response.json(
    {
      base: baseRaw,
      quote: quoteRaw,
      mid: ticker.mid,
      bid: ticker.bid,
      ask: ticker.ask,
      timestamp: Date.now(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
