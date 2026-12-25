import AdminWalletPanel from '../components/AdminWalletPanel';

export default function AdminPage() {
  return (
    <main className="min-h-screen px-4 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto max-w-6xl">
        <a href="/" className="auth-back">
          <svg viewBox="0 0 24 24" className="mr-1.5 h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M19 12H5M11 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Retour au marché
        </a>
        <div className="mb-6 mt-5">
          <p className="kicker">NRBTrade Master</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[color:var(--text-primary)]">
            Administration du portefeuille
          </h1>
        </div>
        <AdminWalletPanel />
      </div>
    </main>
  );
}
