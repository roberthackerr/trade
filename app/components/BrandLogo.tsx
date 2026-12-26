'use client';

/**
 * NRBTrade logo mark: a bold "N" drawn as a rising chart line inside a
 * emerald-to-sky gradient tile. Replaces the former nrbtalents/ARX branding.
 */
export default function BrandLogo({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`relative grid shrink-0 place-items-center overflow-hidden rounded-xl bg-[linear-gradient(145deg,#34d399_0%,#059669_52%,#0284c7_118%)] text-white shadow-[0_10px_26px_-12px_rgba(16,185,129,0.9)] ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-[68%] w-[68%]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M7 19V5l10 9V5" />
        <path d="M14.6 5H17v2.4" />
      </svg>
    </span>
  );
}

export function BrandWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="leading-none">
        NRB<span className="text-[color:var(--accent)]">Trade</span>
      </span>
      {!compact && (
        <span className="hidden rounded-full bg-[color:var(--accent-soft)] px-1.5 py-0.5 align-middle text-[8px] font-black uppercase tracking-[0.14em] text-[color:var(--accent)] sm:inline-block">
          Master
        </span>
      )}
    </span>
  );
}
