import { env } from 'cloudflare:workers';
import { hasSameOrigin, requireAdmin } from '@/app/lib/wallet-auth';
import { expireDuePositions } from '@/app/lib/trade-exec';

type TradeRow = {
  id: string;
  user_id: string;
  name: string;
  email: string;
  mode: 'real' | 'demo';
  base_currency: string | null;
  quote_currency: string | null;
  currency: string;
  side: 'buy' | 'sell';
  amount_micro: number;
  quote_amount_micro: number | null;
  rate_micro: number;
  total_mga: number;
  created_at: number;
  expires_at: number | null;
  expiry_status: string | null;
  closed_at: number | null;
  close_rate_micro: number | null;
};

export async function GET(request: Request) {
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  const url = new URL(request.url);
  const modeFilter = url.searchParams.get('mode');
  const query = (url.searchParams.get('q') ?? '').trim().toLowerCase();
  const limitRaw = Number(url.searchParams.get('limit') ?? '150');
  const limit = Number.isSafeInteger(limitRaw) ? Math.min(300, Math.max(10, limitRaw)) : 150;

  const [realRes, demoRes] = await Promise.all([
    modeFilter === 'demo'
      ? Promise.resolve({ results: [] as TradeRow[] })
      : env.DB.prepare(
          `SELECT t.id, t.user_id, u.name, u.email, 'real' AS mode,
                  t.base_currency, t.quote_currency, t.currency, t.side,
                  t.amount_micro, t.quote_amount_micro, t.rate_micro, t.total_mga,
                  t.created_at, t.expires_at, t.expiry_status, t.closed_at, t.close_rate_micro
           FROM wallet_trades t JOIN wallet_users u ON u.id = t.user_id
           ORDER BY t.created_at DESC, t.id DESC LIMIT ?`,
        )
          .bind(limit)
          .all<TradeRow>(),
    modeFilter === 'real'
      ? Promise.resolve({ results: [] as TradeRow[] })
      : env.DB.prepare(
          `SELECT t.id, t.user_id, u.name, u.email, 'demo' AS mode,
                  t.base_currency, t.quote_currency, t.currency, t.side,
                  t.amount_micro, t.quote_amount_micro, t.rate_micro, t.total_mga,
                  t.created_at, t.expires_at, t.expiry_status, t.closed_at, t.close_rate_micro
           FROM demo_trades t JOIN wallet_users u ON u.id = t.user_id
           ORDER BY t.created_at DESC, t.id DESC LIMIT ?`,
        )
          .bind(limit)
          .all<TradeRow>(),
  ]);

  let trades = [...(realRes.results ?? []), ...(demoRes.results ?? [])]
    .sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id))
    .map((row) => {
      const base = row.base_currency ?? row.currency;
      const quote = row.quote_currency ?? 'MGA';
      const quoteAmountMicro =
        typeof row.quote_amount_micro === 'number'
          ? row.quote_amount_micro
          : row.total_mga * 1_000_000;
      return {
        id: row.id,
        userId: row.user_id,
        name: row.name,
        email: row.email,
        mode: row.mode,
        base,
        quote,
        side: row.side,
        amount: row.amount_micro / 1_000_000,
        quoteAmount: quoteAmountMicro / 1_000_000,
        rate: row.rate_micro / 1_000_000,
        totalMga: row.total_mga,
        createdAt: row.created_at,
        expiresAt: row.expires_at ?? null,
        expiryStatus:
          row.expiry_status === 'open' ||
          row.expiry_status === 'closed' ||
          row.expiry_status === 'cancelled'
            ? row.expiry_status
            : null,
        closedAt: row.closed_at ?? null,
        closeRate:
          typeof row.close_rate_micro === 'number' ? row.close_rate_micro / 1_000_000 : null,
      };
    });

  if (query) {
    trades = trades.filter(
      (trade) =>
        trade.email.toLowerCase().includes(query) ||
        trade.name.toLowerCase().includes(query) ||
        `${trade.base}/${trade.quote}`.toLowerCase().includes(query) ||
        trade.id.toLowerCase().includes(query),
    );
  }
  trades = trades.slice(0, limit);

  return Response.json(
    {
      trades,
      totals: {
        real: (realRes.results ?? []).length,
        demo: (demoRes.results ?? []).length,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  let body: {
    action?: unknown;
    id?: unknown;
    mode?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const id = typeof body.id === 'string' ? body.id.trim() : '';
  if (!id || id.length > 64) {
    return Response.json({ error: 'Trade invalide.' }, { status: 400 });
  }
  const mode = body.mode === 'demo' ? 'demo' : body.mode === 'real' ? 'real' : null;
  if (!mode) {
    return Response.json({ error: 'Mode invalide.' }, { status: 400 });
  }
  const table = mode === 'demo' ? 'demo_trades' : 'wallet_trades';
  const row = await env.DB.prepare(
    `SELECT id, user_id, side, expiry_status, expires_at FROM ${table} WHERE id = ? LIMIT 1`,
  )
    .bind(id)
    .first<{
      id: string;
      user_id: string;
      side: string;
      expiry_status: string | null;
      expires_at: number | null;
    }>();
  if (!row) {
    return Response.json({ error: 'Trade introuvable.' }, { status: 404 });
  }

  const now = Math.floor(Date.now() / 1000);

  if (body.action === 'delete_trade') {
    // If this row is an open timed position, remove it without closing it.
    // If another trade points to it as its closing trade, detach the link.
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE ${table} SET close_trade_id = NULL WHERE close_trade_id = ?`,
      ).bind(id),
      env.DB.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id),
    ]);
    return Response.json({ ok: true, deleted: id, mode }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  if (body.action === 'close_position') {
    if (row.expiry_status !== 'open' || !row.expires_at) {
      return Response.json(
        { error: 'Cette position n’est pas une position ouverte avec expiration.' },
        { status: 400 },
      );
    }
    await env.DB.prepare(
      `UPDATE ${table} SET expires_at = ? WHERE id = ? AND user_id = ? AND expiry_status = 'open'`,
    )
      .bind(now, id, row.user_id)
      .run();
    const result = await expireDuePositions({
      userId: row.user_id,
      demoMode: mode === 'demo',
      now,
    });
    const updated = await env.DB.prepare(
      `SELECT expiry_status FROM ${table} WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first<{ expiry_status: string | null }>();
    return Response.json(
      {
        ok: true,
        id,
        mode,
        expiryStatus: updated?.expiry_status ?? null,
        closed: result.closed,
        cancelled: result.cancelled,
        pending: result.pending,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return Response.json({ error: 'Action administrateur inconnue.' }, { status: 400 });
}
