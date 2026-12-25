import { env } from 'cloudflare:workers';

/**
 * Minimal Cloudinary REST client for Cloudflare Workers.
 * Uses the signed-upload API (SHA-1) and authenticated assets so KYC
 * documents are never publicly reachable without a signed URL.
 */

function readEnv(name: string): string {
  const value = (env as unknown as Record<string, unknown>)[name];
  return typeof value === 'string' ? value.trim() : '';
}

export function cloudinaryConfig(): {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
} | null {
  const cloudName = readEnv('CLOUDINARY_CLOUD_NAME');
  const apiKey = readEnv('CLOUDINARY_API_KEY');
  const apiSecret = readEnv('CLOUDINARY_API_SECRET');
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

async function sha1Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function signParams(params: Record<string, string>, apiSecret: string): Promise<string> {
  const payload = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return sha1Hex(payload + apiSecret);
}

export interface CloudinaryUploadResult {
  publicId: string;
  url: string;
  width: number;
  height: number;
  bytes: number;
  format: string;
}

/**
 * Upload an identity-document photo to Cloudinary as an *authenticated* asset
 * under `arx/kyc/<userId>`. The returned secure_url carries Cloudinary's
 * path signature and is only used server-side by the admin proxy.
 */
export async function uploadKycDocument(
  file: File,
  userId: string,
  side: 'front' | 'back' | 'selfie',
): Promise<CloudinaryUploadResult> {
  const cfg = cloudinaryConfig();
  if (!cfg) throw new Error('Stockage des documents non configuré.');

  const timestamp = Math.floor(Date.now() / 1000);
  const nonce = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const params: Record<string, string> = {
    folder: `arx/kyc/${userId}`,
    public_id: `${side}_${timestamp}_${nonce}`,
    timestamp: String(timestamp),
    type: 'authenticated',
  };
  const signature = await signParams(params, cfg.apiSecret);

  const form = new FormData();
  form.append('file', file, file.name || `${side}.jpg`);
  form.append('api_key', cfg.apiKey);
  for (const [key, value] of Object.entries(params)) form.append(key, value);
  form.append('signature', signature);

  let res: Response;
  try {
    res = await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new Error('Envoi de la photo impossible. Vérifiez votre connexion puis réessayez.');
  }
  const data = (await res.json().catch(() => null)) as {
    public_id?: string;
    secure_url?: string;
    width?: number;
    height?: number;
    bytes?: number;
    format?: string;
    error?: { message?: string };
  } | null;
  if (!res.ok || !data?.public_id || !data.secure_url) {
    console.error('[cloudinary] upload failed', res.status, data?.error?.message ?? '');
    throw new Error('Le service de stockage a refusé la photo. Réessayez.');
  }
  return {
    publicId: data.public_id,
    url: data.secure_url,
    width: data.width ?? 0,
    height: data.height ?? 0,
    bytes: data.bytes ?? 0,
    format: data.format ?? '',
  };
}

/** Best-effort delete of an authenticated KYC asset (e.g. replaced on resubmit). */
export async function destroyKycDocument(publicId: string): Promise<void> {
  const cfg = cloudinaryConfig();
  if (!cfg || !publicId) return;
  try {
    const timestamp = Math.floor(Date.now() / 1000);
    const params: Record<string, string> = {
      public_id: publicId,
      timestamp: String(timestamp),
      type: 'authenticated',
    };
    const signature = await signParams(params, cfg.apiSecret);
    await fetch(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/destroy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...params, api_key: cfg.apiKey, signature }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // Cleanup is best-effort; the document is no longer referenced.
  }
}
