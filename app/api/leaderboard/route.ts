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
 * Public ranking based strictly on bot-attributed realized P&L (real wallet,
 * closed Spot and Margin positions). Manual trades are excluded, mirroring /bot.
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
       WHERE source = 'bot'
       ORDER BY user_id ASC, created_at ASC, rowid ASC`,
    ).all<SpotTradeRow & { user_id: string }>(),
    env.DB.prepare(
      `SELECT user_id, id, base_currency, quote_currency, side, amount_micro,
              notional_micro, margin_micro, entry_total_mga, status,
              close_rate_micro
       FROM wallet_leverage_positions
       WHERE source = 'bot' AND demo = 0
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
      const stats = computeUserTradeStats(spots, leverage, false);
      if (stats.tradesCount <= 0) return null;
      return {
        userId: user.id,
        displayName: user.username ? `@${user.username}` : user.name,
        username: user.username ?? null,
        avatarUrl: avatarUrlFor(user.id, user.avatar_updated_at),
        realizedPnlMga: Math.round(stats.realizedPnlMga),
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
      updatedAt: Math.floor(Date.now() / 1000),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
