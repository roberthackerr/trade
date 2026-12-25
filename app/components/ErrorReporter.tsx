'use client';

import { useEffect } from 'react';
import { reportClientError } from '../lib/report-error-client';

const recent = new Map<string, number>();
let reported = 0;

function shouldReport(key: string): boolean {
  const now = Date.now();
  if (reported >= 25) return false;
  const last = recent.get(key);
  if (last && now - last < 10_000) return false;
  recent.set(key, now);
  if (recent.size > 100) {
    for (const [k, t] of recent) {
      if (now - t > 60_000) recent.delete(k);
    }
  }
  reported += 1;
  return true;
}

export default function ErrorReporter() {
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      const message = event.message || (event.error instanceof Error ? event.error.message : 'Script error');
      const key = `error:${message}`;
      if (!shouldReport(key)) return;
      reportClientError({
        source: 'window-error',
        message,
        stack: event.error instanceof Error ? event.error.stack : null,
        url: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : window.location.href,
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const message =
        reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'Unhandled rejection';
      const key = `rejection:${message}`;
      if (!shouldReport(key)) return;
      reportClientError({
        source: 'unhandledrejection',
        message,
        stack: reason instanceof Error ? reason.stack : null,
      });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  return null;
}
