// eslint-disable-next-line import/no-unresolved -- provided by the Cloudflare Workers runtime
import { env } from 'cloudflare:workers';
import { getWalletUser } from '@/app/lib/wallet-auth';
import { avatarUrlFor } from '@/app/lib/profile-shared';
import {
  computeUserTradeStats,
  type LeverageRow,
  type SpotTradeRow,
} from '@/app/lib/trade-stats';

type LeaderboardUserRow = {
  id: string;
  name: string;
  username: string | null;
  avatar_updated_at: number | null;
};

type LeaderboardEntry = {
  rank: number;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  realizedPnlMga: number;
  tradesCount: number;
  spotTradesCount: number;
  leverageTradesCount: number;
  openPositions: number;
  isMe: boolean;
};

function groupByUser<T extends { user_id: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.user_id);
    if (list) list.push(row);
    else map.set(row.user_id, [row]);
  }
  return map;
}

/**
 * Public ranking of positive realized P&L across all closed real-wallet
 * Spot and Margin trades (bot and manual). Loss-making and flat traders are
 * intentionally left out so every displayed amount is a positive gain.
 */
export async function GET(request: Request) {
  const [usersRes, spotRes, leverageRes, viewer] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, username, avatar_updated_at
       FROM wallet_users
       ORDER BY created_at ASC
       LIMIT 5000`,
    ).all<LeaderboardUserRow>(),
    env.DB.prepare(
      `SELECT user_id, id, currency, side, amount_micro, quote_amount_micro,
              total_mga, base_currency, quote_currency, is_internal
       FROM wallet_trades
       ORDER BY user_id ASC, created_at ASC, rowid ASC`,
    ).all<SpotTradeRow & { user_id: string }>(),
    env.DB.prepare(
      `SELECT user_id, id, base_currency, quote_currency, side, amount_micro,
              notional_micro, margin_micro, entry_total_mga, status,
              close_rate_micro
       FROM wallet_leverage_positions
       WHERE demo = 0
       ORDER BY user_id ASC, opened_at ASC, rowid ASC`,
    ).all<LeverageRow & { user_id: string }>(),
    getWalletUser(request),
  ]);

  const spotsByUser = groupByUser(spotRes.results ?? []);
  const leverageByUser = groupByUser(leverageRes.results ?? []);

  const ranked = (usersRes.results ?? [])
    .map((user) => {
      const spots = spotsByUser.get(user.id) ?? [];
      const leverage = leverageByUser.get(user.id) ?? [];
      if (spots.length === 0 && leverage.length === 0) return null;
      const stats = computeUserTradeStats(spots, leverage, false, false);
      const realizedPnlMga = Math.round(stats.realizedPnlMga);
      if (stats.tradesCount <= 0 || realizedPnlMga <= 0) return null;
      return {
        userId: user.id,
        displayName: user.username ? `@${user.username}` : user.name,
        username: user.username ?? null,
        avatarUrl: avatarUrlFor(user.id, user.avatar_updated_at),
        realizedPnlMga,
        tradesCount: stats.tradesCount,
        spotTradesCount: stats.spotTradesCount,
        leverageTradesCount: stats.leverageTradesCount,
        openPositions: stats.openPositions,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort(
      (a, b) =>
        b.realizedPnlMga - a.realizedPnlMga ||
        b.tradesCount - a.tradesCount ||
        a.displayName.localeCompare(b.displayName),
    )
    .map((entry, index) => ({ ...entry, rank: index + 1 }));

  const rawLimit = Number(new URL(request.url).searchParams.get('limit'));
  const limit = Number.isSafeInteger(rawLimit) && rawLimit > 0 ? Math.min(50, rawLimit) : 20;

  const rankedSummary = {
    traders: ranked.length,
    totalTrades: ranked.reduce((sum, entry) => sum + entry.tradesCount, 0),
    totalPnlMga: Math.round(ranked.reduce((sum, entry) => sum + entry.realizedPnlMga, 0)),
    profitableTraders: ranked.length,
    openPositions: ranked.reduce((sum, entry) => sum + entry.openPositions, 0),
    topGainMga: ranked[0]?.realizedPnlMga ?? 0,
  };

  const present = (entry: (typeof ranked)[number], isMe: boolean): LeaderboardEntry => ({
    rank: entry.rank,
    displayName: entry.displayName,
    username: entry.username,
    avatarUrl: entry.avatarUrl,
    realizedPnlMga: entry.realizedPnlMga,
    tradesCount: entry.tradesCount,
    spotTradesCount: entry.spotTradesCount,
    leverageTradesCount: entry.leverageTradesCount,
    openPositions: entry.openPositions,
    isMe,
  });

  const entries = ranked
    .slice(0, limit)
    .map((entry) => present(entry, viewer?.id === entry.userId));
  const mine = viewer
    ? ranked.find((entry) => entry.userId === viewer.id) ?? null
    : null;

  return Response.json(
    {
      entries,
      me: mine ? present(mine, true) : null,
      total: ranked.length,
      limit,
      summary: rankedSummary,
      updatedAt: Math.floor(Date.now() / 1000),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
