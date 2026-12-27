// eslint-disable-next-line import/no-unresolved -- provided by the Cloudflare Workers runtime
import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  hasSameOrigin,
  recordAuthAttempt,
  requireWalletUser,
  tooManyAttempts,
} from '@/app/lib/wallet-auth';
import {
  AVATAR_MAX_BYTES,
  AVATAR_MIME_TYPES,
  avatarUrlFor,
  matchesAvatarSignature,
} from '@/app/lib/profile-shared';

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rateKey = await authRateLimitKey(request, 'avatar-upload', user.id);
  const now = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 20, now);
  if (retryAfter) return tooManyAttempts(retryAfter);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: 'Fichier invalide.' }, { status: 400 });
  }
  const file = form.get('file');
  if (!(file instanceof File)) {
    return Response.json({ error: 'Aucune image reçue.' }, { status: 400 });
  }
  if (file.size === 0) {
    return Response.json({ error: 'Le fichier est vide.' }, { status: 400 });
  }
  if (file.size > AVATAR_MAX_BYTES) {
    return Response.json(
      { error: 'Image trop volumineuse (300 Ko maximum).' },
      { status: 413 },
    );
  }
  const mime = (file.type || '').toLowerCase();
  if (!(AVATAR_MIME_TYPES as readonly string[]).includes(mime)) {
    return Response.json(
      { error: 'Format non accepté. Utilisez une image JPEG, PNG ou WebP.' },
      { status: 415 },
    );
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (!matchesAvatarSignature(bytes.slice(0, 16), mime)) {
    return Response.json({ error: 'Le fichier n’est pas une image valide.' }, { status: 400 });
  }

  await recordAuthAttempt(rateKey, now);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO user_avatars (user_id, mime, bytes, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         mime = excluded.mime,
         bytes = excluded.bytes,
         updated_at = excluded.updated_at`,
    ).bind(user.id, mime, bytes, now),
    env.DB.prepare('UPDATE wallet_users SET avatar_updated_at = ? WHERE id = ?').bind(now, user.id),
  ]);

  return Response.json(
    { avatarUrl: avatarUrlFor(user.id, now), avatarUpdatedAt: now },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function DELETE(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  await env.DB.batch([
    env.DB.prepare('DELETE FROM user_avatars WHERE user_id = ?').bind(user.id),
    env.DB.prepare('UPDATE wallet_users SET avatar_updated_at = NULL WHERE id = ?').bind(user.id),
  ]);

  return Response.json(
    { avatarUrl: null, avatarUpdatedAt: null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
