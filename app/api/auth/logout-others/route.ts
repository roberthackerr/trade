import {
  getCurrentTokenHash,
  hasSameOrigin,
  invalidateUserSessions,
  requireWalletUser,
} from '@/app/lib/wallet-auth';

/** Revoke every session except the one making this request. */
export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const currentTokenHash = await getCurrentTokenHash(request);
  await invalidateUserSessions(user.id, currentTokenHash);
  return Response.json(
    { success: true },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
