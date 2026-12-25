import { env } from 'cloudflare:workers';
import { hasSameOrigin, requireWalletUser } from '@/app/lib/wallet-auth';
import { isAnyCurrency, isWalletCurrency, type AnyCurrency } from '@/app/lib/pairs';

const FALLBACK: { base: AnyCurrency; quote: AnyCurrency } = { base: 'BTC', quote: 'USD' };

function currentPair(user: { pair_base?: string; pair_quote?: string }): {
  base: AnyCurrency;
  quote: AnyCurrency;
} {
  const base = isAnyCurrency(user.pair_base) ? user.pair_base : FALLBACK.base;
  const quote = isAnyCurrency(user.pair_quote) ? user.pair_quote : FALLBACK.quote;
  return base === quote ? FALLBACK : { base, quote };
}

function currentWalletCurrency(user: { wallet_currency?: string }): AnyCurrency {
  return isWalletCurrency(user.wallet_currency) ? user.wallet_currency : 'MGA';
}

export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;
  const pair = currentPair(user);
  return Response.json(
    {
      pairBase: pair.base,
      pairQuote: pair.quote,
      // The user's own wallet currency; MGA when never picked.
      walletCurrency: currentWalletCurrency(user),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  let body: { pairBase?: unknown; pairQuote?: unknown; walletCurrency?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const statements = [];

  // Pair preference (chart + trade) — both legs required when present.
  if (body.pairBase !== undefined || body.pairQuote !== undefined) {
    const baseRaw = typeof body.pairBase === 'string' ? body.pairBase.toUpperCase() : '';
    const quoteRaw = typeof body.pairQuote === 'string' ? body.pairQuote.toUpperCase() : '';
    if (!isAnyCurrency(baseRaw) || !isAnyCurrency(quoteRaw) || baseRaw === quoteRaw) {
      return Response.json({ error: 'Paire invalide.' }, { status: 400 });
    }
    statements.push(
      env.DB.prepare('UPDATE wallet_users SET pair_base = ?, pair_quote = ? WHERE id = ?')
        .bind(baseRaw, quoteRaw, user.id),
    );
  }

  // Own wallet currency (MGA by default, corridors allowed).
  let nextWalletCurrency: string | null = null;
  if (body.walletCurrency !== undefined) {
    const raw =
      typeof body.walletCurrency === 'string' ? body.walletCurrency.trim().toUpperCase() : '';
    if (!isWalletCurrency(raw)) {
      return Response.json({ error: 'Devise de portefeuille invalide.' }, { status: 400 });
    }
    nextWalletCurrency = raw;
    statements.push(
      env.DB.prepare('UPDATE wallet_users SET wallet_currency = ? WHERE id = ?')
        .bind(raw, user.id),
    );
  }

  if (statements.length === 0) {
    return Response.json({ error: 'Aucune préférence valide.' }, { status: 400 });
  }

  await env.DB.batch(statements);

  const pair = currentPair({
    pair_base:
      body.pairBase !== undefined ? String(body.pairBase).toUpperCase() : user.pair_base,
    pair_quote:
      body.pairQuote !== undefined ? String(body.pairQuote).toUpperCase() : user.pair_quote,
  });
  return Response.json(
    {
      pairBase: pair.base,
      pairQuote: pair.quote,
      walletCurrency: (nextWalletCurrency ?? currentWalletCurrency(user)) as AnyCurrency,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
