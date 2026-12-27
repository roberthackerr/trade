import type { Metadata } from 'next';
import ArenaPage from '../components/ArenaPage';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'ARX Arena — Classement public & compétition en temps réel',
  description:
    'Classement public des traders ARX et compétition en direct : gain réalisé sur les trades Spot et Margin clôturés, bot et manuels.',
};

export default function LeaderboardPage() {
  return <ArenaPage />;
}
