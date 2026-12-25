import { clearUserSession, hasSameOrigin } from '@/app/lib/wallet-auth';

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const response = Response.json({ success: true });
  response.headers.append('Set-Cookie', await clearUserSession(request));
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
