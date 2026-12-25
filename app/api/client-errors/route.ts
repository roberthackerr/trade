import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  recordAuthAttempt,
} from '@/app/lib/wallet-auth';

const MAX_BODY_BYTES = 16_000;
const RATE_LIMIT = 80;

async function cleanup() {
  try {
    await env.DB.prepare('DELETE FROM app_errors WHERE created_at < ?')
      .bind(Math.floor(Date.now() / 1000) - 14 * 24 * 3600)
      .run();
  } catch {
    // Cleanup is best-effort.
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) {
        return new Response(null, { status: 403 });
      }
    } catch {
      return new Response(null, { status: 403 });
    }
  }

  let payload: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) return new Response(null, { status: 413 });
    payload = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return new Response(null, { status: 400 });
  }

  const pick = (key: string, max: number): string | null => {
    const value = payload[key];
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : null;
  };

  const message = pick('message', 1000);
  if (!message) return new Response(null, { status: 400 });
  const source = pick('source', 60) ?? 'client';
  const stack = pick('stack', 6000);
  const digest = pick('digest', 120);
  const url = pick('url', 500);
  const componentStack = pick('componentStack', 4000);
  const userAgent = request.headers.get('user-agent')?.slice(0, 500) ?? null;

  try {
    const rateKey = await authRateLimitKey(request, 'client-error');
    const retryAfter = await authRateLimitStatus(rateKey, RATE_LIMIT);
    if (retryAfter) {
      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' },
      });
    }
    await recordAuthAttempt(rateKey);
    await env.DB.prepare(
      `INSERT INTO app_errors
        (source, message, stack, component_stack, digest, route, url, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        source,
        message,
        stack,
        componentStack,
        digest,
        null,
        url,
        userAgent,
        Math.floor(Date.now() / 1000),
      )
      .run();
    if (Math.random() < 0.02) void cleanup();
  } catch {
    // Never surface reporting failures to the browser.
  }

  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}
