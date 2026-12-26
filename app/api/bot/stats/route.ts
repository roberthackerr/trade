import { requireWalletUser } from '@/app/lib/wallet-auth';
import { getUserTradeStats } from '@/app/lib/trade-stats';

export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const stats = await getUserTradeStats(user.id, user.demo_mode === 1);
  return Response.json(
    { ...stats, walletCurrency: user.wallet_currency ?? 'MGA' },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
