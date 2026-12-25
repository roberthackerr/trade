import { env } from 'cloudflare:workers';
import { requireWalletUser } from '@/app/lib/wallet-auth';
import { getWalletSettings } from '@/app/lib/wallet';
import { getSiteSettings } from '@/app/lib/site-settings';
import { getDemoState } from '@/app/lib/demo-trading';
import { getBalances, getHoldings, getRecentTrades } from '@/app/lib/trading';
import { getLeveragePositions, processDueLeveragePositions } from '@/app/lib/leverage';
import { expireDuePositions } from '@/app/lib/trade-exec';
import { isWalletCurrency } from '@/app/lib/pairs';

type WalletRequestRow = {
  id: string;
  kind: 'deposit' | 'withdrawal';
  amount: number;
  amount_micro: number | null;
  fee_micro: number | null;
  net_micro: number | null;
  currency: string;
  fee: number;
  net_amount: number;
  operator: string;
  reference: string | null;
  phone: string | null;
  account_name: string | null;
  address: string | null;
  network: string | null;
  network_id: string | null;
  memo: string | null;
  status: string;
  rejection_reason: string | null;
  created_at: number;
  reviewed_at: number | null;
};

export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const demoMode = user.demo_mode === 1;
  const settleCurrency = isWalletCurrency(user.wallet_currency) ? user.wallet_currency : 'MGA';
  // Close due timed positions and liquidated/expired leverage positions before
  // reading the portfolio (no-op when none).
  await expireDuePositions({
    userId: user.id,
    demoMode,
    settleCurrency,
  });
  await processDueLeveragePositions({
    userId: user.id,
    demo: demoMode,
    settleCurrency,
  });
  const [account, requests, cryptoAddresses, settings, holdings, trades, balances, demo, site, leveragePositions] = await Promise.all([
    env.DB.prepare('SELECT balance FROM wallet_accounts WHERE user_id = ?')
      .bind(user.id).first<{ balance: number }>(),
    env.DB.prepare(
      `SELECT id, kind, amount, amount_micro, fee_micro, net_micro, currency, fee, net_amount,
              operator, reference, phone, account_name, address, network, network_id, memo,
              status, rejection_reason, created_at, reviewed_at
       FROM wallet_requests_all WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
    ).bind(user.id).all<WalletRequestRow>(),
    env.DB.prepare(
      `SELECT id, label, currency, network, network_id, address, memo, created_at
       FROM wallet_crypto_addresses WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
    ).bind(user.id).all<{
      id: string;
      label: string;
      currency: string;
      network: string;
      network_id: string;
      address: string;
      memo: string | null;
      created_at: number;
    }>(),
    getWalletSettings(),
    getHoldings(user.id),
    getRecentTrades(user.id, 50),
    getBalances(user.id),
    demoMode ? getDemoState(user.id) : Promise.resolve(null),
    getSiteSettings(),
    getLeveragePositions(user.id, demoMode, 50),
  ]);
  if (!account) {
    throw new Error(`Wallet account missing for user ${user.id}`);
  }

  return Response.json({
    user,
    balance: account.balance,
    balances,
    holdings,
    trades,
    leveragePositions,
    requests: requests.results ?? [],
    cryptoAddresses: cryptoAddresses.results ?? [],
    settings,
    demoMode,
    demo,
    site,
  }, { headers: { 'Cache-Control': 'no-store' } });
}
