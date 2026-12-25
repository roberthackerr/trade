'use client';

/**
 * Compact circular brand marks for the main global assets. Pure inline SVG
 * (no external images) so they render instantly and keep the same look on
 * mobile and desktop.
 */
export default function AssetLogo({
  code,
  className = 'h-6 w-6',
}: {
  code: string;
  className?: string;
}) {
  const upper = code.toUpperCase();
  const common = {
    viewBox: '0 0 40 40',
    className,
    'aria-hidden': true as const,
  };

  if (upper === 'BTC') {
    return (
      <svg {...common}>
        <circle cx="20" cy="20" r="20" fill="#f7931a" />
        <path
          d="M26.4 17.6c.4-2.5-1.5-3.8-4.1-4.7l.8-3.3-2-.5-.8 3.2c-.5-.1-1.1-.3-1.6-.4l.8-3.2-2-.5-.8 3.3-4-.9-.5 2.1s1.5.3 1.4.4c.8.2.9.7.9 1.1l-.9 3.8c-.1 0-.2 0-.3-.1l-1.3 5.1c-.1.2-.3.5-.8.4 0 0-1.4-.4-1.4-.3l-1 2.3 3.8.9-.8 3.4 2 .5.8-3.3c.5.1 1 .3 1.6.4l-.8 3.3 2 .5.8-3.4c3.4.6 6 .4 7.1-2.7.9-2.5 0-3.9-1.8-4.8 1.3-.3 2.3-1.2 2.5-3Zm-4.6 6.4c-.6 2.5-4.8 1.1-6.2.8l1.1-4.5c1.4.4 5.8 1 5.1 3.7Zm.6-6.4c-.6 2.3-4.1 1.1-5.2.8l1-4.1c1.2.3 4.8.9 4.2 3.3Z"
          fill="#fff"
        />
      </svg>
    );
  }

  if (upper === 'ETH') {
    return (
      <svg {...common}>
        <circle cx="20" cy="20" r="20" fill="#627eea" />
        <path d="M20 6l7.2 11.8L20 21.8 12.8 17.8 20 6Z" fill="#fff" fillOpacity="0.92" />
        <path d="M20 6l7.2 11.8L20 21.8V6Z" fill="#cbd5f5" fillOpacity="0.75" />
        <path d="M20 24l7.2-4.3L20 34l-7.2-14.3L20 24Z" fill="#fff" fillOpacity="0.88" />
        <path d="M20 24l7.2-4.3L20 34V24Z" fill="#cbd5f5" fillOpacity="0.7" />
      </svg>
    );
  }

  if (upper === 'SOL') {
    return (
      <svg {...common}>
        <defs>
          <linearGradient id="sol-grad" x1="4" y1="36" x2="36" y2="4" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#9945ff" />
            <stop offset="1" stopColor="#14f195" />
          </linearGradient>
        </defs>
        <circle cx="20" cy="20" r="20" fill="#10131c" />
        <path d="M12 13.5h14.5l2.3-2.6H14.3L12 13.5Z" fill="url(#sol-grad)" />
        <path d="M12 21.6h14.5l2.3 2.6H14.3L12 21.6Z" fill="url(#sol-grad)" />
        <path d="M26.5 26.5H12l-2.3 2.6h14.5l2.3-2.6Z" fill="url(#sol-grad)" />
        <path d="M13.5 26.5H28l-2.3 2.6H11.2l2.3-2.6Z" fill="url(#sol-grad)" opacity="0" />
        <path d="M12 16.8h14.5l2.3-2.6H14.3L12 16.8Z" fill="url(#sol-grad)" opacity="0" />
        <path d="M13.8 16.5h12.4l2-2.3H15.8l-2 2.3Zm0 10.2h12.4l-2-2.3H15.8l-2 2.3Z" fill="url(#sol-grad)" />
        <path d="M12 24.4h14.5l-2.4 2.7H9.6l2.4-2.7Z" fill="url(#sol-grad)" opacity="0.85" />
      </svg>
    );
  }

  if (upper === 'USD' || upper === 'USDT' || upper === 'USDC') {
    return (
      <svg {...common}>
        <circle cx="20" cy="20" r="20" fill="#16a34a" />
        <circle cx="20" cy="20" r="15" fill="none" stroke="#fff" strokeOpacity="0.28" strokeWidth="1.5" />
        <text
          x="20"
          y="26.5"
          textAnchor="middle"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize="19"
          fontWeight="900"
          fill="#fff"
        >
          $
        </text>
      </svg>
    );
  }

  if (upper === 'EUR') {
    return (
      <svg {...common}>
        <circle cx="20" cy="20" r="20" fill="#2563eb" />
        <text
          x="20"
          y="26.5"
          textAnchor="middle"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize="19"
          fontWeight="900"
          fill="#fff"
        >
          €
        </text>
      </svg>
    );
  }

  if (upper === 'GBP') {
    return (
      <svg {...common}>
        <circle cx="20" cy="20" r="20" fill="#4f46e5" />
        <text
          x="20"
          y="26.5"
          textAnchor="middle"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
          fontSize="19"
          fontWeight="900"
          fill="#fff"
        >
          £
        </text>
      </svg>
    );
  }

  if (upper === 'XAU' || upper === 'GOLD') {
    return (
      <svg {...common}>
        <circle cx="20" cy="20" r="20" fill="#d97706" />
        <text
          x="20"
          y="24.5"
          textAnchor="middle"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
          fontSize="13"
          fontWeight="900"
          fill="#fff"
        >
          Au
        </text>
      </svg>
    );
  }

  // Generic currency/asset badge (flags/initials).
  const label = upper.slice(0, 3);
  return (
    <svg {...common}>
      <circle cx="20" cy="20" r="20" fill="#334155" />
      <text
        x="20"
        y="24.5"
        textAnchor="middle"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        fontSize={label.length >= 3 ? 10 : 12}
        fontWeight="800"
        fill="#fff"
      >
        {label}
      </text>
    </svg>
  );
}
