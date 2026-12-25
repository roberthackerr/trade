'use client';

export const dynamic = 'force-dynamic';

import ConverterCard from '../components/ConverterCard';
import WalletConvertCard from '../components/WalletConvertCard';
import StepGuide from '../components/StepGuide';
import { useLanguage } from '../contexts/LanguageContext';
import { useMarket } from '../contexts/MarketContext';

export default function ConvertPage() {
  const { t } = useLanguage();
  const { quotes, selectedCurrency, selectCurrency } = useMarket();

  return (
    <main className="mx-auto max-w-[1240px] px-4 pb-10 pt-6 sm:px-6 sm:pt-8">
      <div className="mx-auto max-w-2xl">
        <StepGuide
          step={3}
          title={t('converterTitle')}
          hint={t('converterSub')}
          nextHref="/wallet"
          nextLabel={t('navWallet')}
        />

        <div className="mt-4">
          <WalletConvertCard />
        </div>

        <div className="mt-4">
          <ConverterCard
            quotes={quotes}
            selectedCurrency={selectedCurrency}
            onSelectCurrency={selectCurrency}
          />
        </div>

        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <a href={`/chart?pair=${selectedCurrency}`} className="chip no-underline">
            {t('navChart')} {selectedCurrency} →
          </a>
          <a href="/markets" className="chip no-underline">
            {t('viewAll')}
          </a>
        </div>
      </div>
    </main>
  );
}
