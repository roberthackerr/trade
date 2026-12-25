import { env } from 'cloudflare:workers';
import { requireAdmin } from '@/app/lib/wallet-auth';
import { getWalletSettings } from '@/app/lib/wallet';

type AdminRequestRow = {
  id: string;
  user_id: string;
  name: string;
  email: string;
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
  reviewed_by: string | null;
};

export async function GET(request: Request) {
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  const [requests, settings] = await Promise.all([
    env.DB.prepare(
      `SELECT r.id, r.user_id, u.name, u.email, r.kind, r.amount, r.amount_micro,
              r.fee_micro, r.net_micro, r.currency, r.fee, r.net_amount,
              r.operator, r.reference, r.phone, r.account_name, r.address, r.network, r.network_id, r.memo,
              r.status, r.rejection_reason, r.created_at, r.reviewed_at, r.reviewed_by
       FROM wallet_requests_all r JOIN wallet_users u ON u.id = r.user_id
       ORDER BY CASE r.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
                r.created_at DESC LIMIT 200`,
    ).all<AdminRequestRow>(),
    getWalletSettings(),
  ]);
  return Response.json({ requests: requests.results ?? [], settings }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
