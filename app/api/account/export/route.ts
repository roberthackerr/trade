import { env } from 'cloudflare:workers';
import { requireWalletUser } from '@/app/lib/wallet-auth';

/** Download a portable JSON copy of the signed-in user's own data. */
export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const queries: Record<string, string> = {
    wallet: 'SELECT * FROM wallet_accounts WHERE user_id = ? LIMIT 1',
    holdings: 'SELECT * FROM wallet_holdings WHERE user_id = ? ORDER BY currency',
    trades: 'SELECT * FROM wallet_trades WHERE user_id = ? ORDER BY created_at DESC',
    positions:
      'SELECT * FROM wallet_leverage_positions WHERE user_id = ? ORDER BY created_at DESC',
    requests: 'SELECT * FROM wallet_requests WHERE user_id = ? ORDER BY created_at DESC',
    ledger: 'SELECT * FROM wallet_ledger WHERE user_id = ? ORDER BY created_at DESC',
    cryptoAddresses:
      'SELECT * FROM wallet_crypto_addresses WHERE user_id = ? ORDER BY created_at DESC',
    cryptoDeposits:
      'SELECT * FROM wallet_crypto_deposits WHERE user_id = ? ORDER BY created_at DESC',
    cryptoWithdrawals:
      'SELECT * FROM wallet_crypto_withdrawals WHERE user_id = ? ORDER BY created_at DESC',
    notifications:
      'SELECT * FROM wallet_notifications WHERE user_id = ? ORDER BY created_at DESC',
    aiAccess: 'SELECT * FROM wallet_ai_access WHERE user_id = ? LIMIT 1',
    aiPredictions:
      'SELECT * FROM wallet_ai_predictions WHERE user_id = ? ORDER BY created_at DESC',
    adjustments: 'SELECT * FROM wallet_adjustments WHERE user_id = ? ORDER BY created_at DESC',
    demo: 'SELECT * FROM demo_accounts WHERE user_id = ? LIMIT 1',
    demoHoldings: 'SELECT * FROM demo_holdings WHERE user_id = ? ORDER BY currency',
    demoTrades: 'SELECT * FROM demo_trades WHERE user_id = ? ORDER BY created_at DESC',
    kyc: 'SELECT * FROM kyc_submissions WHERE user_id = ? LIMIT 1',
  };

  const entries = Object.entries(queries);
  const results = await Promise.all(
    entries.map(async ([key, sql]) => {
      try {
        const rows = await env.DB.prepare(sql).bind(user.id).all();
        return [key, rows.results ?? []] as const;
      } catch {
        // A missing optional table must never block the rest of the export.
        return [key, []] as const;
      }
    }),
  );

  const payload = {
    exportedAt: new Date().toISOString(),
    account: {
      id: user.id,
      email: user.email,
      name: user.name,
      username: user.username,
      isAdmin: user.is_admin === 1,
      demoMode: user.demo_mode === 1,
      walletCurrency: user.wallet_currency,
      pairBase: user.pair_base,
      pairQuote: user.pair_quote,
    },
    data: Object.fromEntries(results),
  };

  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="arx-mga-account.json"',
      'Cache-Control': 'no-store',
    },
  });
}
