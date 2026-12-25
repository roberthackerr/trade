import { env } from 'cloudflare:workers';
import { requireAdmin } from '@/app/lib/wallet-auth';

const SIDES = ['front', 'back', 'selfie'] as const;
type Side = (typeof SIDES)[number];

const COLUMN: Record<Side, string> = {
  front: 'document_front_url',
  back: 'document_back_url',
  selfie: 'selfie_url',
};

/**
 * Admin-only proxy: streams a KYC document photo from Cloudinary.
 * The signed Cloudinary URL never leaves the server and the browser only
 * receives the image bytes after the admin session has been verified.
 */
export async function GET(request: Request) {
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  const url = new URL(request.url);
  const userId = url.searchParams.get('userId') ?? '';
  const side = url.searchParams.get('side') ?? '';
  if (!userId || userId.length > 100 || !SIDES.includes(side as Side)) {
    return Response.json({ error: 'Demande invalide.' }, { status: 400 });
  }

  const row = await env.DB.prepare(
    `SELECT ${COLUMN[side as Side]} AS photo_url FROM kyc_submissions WHERE user_id = ? LIMIT 1`,
  )
    .bind(userId)
    .first<{ photo_url: string | null }>();
  if (!row?.photo_url) {
    return Response.json({ error: 'Document introuvable.' }, { status: 404 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(row.photo_url, { signal: AbortSignal.timeout(15_000) });
  } catch {
    return Response.json({ error: 'Document temporairement indisponible.' }, { status: 502 });
  }
  const type = upstream.headers.get('content-type') ?? '';
  if (!upstream.ok || !type.startsWith('image/')) {
    return Response.json({ error: 'Document introuvable.' }, { status: 404 });
  }
  const body = await upstream.arrayBuffer();
  return new Response(body, {
    headers: {
      'Content-Type': type,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
    },
  });
}
