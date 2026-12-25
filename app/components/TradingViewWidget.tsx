'use client';

import { useEffect, useRef, memo } from 'react';

function TradingViewWidget() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = container.current;
    if (!el) return;

    el.innerHTML = '<div class="tradingview-widget-container__widget"></div>';

    const script = document.createElement('script');
    script.src =
      'https://s3.tradingview.com/external-embedding/embed-widget-forex-cross-rates.js';
    script.type = 'text/javascript';
    script.async = true;
    script.innerHTML = JSON.stringify({
      width: '100%',
      height: '100%',
      currencies: ['EUR', 'USD', 'JPY', 'GBP', 'CHF', 'AUD', 'CAD', 'NZD', 'CNY', 'ZAR'],
      isTransparent: false,
      colorTheme: 'dark',
      locale: 'en',
      backgroundColor: '#0c0e12',
      borderColor: '#1c2028',
    });
    el.appendChild(script);

    return () => {
      el.innerHTML = '';
    };
  }, []);

  return (
    <div
      className="tradingview-widget-container h-[440px] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#0c0e12] shadow-sm"
      ref={container}
    >
      <div className="tradingview-widget-container__widget" />
    </div>
  );
}

export default memo(TradingViewWidget);
