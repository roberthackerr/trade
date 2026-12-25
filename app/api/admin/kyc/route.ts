import { env } from 'cloudflare:workers';
import { hasSameOrigin, requireAdmin } from '@/app/lib/wallet-auth';

interface KycAdminRow {
  user_id: string;
  name: string;
  email: string;
  legal_name: string;
  birth_date: string;
  nationality: string;
  document_type: string;
  document_last4: string;
  status: string;
  reviewer_note: string | null;
  submitted_at: number;
  updated_at: number;
  reviewed_at: number | null;
  reviewed_by: string | null;
  has_front: number;
  has_back: number;
  has_selfie: number;
}

export async function GET(request: Request) {
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;
  const res = await env.DB.prepare(
    `SELECT k.user_id, u.name, u.email, k.legal_name, k.birth_date, k.nationality,
            k.document_type, k.document_last4, k.status, k.reviewer_note,
            k.submitted_at, k.updated_at, k.reviewed_at, k.reviewed_by,
            CASE WHEN k.document_front_url IS NOT NULL THEN 1 ELSE 0 END AS has_front,
            CASE WHEN k.document_back_url IS NOT NULL THEN 1 ELSE 0 END AS has_back,
            CASE WHEN k.selfie_url IS NOT NULL THEN 1 ELSE 0 END AS has_selfie
     FROM kyc_submissions k JOIN wallet_users u ON u.id = k.user_id
     ORDER BY CASE k.status WHEN 'pending' THEN 0 WHEN 'verified' THEN 1 ELSE 2 END,
              k.updated_at DESC LIMIT 200`,
  ).all<KycAdminRow>();
  return Response.json(
    { submissions: res.results ?? [] },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  let body: { userId?: unknown; action?: unknown; note?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }
  const userId = typeof body.userId === 'string' ? body.userId : '';
  const action = body.action === 'verify' || body.action === 'reject' ? body.action : null;
  const note =
    typeof body.note === 'string' && body.note.trim().length > 0
      ? body.note.trim().slice(0, 500)
      : null;
  if (!userId || !action) {
    return Response.json({ error: 'Action invalide.' }, { status: 400 });
  }
  if (action === 'reject' && !note) {
    return Response.json({ error: 'Motif requis pour un refus.' }, { status: 400 });
  }

  const now = Math.floor(Date.now() / 1000);
  const result = await env.DB.prepare(
    `UPDATE kyc_submissions
     SET status = ?, reviewer_note = ?, reviewed_at = ?, reviewed_by = ?, updated_at = ?
     WHERE user_id = ?`,
  )
    .bind(action === 'verify' ? 'verified' : 'rejected', note, now, 'admin', now, userId)
    .run();
  if (!result.meta?.changes) {
    return Response.json({ error: 'Soumission introuvable.' }, { status: 404 });
  }
  return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
