export const dynamic = 'force-dynamic';

import WalletHistoryPanel from '../../components/WalletHistoryPanel';

export default function WalletHistoryPage() {
  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 sm:py-8">
      <WalletHistoryPanel />
    </main>
  );
}
