import { requireAdmin } from '@/app/lib/wallet-auth';

export async function GET(request: Request) {
  const result = await requireAdmin(request);
  return result instanceof Response
    ? result
    : Response.json({ authenticated: true }, { headers: { 'Cache-Control': 'no-store' } });
}
