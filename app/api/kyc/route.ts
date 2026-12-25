import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  hasSameOrigin,
  recordAuthAttempt,
  requireWalletUser,
  tooManyAttempts,
} from '@/app/lib/wallet-auth';
import { cloudinaryConfig, destroyKycDocument } from '@/app/lib/cloudinary';

interface KycRow {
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
  document_front_id: string | null;
  document_front_url: string | null;
  document_back_id: string | null;
  document_back_url: string | null;
  selfie_id: string | null;
  selfie_url: string | null;
}

type KycDocumentRef = { publicId: string; url: string };

function present(row: KycRow | null) {
  if (!row) return null;
  return {
    legalName: row.legal_name,
    birthDate: row.birth_date,
    nationality: row.nationality,
    documentType: row.document_type,
    documentLast4: row.document_last4,
    status: row.status,
    // Reviewer notes are only meaningful to the user after a rejection.
    reviewerNote: row.status === 'rejected' ? row.reviewer_note : null,
    submittedAt: row.submitted_at,
    updatedAt: row.updated_at,
    reviewedAt: row.reviewed_at,
    documents: {
      front: row.document_front_url
        ? { publicId: row.document_front_id ?? '', url: row.document_front_url }
        : null,
      back: row.document_back_url
        ? { publicId: row.document_back_id ?? '', url: row.document_back_url }
        : null,
      selfie: row.selfie_url
        ? { publicId: row.selfie_id ?? '', url: row.selfie_url }
        : null,
    },
  };
}

function parseDocumentRef(value: unknown): KycDocumentRef | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { publicId?: unknown; url?: unknown };
  if (typeof raw.publicId !== 'string' || typeof raw.url !== 'string') return null;
  const publicId = raw.publicId.trim();
  const url = raw.url.trim();
  if (!publicId || publicId.length > 300 || !url || url.length > 500) return null;
  return { publicId, url };
}

function isValidDocumentRef(
  ref: KycDocumentRef | null,
  userId: string,
): ref is KycDocumentRef {
  if (!ref) return false;
  const cfg = cloudinaryConfig();
  if (!cfg) return false;
  const prefix = `arx/kyc/${userId}/`;
  const urlPrefix = `https://res.cloudinary.com/${cfg.cloudName}/image/authenticated/`;
  return (
    ref.publicId.startsWith(prefix) &&
    !ref.publicId.includes('..') &&
    ref.url.startsWith(urlPrefix) &&
    !ref.url.includes('..')
  );
}

async function getKyc(userId: string): Promise<KycRow | null> {
  return env.DB.prepare('SELECT * FROM kyc_submissions WHERE user_id = ? LIMIT 1')
    .bind(userId)
    .first<KycRow>();
}

export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;
  const row = await getKyc(user.id);
  return Response.json({ kyc: present(row) }, { headers: { 'Cache-Control': 'no-store' } });
}

function isValidBirthDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  const now = new Date();
  let age = now.getUTCFullYear() - date.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - date.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < date.getUTCDate())) age -= 1;
  return age >= 18 && age <= 120;
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rateKey = await authRateLimitKey(request, 'kyc', user.id);
  const now = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 5, now);
  if (retryAfter) return tooManyAttempts(retryAfter);
  await recordAuthAttempt(rateKey, now);

  let body: {
    legalName?: unknown;
    birthDate?: unknown;
    nationality?: unknown;
    documentType?: unknown;
    documentNumber?: unknown;
    consent?: unknown;
    documents?: { front?: unknown; back?: unknown; selfie?: unknown };
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const legalName = typeof body.legalName === 'string' ? body.legalName.trim() : '';
  const birthDate = typeof body.birthDate === 'string' ? body.birthDate.trim() : '';
  const nationality = typeof body.nationality === 'string' ? body.nationality.trim() : '';
  const documentType = typeof body.documentType === 'string' ? body.documentType : '';
  const documentNumber =
    typeof body.documentNumber === 'string'
      ? body.documentNumber.replace(/[\s-]/g, '').toUpperCase()
      : '';

  if (legalName.length < 2 || legalName.length > 100) {
    return Response.json({ error: 'Nom légal invalide.' }, { status: 400 });
  }
  if (!isValidBirthDate(birthDate)) {
    return Response.json(
      { error: 'Date de naissance invalide (18 ans minimum).' },
      { status: 400 },
    );
  }
  if (nationality.length < 2 || nationality.length > 60) {
    return Response.json({ error: 'Nationalité invalide.' }, { status: 400 });
  }
  if (!['passport', 'national_id', 'driving_license'].includes(documentType)) {
    return Response.json({ error: 'Type de document invalide.' }, { status: 400 });
  }
  if (!/^[A-Z0-9]{5,30}$/.test(documentNumber)) {
    return Response.json({ error: 'Numéro de document invalide.' }, { status: 400 });
  }
  if (body.consent !== true) {
    return Response.json({ error: 'Confirmation requise.' }, { status: 400 });
  }

  const existing = await getKyc(user.id);
  if (existing?.status === 'verified') {
    return Response.json(
      { error: 'Votre identité est déjà vérifiée.', kyc: present(existing) },
      { status: 409 },
    );
  }

  const front = parseDocumentRef(body.documents?.front);
  const back = parseDocumentRef(body.documents?.back);
  const selfie = parseDocumentRef(body.documents?.selfie);
  if (!isValidDocumentRef(front, user.id)) {
    return Response.json(
      { error: 'Photo du recto du document manquante ou invalide.' },
      { status: 400 },
    );
  }
  if (documentType !== 'passport' && !isValidDocumentRef(back, user.id)) {
    return Response.json(
      { error: 'Photo du verso du document manquante ou invalide.' },
      { status: 400 },
    );
  }
  if (back && !isValidDocumentRef(back, user.id)) {
    return Response.json({ error: 'Photo du verso invalide.' }, { status: 400 });
  }
  if (!isValidDocumentRef(selfie, user.id)) {
    return Response.json(
      { error: 'Selfie avec le document manquant ou invalide.' },
      { status: 400 },
    );
  }

  const last4 = documentNumber.slice(-4);
  await env.DB.prepare(
    `INSERT INTO kyc_submissions
       (user_id, legal_name, birth_date, nationality, document_type, document_last4,
        status, reviewer_note, submitted_at, updated_at, reviewed_at, reviewed_by,
        document_front_id, document_front_url, document_back_id, document_back_url,
        selfie_id, selfie_url)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       legal_name = excluded.legal_name,
       birth_date = excluded.birth_date,
       nationality = excluded.nationality,
       document_type = excluded.document_type,
       document_last4 = excluded.document_last4,
       status = 'pending',
       reviewer_note = NULL,
       submitted_at = excluded.submitted_at,
       updated_at = excluded.updated_at,
       reviewed_at = NULL,
       reviewed_by = NULL,
       document_front_id = excluded.document_front_id,
       document_front_url = excluded.document_front_url,
       document_back_id = excluded.document_back_id,
       document_back_url = excluded.document_back_url,
       selfie_id = excluded.selfie_id,
       selfie_url = excluded.selfie_url`,
  )
    .bind(
      user.id,
      legalName,
      birthDate,
      nationality,
      documentType,
      last4,
      now,
      now,
      front.publicId,
      front.url,
      back?.publicId ?? null,
      back?.url ?? null,
      selfie.publicId,
      selfie.url,
    )
    .run();

  // Remove photos that are no longer referenced (replaced on resubmission).
  if (existing) {
    const kept = new Set([front.publicId, back?.publicId, selfie.publicId]);
    const stale = [
      existing.document_front_id,
      existing.document_back_id,
      existing.selfie_id,
    ].filter((id): id is string => typeof id === 'string' && id.length > 0 && !kept.has(id));
    for (const id of stale) await destroyKycDocument(id);
  }

  return Response.json(
    { kyc: present(await getKyc(user.id)) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
