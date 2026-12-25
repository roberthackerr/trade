import { env } from 'cloudflare:workers';
import { requireAdmin } from '@/app/lib/wallet-auth';
import { getWalletSettings, CRYPTO_CODES, type CryptoWalletCode } from '@/app/lib/wallet';

type AggRow = {
  currency: string;
  status: string;
  cnt: number;
  total_micro: number;
  net_micro: number | null;
};

type RecentRow = {
  id: string;
  user_id: string;
  name: string;
  email: string;
  kind: 'deposit' | 'withdrawal';
  amount_micro: number | null;
  fee_micro: number | null;
  net_micro: number | null;
  currency: string;
  network: string | null;
  network_id: string | null;
  address: string | null;
  memo: string | null;
  reference: string | null;
  status: string;
  created_at: number;
};

export async function GET(request: Request) {
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  const [depAgg, wdAgg, recent, settings] = await Promise.all([
    env.DB.prepare(
      `SELECT currency, status, COUNT(*) AS cnt, COALESCE(SUM(amount_micro), 0) AS total_micro, NULL AS net_micro
       FROM wallet_crypto_deposits GROUP BY currency, status`,
    ).all<AggRow>(),
    env.DB.prepare(
      `SELECT currency, status, COUNT(*) AS cnt, COALESCE(SUM(amount_micro), 0) AS total_micro, COALESCE(SUM(net_micro), 0) AS net_micro
       FROM wallet_crypto_withdrawals GROUP BY currency, status`,
    ).all<AggRow>(),
    env.DB.prepare(
      `SELECT r.id, r.user_id, u.name, u.email, r.kind, r.amount_micro, r.fee_micro, r.net_micro,
              r.currency, r.network, r.network_id, r.address, r.memo, r.reference, r.status, r.created_at
       FROM wallet_requests_all r JOIN wallet_users u ON u.id = r.user_id
       WHERE r.operator = 'crypto'
       ORDER BY r.created_at DESC LIMIT 100`,
    ).all<RecentRow>(),
    getWalletSettings(),
  ]);

  const assets = CRYPTO_CODES.map((code: CryptoWalletCode) => {
    const dep = (status: string) =>
      (depAgg.results ?? []).find((row) => row.currency === code && row.status === status);
    const wd = (status: string) =>
      (wdAgg.results ?? []).find((row) => row.currency === code && row.status === status);
    const depositsApprovedMicro = dep('approved')?.total_micro ?? 0;
    const withdrawalsPaidNetMicro = wd('paid')?.net_micro ?? 0;
    return {
      currency: code,
      depositsApprovedMicro,
      depositsApprovedCount: dep('approved')?.cnt ?? 0,
      depositsPendingMicro: dep('pending')?.total_micro ?? 0,
      depositsPendingCount: dep('pending')?.cnt ?? 0,
      depositsRejectedCount: dep('rejected')?.cnt ?? 0,
      withdrawalsPaidNetMicro,
      withdrawalsPaidCount: wd('paid')?.cnt ?? 0,
      withdrawalsPendingMicro: wd('pending')?.total_micro ?? 0,
      withdrawalsPendingCount: (wd('pending')?.cnt ?? 0) + (wd('approved')?.cnt ?? 0),
      withdrawalsRejectedCount: wd('rejected')?.cnt ?? 0,
      netMicro: depositsApprovedMicro - withdrawalsPaidNetMicro,
    };
  });

  return Response.json(
    { assets, recent: recent.results ?? [], cryptoDeposits: settings.cryptoDeposits },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
