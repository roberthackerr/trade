import {
  getCurrentTokenHash,
  getPasswordRecord,
  hasSameOrigin,
  invalidateUserSessions,
  requireWalletUser,
  setUserPassword,
  verifyPassword,
} from '@/app/lib/wallet-auth';

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  let body: { currentPassword?: unknown; newPassword?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (newPassword.length < 10 || newPassword.length > 200) {
    return Response.json(
      { error: 'Le nouveau mot de passe doit contenir au moins 10 caractères.' },
      { status: 400 },
    );
  }

  const record = await getPasswordRecord(user.id);
  if (!record) {
    return Response.json({ error: 'Compte introuvable.' }, { status: 404 });
  }
  const valid = await verifyPassword(
    currentPassword,
    record.password_salt,
    record.password_hash,
    record.password_iterations,
  );
  if (!valid) {
    return Response.json({ error: 'Mot de passe actuel incorrect.' }, { status: 401 });
  }

  await setUserPassword(user.id, newPassword);
  // Keep the current session, revoke every other device/session.
  await invalidateUserSessions(user.id, await getCurrentTokenHash(request));
  return Response.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
}
