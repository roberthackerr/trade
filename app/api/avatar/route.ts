// eslint-disable-next-line import/no-unresolved -- provided by the Cloudflare Workers runtime
import { env } from 'cloudflare:workers';

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  return null;
}

/** Public avatar image endpoint. URLs include a version so updates bust caches. */
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get('id')?.trim() ?? '';
  if (!id || id.length > 64) {
    return Response.json({ error: 'Avatar introuvable.' }, { status: 404 });
  }
  const row = await env.DB.prepare(
    'SELECT mime, bytes, updated_at FROM user_avatars WHERE user_id = ? LIMIT 1',
  )
    .bind(id)
    .first<{ mime: string; bytes: unknown; updated_at: number }>();
  const bytes = row ? toBytes(row.bytes) : null;
  if (!row || !bytes || bytes.byteLength === 0) {
    return Response.json({ error: 'Avatar introuvable.' }, { status: 404 });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': row.mime,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
