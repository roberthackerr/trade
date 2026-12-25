import { API_BASE_PATH } from './fx';

export type ClientErrorReport = {
  source: string;
  message: string;
  stack?: string | null;
  digest?: string | null;
  url?: string | null;
  componentStack?: string | null;
};

/** Best-effort, non-blocking error report to our own Worker. */
export function reportClientError(input: ClientErrorReport): void {
  if (typeof window === 'undefined') return;
  try {
    const body = JSON.stringify({
      source: String(input.source || 'client').slice(0, 60),
      message: String(input.message || 'Unknown error').slice(0, 1000),
      stack: input.stack ? String(input.stack).slice(0, 6000) : null,
      digest: input.digest ? String(input.digest).slice(0, 120) : null,
      url: String(input.url || window.location.href).slice(0, 500),
      componentStack: input.componentStack ? String(input.componentStack).slice(0, 4000) : null,
    });
    const endpoint = `${API_BASE_PATH}/api/client-errors`;
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon(endpoint, blob)) return;
    }
    void fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      cache: 'no-store',
    }).catch(() => {
      // Reporting must never break the page.
    });
  } catch {
    // Ignore reporting failures.
  }
}
