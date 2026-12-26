import { requireWalletUser } from '@/app/lib/wallet-auth';
import { getSiteSettings } from '@/app/lib/site-settings';
import { getFxSnapshot } from '@/app/lib/fx-server';
import { ensureDemoAccount } from '@/app/lib/demo-trading';
import { expireDuePositions } from '@/app/lib/trade-exec';
import { processDueLeveragePositions } from '@/app/lib/leverage';
import { getSpendableQuoteMicro } from '@/app/lib/wallet-auto-convert';
import { planBotStakeWithBalance } from '@/app/lib/bot-math';
import {
  isAnyCurrency,
  isWalletCurrency,
  type AnyCurrency,
} from '@/app/lib/pairs';

/**
 * Live balance-aware stake plan for the trading bot. The bot sends its
 * configured starting stake; the server computes the maximum fundable order
 * from the user's available balances and adapts the stake down when needed,
 * never below the pair minimum threshold.
 */
export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const url = new URL(request.url);
  const baseRaw = (url.searchParams.get('base') ?? '').trim().toUpperCase();
  const quoteRaw = (url.searchParams.get('quote') ?? '').trim().toUpperCase();
  const stakeRaw = (url.searchParams.get('stake') ?? '').slice(0, 64);
  if (
    !isAnyCurrency(baseRaw) ||
    !isAnyCurrency(quoteRaw) ||
    baseRaw === quoteRaw ||
    stakeRaw.trim() === ''
  ) {
    return Response.json(
      { ok: false, reason: 'invalid', error: 'Paramètres du bot invalides.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const base = baseRaw as AnyCurrency;
  const quote = quoteRaw as AnyCurrency;

  const strategy = url.searchParams.get('strategy') === 'margin' ? 'margin' : 'spot';
  const side = url.searchParams.get('side') === 'sell' ? 'sell' : 'buy';
  const leverageNum = Number(url.searchParams.get('leverage') ?? '');
  const leverage =
    Number.isFinite(leverageNum) && leverageNum >= 2 ? Math.round(leverageNum) : 2;
  const durationRaw = Number(url.searchParams.get('durationSec') ?? '');
  const horizonSec =
    Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : undefined;

  const demoMode = user.demo_mode === 1;
  const walletCurrency: AnyCurrency = isWalletCurrency(user.wallet_currency)
    ? user.wallet_currency
    : 'MGA';
  const now = Math.floor(Date.now() / 1000);

  const [site, snapshot] = await Promise.all([getSiteSettings(), getFxSnapshot()]);
  if (!snapshot) {
    return Response.json(
      { ok: false, reason: 'invalid', error: 'Cours indisponible, réessayez dans un instant.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (demoMode) await ensureDemoAccount(user.id, now);
  // Settle due timed/leveraged positions first so freed or credited funds are
  // immediately usable by the next bot order.
  await expireDuePositions({
    userId: user.id,
    demoMode,
    now,
    snapshot,
    settleCurrency: walletCurrency,
  });
  await processDueLeveragePositions({
    userId: user.id,
    demo: demoMode,
    now,
    snapshot,
    settleCurrency: walletCurrency,
  });

  const { spendableQuoteMicro } = await getSpendableQuoteMicro({
    userId: user.id,
    demoMode,
    walletCurrency,
    quote,
    snapshot,
  });

  const plan = planBotStakeWithBalance({
    rawStake: stakeRaw,
    site,
    quotes: snapshot.quotes,
    base,
    quote,
    walletCurrency,
    horizonSec,
    strategy,
    leverage,
    side,
    spendableQuoteMicro,
  });

  return Response.json(
    {
      ...plan,
      demo: demoMode,
      walletCurrency,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
