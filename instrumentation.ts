import { env } from 'cloudflare:workers';

/**
 * Server-side error capture: Vinext/Next call `onRequestError` for RSC, SSR
 * and route handler failures (the same errors that can produce the global
 * "This page couldn't load" shell). Store a compact row in D1 for diagnosis.
 */
export function register() {
  // No-op: hooks are registered from the exported functions below.
}

type RequestLike = {
  path?: string;
  method?: string;
  headers?: Record<string, string | undefined> | Headers;
  url?: string;
};

export async function onRequestError(
  error: unknown,
  request: RequestLike,
  context?: {
    routerKind?: string;
    routePath?: string;
    routeType?: string;
    renderSource?: string;
  },
) {
  try {
    const err = error instanceof Error ? error : new Error(String(error));
    let headers: Record<string, string | undefined> = {};
    if (request?.headers instanceof Headers) {
      headers = Object.fromEntries(request.headers.entries());
    } else if (request?.headers && typeof request.headers === 'object') {
      headers = request.headers;
    }
    const userAgent = headers['user-agent'] ?? headers['User-Agent'] ?? null;
    const route =
      context?.routePath ??
      (typeof request?.path === 'string' ? request.path : null) ??
      (typeof request?.url === 'string' ? request.url : null);
    const digest =
      typeof (err as { digest?: unknown }).digest === 'string'
        ? ((err as { digest?: string }).digest ?? null)
        : null;
    const source = [
      'server',
      context?.routerKind,
      context?.routeType,
      context?.renderSource,
    ]
      .filter(Boolean)
      .join(':')
      .slice(0, 60);
    const message = (err.message || 'Unknown server error').slice(0, 1000);
    const stack = err.stack ? err.stack.slice(0, 6000) : null;
    await env.DB.prepare(
      `INSERT INTO app_errors
        (source, message, stack, component_stack, digest, route, url, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        source,
        message,
        stack,
        null,
        digest,
        route,
        route,
        userAgent,
        Math.floor(Date.now() / 1000),
      )
      .run();
  } catch {
    // Instrumentation must never break request handling.
  }
}
