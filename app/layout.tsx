import type { Metadata, Viewport } from 'next';
import { LanguageProvider } from './contexts/LanguageContext';
import { MarketProvider } from './contexts/MarketContext';
import { NotificationProvider } from './contexts/NotificationContext';
import { BotProvider } from './contexts/BotContext';
import { ThemeProvider } from './contexts/ThemeContext';
import AppShell from './components/AppShell';
import ErrorReporter from './components/ErrorReporter';
import './globals.css';

export const metadata: Metadata = {
  title: 'NRBTrade Master — Marchés, graphique & portefeuille',
  description:
    'NRBTrade Master : cours en direct, graphique temps réel, levier intégré, dépôts Mobile Money et crypto, retraits rapides — dans votre devise.',
};

export const viewport: Viewport = {
  themeColor: '#070b11',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="fr" className="dark">
      <body className="min-h-screen bg-[color:var(--bg-canvas)] text-[color:var(--text-primary)] selection:bg-[color:var(--accent-soft)]">
        <ErrorReporter />
        <ThemeProvider>
          <LanguageProvider>
            <NotificationProvider>
              <MarketProvider>
                <BotProvider>
                  <AppShell>{children}</AppShell>
                </BotProvider>
              </MarketProvider>
            </NotificationProvider>
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
