'use client';

import { useEffect } from 'react';
import { reportClientError } from './lib/report-error-client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportClientError({
      source: 'global-error-boundary',
      message: error?.message || 'Global render error',
      stack: error?.stack,
      digest: error?.digest,
      url: typeof window !== 'undefined' ? window.location.href : null,
    });
  }, [error]);

  return (
    <html lang="fr">
      <head>
        <title>NRBTrade Master — Erreur</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
      </head>
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#070b11',
          color: '#eaf0f7',
          fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
        }}
      >
        <main
          style={{
            width: '100%',
            maxWidth: 420,
            margin: '0 16px',
            padding: '28px 22px',
            borderRadius: 20,
            textAlign: 'center',
            border: '1px solid rgba(148,163,184,0.22)',
            background: '#0c131c',
          }}
        >
          <div
            style={{
              width: 44,
              height: 44,
              margin: '0 auto',
              borderRadius: 14,
              display: 'grid',
              placeItems: 'center',
              background: 'rgba(52,211,153,0.12)',
              border: '1px solid rgba(52,211,153,0.3)',
              color: '#34d399',
              fontWeight: 900,
            }}
          >
            N
          </div>
          <h1 style={{ margin: '16px 0 6px', fontSize: 20, fontWeight: 800 }}>
            Impossible de charger cette page
          </h1>
          <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: '#9dabbb' }}>
            Un incident temporaire est survenu. Votre session et vos actifs sont intacts — rechargez la page pour continuer.
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 20 }}>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                height: 40,
                padding: '0 18px',
                borderRadius: 12,
                border: 'none',
                background: '#10b981',
                color: '#04130d',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Réessayer
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                height: 40,
                padding: '0 18px',
                borderRadius: 12,
                border: '1px solid rgba(148,163,184,0.3)',
                background: 'transparent',
                color: '#eaf0f7',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Recharger
            </button>
          </div>
          {error?.digest ? (
            <p style={{ margin: '18px 0 0', fontSize: 11, color: '#6c7c8f', fontFamily: 'monospace' }}>
              Réf. {error.digest}
            </p>
          ) : null}
        </main>
      </body>
    </html>
  );
}
