export const dynamic = 'force-dynamic';

import WalletPanel from '../components/WalletPanel';

export default function WalletPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 sm:py-8">
      <WalletPanel />
    </main>
  );
}
