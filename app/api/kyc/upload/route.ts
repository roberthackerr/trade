import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  hasSameOrigin,
  recordAuthAttempt,
  requireWalletUser,
  tooManyAttempts,
} from '@/app/lib/wallet-auth';
import { cloudinaryConfig, uploadKycDocument } from '@/app/lib/cloudinary';

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SIDES = new Set(['front', 'back', 'selfie']);

function matchesSignature(bytes: Uint8Array, mime: string): boolean {
  if (mime === 'image/jpeg') {
    return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      bytes.length > 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }
  if (mime === 'image/webp') {
    return (
      bytes.length > 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  if (!cloudinaryConfig()) {
    return Response.json(
      { error: 'Le stockage des documents n’est pas configuré.' },
      { status: 503 },
    );
  }

  const rateKey = await authRateLimitKey(request, 'kyc-upload', user.id);
  const now = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 30, now);
  if (retryAfter) return tooManyAttempts(retryAfter);

  const existing = await env.DB.prepare(
    'SELECT status FROM kyc_submissions WHERE user_id = ? LIMIT 1',
  )
    .bind(user.id)
    .first<{ status: string }>();
  if (existing?.status === 'verified') {
    return Response.json({ error: 'Votre identité est déjà vérifiée.' }, { status: 409 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: 'Fichier invalide.' }, { status: 400 });
  }
  const side = typeof form.get('side') === 'string' ? String(form.get('side')) : '';
  const file = form.get('file');
  if (!SIDES.has(side)) {
    return Response.json({ error: 'Type de document invalide.' }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return Response.json({ error: 'Aucune photo reçue.' }, { status: 400 });
  }
  if (file.size === 0) {
    return Response.json({ error: 'Le fichier est vide.' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return Response.json(
      { error: 'Photo trop volumineuse (8 Mo maximum).' },
      { status: 413 },
    );
  }
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_TYPES.has(mime)) {
    return Response.json(
      { error: 'Format non accepté. Utilisez une photo JPEG, PNG ou WebP.' },
      { status: 415 },
    );
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (!matchesSignature(head, mime)) {
    return Response.json({ error: 'Le fichier n’est pas une image valide.' }, { status: 400 });
  }

  await recordAuthAttempt(rateKey, now);

  try {
    const uploaded = await uploadKycDocument(file, user.id, side as 'front' | 'back' | 'selfie');
    return Response.json(
      { side, publicId: uploaded.publicId, url: uploaded.url },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Envoi de la photo impossible.';
    return Response.json({ error: message }, { status: 502 });
  }
}
