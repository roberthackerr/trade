'use client';

import { useLanguage } from '../contexts/LanguageContext';
import {
  CORRIDORS,
  CRYPTO_ASSETS,
  MARKET_ASSETS,
  MARKET_CATEGORIES,
  type MarketCategory,
} from '../lib/fx';
import { assetCategoryKey, currencyMeta, type AnyCurrency } from '../lib/pairs';

const CATEGORY_KEYS: Record<MarketCategory, string> = {
  stocks: 'catStocks',
  futures: 'catFutures',
  commodities: 'catCommodities',
  funds: 'catFunds',
  bonds: 'catBonds',
  etfs: 'catEtfs',
};

/** Grouped <option> list for every tradable asset (fiats, cryptos, markets, MGA). */
export default function AssetSelectOptions() {
  const { t } = useLanguage();

  const renderCodes = (codes: readonly string[]) =>
    codes.map((code) => {
      const meta = currencyMeta(code as AnyCurrency);
      const category = t(assetCategoryKey(code as AnyCurrency));
      return (
        <option key={code} value={code}>
          {meta?.flag ?? ''} {code} · {category}
        </option>
      );
    });

  return (
    <>
      <optgroup label={t('catFiat')}>
        {renderCodes(CORRIDORS.map((c) => c.code))}
      </optgroup>
      <optgroup label={t('catCrypto')}>
        {renderCodes(CRYPTO_ASSETS.map((c) => c.code))}
      </optgroup>
      {MARKET_CATEGORIES.map((category) => (
        <optgroup key={category} label={t(CATEGORY_KEYS[category])}>
          {renderCodes(
            MARKET_ASSETS.filter((a) => a.category === category).map((a) => a.code),
          )}
        </optgroup>
      ))}
      <optgroup label="Ariary">
        <option value="MGA">🇲🇬 MGA · {t('catAriary')}</option>
      </optgroup>
    </>
  );
}
