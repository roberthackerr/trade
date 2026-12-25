import { getWalletUser } from '@/app/lib/wallet-auth';

export async function GET(request: Request) {
  return Response.json(
    { user: await getWalletUser(request) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
