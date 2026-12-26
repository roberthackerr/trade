import { env } from 'cloudflare:workers';
import { getFxSnapshot } from '@/app/lib/fx-server';
import { getSiteSettings, isPairDisabled, minTotalMgaForPair } from '@/app/lib/site-settings';
import { isAnyCurrency, isWalletCurrency, pairRate, type AnyCurrency } from '@/app/lib/pairs';
import {
  normalizeTradeSource,
  normalizeTradeStrategy,
  type TradeSource,
  type TradeStrategy,
} from '@/app/lib/site-shared';
import {
  ensureDemoAccount,
  getDemoBalances,
  getDemoHoldings,
  getDemoTrades,
} from '@/app/lib/demo-trading';
import {
  getBalances,
  getHoldings,
  getRecentTrades,
} from '@/app/lib/trading';
import {
  closeLeveragePosition,
  getLeveragePositions,
  leverageMarginQuoteMicro,
  openLeveragePosition,
  processDueLeveragePositions,
} from '@/app/lib/leverage';
import {
  authRateLimitKey,
  authRateLimitStatus,
  hasSameOrigin,
  recordAuthAttempt,
  requireWalletUser,
  tooManyAttempts,
} from '@/app/lib/wallet-auth';
import {
  MAX_AMOUNT,
  MAX_TOTAL_MGA,
  ceilDiv,
  closeTimedTradeEarly,
  executeSpotTrade,
  expireDuePositions,
  normalizeDurationSec,
  toMicro,
} from '@/app/lib/trade-exec';

const MICRO = BigInt(1_000_000);

export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;
  const demo = user.demo_mode === 1;
  const settleCurrency: AnyCurrency = isWalletCurrency(user.wallet_currency)
    ? user.wallet_currency
    : 'MGA';
  // Close any due timed positions before reporting balances (no-op when none).
  await expireDuePositions({ userId: user.id, demoMode: demo, settleCurrency });
  await processDueLeveragePositions({
    userId: user.id,
    demo,
    settleCurrency,
  });
  const [balances, holdings, trades, leveragePositions] = demo
    ? await Promise.all([
        getDemoBalances(user.id),
        getDemoHoldings(user.id),
        getDemoTrades(user.id, 50),
        getLeveragePositions(user.id, true, 50),
      ])
    : await Promise.all([
        getBalances(user.id),
        getHoldings(user.id),
        getRecentTrades(user.id, 50),
        getLeveragePositions(user.id, false, 50),
      ]);
  const site = await getSiteSettings();
  return Response.json(
    {
      balances,
      holdings,
      trades,
      leveragePositions,
      demo,
      site,
      durations: site.positionDurations,
      marginDurations: site.marginDurations,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rateKey = await authRateLimitKey(request, 'trade', user.id);
  const now = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 30, now);
  if (retryAfter) return tooManyAttempts(retryAfter);
  await recordAuthAttempt(rateKey, now);

  let body: {
    action?: unknown;
    positionId?: unknown;
    base?: unknown;
    quote?: unknown;
    side?: unknown;
    amount?: unknown;
    /** Position validity in seconds (Spot buys and all Margin orders; 0 = no expiry, Spot only). */
    durationSec?: unknown;
    /** Trading strategy: 'spot' (1x cash, no leverage) or 'margin' (leveraged 2x+). */
    strategy?: unknown;
    /** Margin only (Long buy or Short sell): leverage multiplier (2..maxLeverage). Spot is strictly 1x. */
    leverage?: unknown;
    /** Sell only: convert the quote proceeds back to MGA in the same order. */
    convertToMga?: unknown;
    /** Sell only: settle the quote proceeds into any currency (e.g. wallet currency). */
    convertToCurrency?: unknown;
    /** Attribution: 'bot' for automated bot cycles, omitted/manual for user orders. */
    source?: unknown;
    // Legacy MGA-only payload: { currency, side, amountForeign }.
    currency?: unknown;
    amountForeign?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const source: TradeSource = normalizeTradeSource(body.source);
  const demoMode = user.demo_mode === 1;
  if (demoMode) await ensureDemoAccount(user.id, now);
  const walletCurrency: AnyCurrency = isWalletCurrency(user.wallet_currency)
    ? user.wallet_currency
    : 'MGA';

  // Manual close of an open leveraged position. Allowed even when new orders
  // are suspended so users can always reduce risk or free their margin.
  if (body.action === 'close_leverage') {
    const positionId = typeof body.positionId === 'string' ? body.positionId.trim() : '';
    if (!positionId || positionId.length > 64) {
      return Response.json({ error: 'Position à levier invalide.' }, { status: 400 });
    }
    const snapshot = await getFxSnapshot();
    if (!snapshot) {
      return Response.json(
        { error: 'Cours indisponible, réessayez dans un instant.' },
        { status: 502 },
      );
    }
    const closed = await closeLeveragePosition({
      userId: user.id,
      demo: demoMode,
      positionId,
      snapshot,
      now,
      reason: 'manual',
    });
    if (!closed.ok) {
      return Response.json({ error: closed.error }, { status: closed.status });
    }
    let convertedCurrency: AnyCurrency | null = null;
    let convertedAmount = 0;
    let convertedMga = 0;
    let conversionError: string | null = null;
    if (closed.trade.quote !== walletCurrency && closed.trade.creditedQuoteMicro > 0) {
      const conv = await executeSpotTrade({
        userId: user.id,
        demoMode,
        base: closed.trade.quote,
        quote: walletCurrency,
        side: 'sell',
        baseMicro: BigInt(closed.trade.creditedQuoteMicro),
        snapshot,
        now,
        minBaseMicro: 1,
        minTotalMga: 1,
        silent: true,
        source: closed.trade.source,
        internal: true,
      });
      if (conv.ok) {
        convertedCurrency = walletCurrency;
        convertedAmount = conv.trade.quoteAmount;
        convertedMga =
          walletCurrency === 'MGA' ? conv.trade.quoteAmount : conv.trade.totalMga;
      } else {
        conversionError = conv.error;
      }
    }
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
    const [balances, holdings, leveragePositions] = demoMode
      ? await Promise.all([
          getDemoBalances(user.id),
          getDemoHoldings(user.id),
          getLeveragePositions(user.id, true, 50),
        ])
      : await Promise.all([
          getBalances(user.id),
          getHoldings(user.id),
          getLeveragePositions(user.id, false, 50),
        ]);
    return Response.json(
      {
        closed: true,
        trade: closed.trade,
        balances,
        holdings,
        leveragePositions,
        demo: demoMode,
        converted: convertedAmount > 0,
        convertedCurrency,
        convertedAmount,
        convertedMga,
        conversionError,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Early close/cancel of a timed spot position. Allowed even when new orders
  // are suspended so users can always exit a position started with a timer.
  if (body.action === 'close_trade') {
    const tradeId = typeof body.positionId === 'string' ? body.positionId.trim() : '';
    if (!tradeId || tradeId.length > 64) {
      return Response.json({ error: 'Position à clôturer invalide.' }, { status: 400 });
    }
    const snapshot = await getFxSnapshot();
    if (!snapshot) {
      return Response.json(
        { error: 'Cours indisponible, réessayez dans un instant.' },
        { status: 502 },
      );
    }
    const closed = await closeTimedTradeEarly({
      userId: user.id,
      demoMode,
      tradeId,
      snapshot,
      now,
      settleCurrency: walletCurrency,
    });
    if (!closed.ok) {
      return Response.json({ error: closed.error }, { status: closed.status });
    }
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
    const [balances, holdings, trades, leveragePositions] = demoMode
      ? await Promise.all([
          getDemoBalances(user.id),
          getDemoHoldings(user.id),
          getDemoTrades(user.id, 50),
          getLeveragePositions(user.id, true, 50),
        ])
      : await Promise.all([
          getBalances(user.id),
          getHoldings(user.id),
          getRecentTrades(user.id, 50),
          getLeveragePositions(user.id, false, 50),
        ]);
    return Response.json(
      {
        closed: true,
        trade: closed.trade,
        originalTradeId: closed.originalTradeId,
        converted: closed.settlement !== null,
        convertedCurrency: closed.settlement?.currency ?? null,
        convertedAmount: closed.settlement?.amount ?? 0,
        balances,
        holdings,
        trades,
        leveragePositions,
        demo: demoMode,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const site = await getSiteSettings();
  if (!site.tradingEnabled) {
    return Response.json(
      { error: 'Le trading est temporairement suspendu. Réessayez plus tard.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const baseRaw = (
    typeof body.base === 'string'
      ? body.base
      : typeof body.currency === 'string'
        ? body.currency
        : ''
  ).toUpperCase();
  const quoteRaw = (
    typeof body.quote === 'string'
      ? body.quote
      : body.base === undefined
        ? 'MGA'
        : ''
  ).toUpperCase();
  const side = body.side === 'buy' || body.side === 'sell' ? body.side : null;
  const convertToMga = body.convertToMga === true;
  const amountRaw = body.amount ?? body.amountForeign ?? body.amount;
  const amount = typeof amountRaw === 'number' ? amountRaw : Number(amountRaw);

  if (
    !isAnyCurrency(baseRaw) ||
    !isAnyCurrency(quoteRaw) ||
    baseRaw === quoteRaw ||
    !side ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > MAX_AMOUNT
  ) {
    return Response.json({ error: 'Ordre invalide.' }, { status: 400 });
  }
  const base = baseRaw;
  const quote = quoteRaw;

  const leverageRaw = body.leverage;
  const hasRequestedLeverage =
    leverageRaw !== undefined && leverageRaw !== null && leverageRaw !== '';
  const requestedLeverage = hasRequestedLeverage ? Number(leverageRaw) : null;
  if (
    requestedLeverage !== null &&
    (!Number.isSafeInteger(requestedLeverage) ||
      requestedLeverage < 1 ||
      requestedLeverage > site.maxLeverage)
  ) {
    return Response.json(
      { error: `Levier non autorisé (maximum ${site.maxLeverage}x).` },
      { status: 400 },
    );
  }
  let strategy: TradeStrategy = 'spot';
  let strategyProvided = false;
  if (body.strategy !== undefined && body.strategy !== null && body.strategy !== '') {
    const parsedStrategy = normalizeTradeStrategy(body.strategy);
    if (!parsedStrategy) {
      return Response.json(
        { error: 'Stratégie invalide (utilisez spot ou margin).' },
        { status: 400 },
      );
    }
    strategy = parsedStrategy;
    strategyProvided = true;
  }
  // Backward-compatible inference: leverage without an explicit strategy is Margin,
  // both for Long buys and Short sells.
  if (!strategyProvided && requestedLeverage !== null && requestedLeverage > 1) {
    strategy = 'margin';
  }
  let leverage = 1;
  if (strategy === 'margin') {
    if (site.maxLeverage < 2) {
      return Response.json(
        { error: 'Le trading sur marge est désactivé par l’administrateur.' },
        { status: 400 },
      );
    }
    if (requestedLeverage === null || requestedLeverage < 2) {
      return Response.json(
        {
          error: `Le mode Margin nécessite un levier entre 2x et ${site.maxLeverage}x.`,
        },
        { status: 400 },
      );
    }
    leverage = requestedLeverage;
  } else {
    if (requestedLeverage !== null && requestedLeverage > 1) {
      return Response.json(
        { error: 'Le mode Spot se négocie sans levier (1x).' },
        { status: 400 },
      );
    }
    leverage = 1;
  }

  if (isPairDisabled(site, base, quote)) {
    return Response.json(
      { error: 'Cette paire est désactivée par l’administrateur.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const minTotalMga = minTotalMgaForPair(site, base, quote);
  const minBaseMicro = site.minBaseMicro;
  const requestedDuration = body.durationSec;
  const requestedDurationNum = Number(requestedDuration);
  const hasRequestedDuration =
    requestedDuration !== undefined &&
    requestedDuration !== null &&
    requestedDuration !== '' &&
    Number.isFinite(requestedDurationNum) &&
    requestedDurationNum > 0;
  let durationSec = 0;
  if (strategy === 'margin') {
    // Margin is fixed-expiry only: no open-ended hold (0 is forbidden), for Long and Short.
    const allowedDurations = site.marginDurations.filter((sec) => sec > 0);
    if (hasRequestedDuration) {
      durationSec = normalizeDurationSec(requestedDurationNum, allowedDurations);
    }
    if (!durationSec) {
      return Response.json(
        {
          error:
            'Durée Margin obligatoire : choisissez une durée fixe autorisée (pas de conservation libre).',
        },
        { status: 400 },
      );
    }
  } else if (side === 'buy' && hasRequestedDuration) {
    durationSec = normalizeDurationSec(requestedDurationNum, site.positionDurations);
    if (!durationSec) {
      return Response.json(
        { error: 'Durée de validité non autorisée.' },
        { status: 400 },
      );
    }
  }

  const baseMicro = toMicro(amount, base);

  // Prices always come from the server-side snapshot, never from the client.
  const snapshot = await getFxSnapshot();
  if (!snapshot) {
    return Response.json(
      { error: 'Cours indisponible, réessayez dans un instant.' },
      { status: 502 },
    );
  }

  // Sizing: Margin orders (Long buy or Short sell) only reserve their margin
  // in quote currency; Spot buys need the full quote leg. Funding comes from
  // wallet-currency cash first, then the MGA account when needed.
  let leveragePlan: {
    leverage: number;
    rateMicro: number;
    notionalQuoteMicro: bigint;
    marginQuoteMicro: bigint;
    totalMga: number;
    side: 'long' | 'short';
  } | null = null;
  let neededQuoteMicro: bigint | null = null;
  if (strategy === 'margin' || side === 'buy') {
    const pair = pairRate(snapshot.quotes, base, quote);
    const entryPrice = side === 'sell' ? pair?.bid ?? 0 : pair?.ask ?? 0;
    if (!pair || !(entryPrice > 0)) {
      return Response.json(
        { error: 'Cours indisponible, réessayez dans un instant.' },
        { status: 502 },
      );
    }
    const rateMicro = Math.round(entryPrice * 1_000_000);
    if (!(rateMicro > 0)) {
      return Response.json(
        { error: 'Cours indisponible, réessayez dans un instant.' },
        { status: 502 },
      );
    }
    if (strategy === 'margin') {
      if (baseMicro < BigInt(minBaseMicro)) {
        const units = minBaseMicro / 1_000_000;
        const label = Number.isInteger(units)
          ? String(units)
          : units.toLocaleString('fr-FR', { maximumFractionDigits: 6 });
        return Response.json(
          { error: `Montant minimum : ${label} unité de devise.` },
          { status: 400 },
        );
      }
      const plan = leverageMarginQuoteMicro(baseMicro, rateMicro, leverage, quote);
      const quoteRateMga =
        quote === 'MGA' ? 1 : snapshot.quotes[quote]?.rateMga ?? 0;
      const rawTotalMga =
        quote === 'MGA'
          ? Number(plan.notionalMicro / MICRO)
          : (Number(plan.notionalMicro) / 1_000_000) * quoteRateMga;
      const rawMarginMga =
        quote === 'MGA'
          ? Number(plan.marginMicro / MICRO)
          : (Number(plan.marginMicro) / 1_000_000) * quoteRateMga;
      const totalMga = quote === 'MGA' ? rawTotalMga : Math.ceil(rawTotalMga);
      if (rawTotalMga + 1e-6 < minTotalMga || rawMarginMga + 1e-6 < minTotalMga) {
        return Response.json(
          {
            error: `Montant minimum : ${minTotalMga.toLocaleString('fr-FR')} Ar.`,
          },
          { status: 400 },
        );
      }
      if (totalMga > MAX_TOTAL_MGA) {
        return Response.json(
          { error: 'Montant maximum par ordre atteint.' },
          { status: 400 },
        );
      }
      leveragePlan = {
        leverage,
        rateMicro,
        notionalQuoteMicro: plan.notionalMicro,
        marginQuoteMicro: plan.marginMicro,
        totalMga,
        side: side === 'sell' ? 'short' : 'long',
      };
      neededQuoteMicro = plan.marginMicro;
    } else {
      neededQuoteMicro = ceilDiv(baseMicro * BigInt(rateMicro), MICRO);
      if (quote === 'MGA') {
        neededQuoteMicro = ceilDiv(neededQuoteMicro, MICRO) * MICRO;
      }
    }
  }

  // Funding (real and demo): cover only the exact quote shortfall, paid from
  // the user's wallet-currency cash first (Sell walletCurrency -> quote), then
  // from the MGA account if needed (Buy quote with MGA). Exact math, no buffer
  // and no forced minimum on internal legs, so no quote-currency dust is left.
  if (neededQuoteMicro !== null) {
    const holdingsTable = demoMode ? 'demo_holdings' : 'wallet_holdings';
    const accountsTable = demoMode ? 'demo_accounts' : 'wallet_accounts';
    const tradesTable = demoMode ? 'demo_trades' : 'wallet_trades';
    const readAvailableMicro = async (code: AnyCurrency): Promise<bigint> => {
      let balanceMicro: bigint;
      if (code === 'MGA') {
        const account = await env.DB.prepare(
          `SELECT balance FROM ${accountsTable} WHERE user_id = ? LIMIT 1`,
        )
          .bind(user.id)
          .first<{ balance: number }>();
        balanceMicro = BigInt(Math.max(0, Number(account?.balance ?? 0))) * MICRO;
      } else {
        const row = await env.DB.prepare(
          `SELECT amount_micro FROM ${holdingsTable} WHERE user_id = ? AND currency = ? LIMIT 1`,
        )
          .bind(user.id, code)
          .first<{ amount_micro: number }>();
        balanceMicro = BigInt(Math.max(0, Number(row?.amount_micro ?? 0)));
      }
      const lockedRow = await env.DB.prepare(
        `SELECT COALESCE(SUM(amount_micro), 0) AS locked
         FROM ${tradesTable}
         WHERE user_id = ? AND side = 'buy' AND base_currency = ?
           AND expiry_status IN ('open', 'closing') AND expires_at IS NOT NULL`,
      )
        .bind(user.id, code)
        .first<{ locked: number }>();
      const lockedMicro = BigInt(Math.max(0, Math.round(Number(lockedRow?.locked ?? 0))));
      return balanceMicro > lockedMicro ? balanceMicro - lockedMicro : BigInt(0);
    };

    let shortfall = neededQuoteMicro - (await readAvailableMicro(quote));

    if (shortfall > BigInt(0)) {
      // 1) Convert the user's wallet-currency balance into the quote currency.
      if (walletCurrency !== 'MGA' && walletCurrency !== quote) {
        const sourcePair = pairRate(snapshot.quotes, walletCurrency, quote);
        const bidMicro = sourcePair ? Math.round(sourcePair.bid * 1_000_000) : 0;
        if (bidMicro > 0) {
          const neededSource =
            quote === 'MGA'
              ? ceilDiv(
                  ceilDiv(shortfall, MICRO) * MICRO * MICRO,
                  BigInt(bidMicro),
                )
              : ceilDiv(shortfall * MICRO, BigInt(bidMicro));
          const availableSource = await readAvailableMicro(walletCurrency);
          const useSource =
            neededSource < availableSource ? neededSource : availableSource;
          if (useSource > BigInt(0)) {
            const fund = await executeSpotTrade({
              userId: user.id,
              demoMode,
              base: walletCurrency,
              quote,
              side: 'sell',
              baseMicro: useSource,
              snapshot,
              now,
              minBaseMicro: 1,
              minTotalMga: 1,
              silent: true,
              source,
              internal: true,
            });
            if (!fund.ok) {
              return Response.json({ error: fund.error }, { status: fund.status });
            }
            const received = BigInt(fund.trade.quoteAmountMicro);
            shortfall = shortfall > received ? shortfall - received : BigInt(0);
          }
        }
      }

      // 2) Cover any remaining foreign quote shortfall with the MGA account.
      if (shortfall > BigInt(0) && quote !== 'MGA') {
        const mgaPair = pairRate(snapshot.quotes, quote, 'MGA');
        const mgaRateMicro = mgaPair ? Math.round(mgaPair.ask * 1_000_000) : 0;
        if (!mgaPair || !(mgaRateMicro > 0)) {
          return Response.json(
            { error: 'Cours indisponible, réessayez dans un instant.' },
            { status: 502 },
          );
        }
        const neededMgaMicro =
          ceilDiv(ceilDiv(shortfall * BigInt(mgaRateMicro), MICRO), MICRO) * MICRO;
        if (neededMgaMicro > (await readAvailableMicro('MGA'))) {
          return Response.json(
            {
              error:
                walletCurrency !== 'MGA'
                  ? 'Solde disponible insuffisant pour cet ordre.'
                  : 'Solde MGA insuffisant pour cet ordre.',
            },
            { status: 409 },
          );
        }
        const fund = await executeSpotTrade({
          userId: user.id,
          demoMode,
          base: quote,
          quote: 'MGA',
          side: 'buy',
          baseMicro: shortfall,
          snapshot,
          now,
          minBaseMicro: 1,
          minTotalMga: 1,
          source,
          internal: true,
        });
        if (!fund.ok) {
          const error =
            walletCurrency !== 'MGA' && fund.status === 409
              ? 'Solde disponible insuffisant pour cet ordre.'
              : fund.error;
          return Response.json({ error }, { status: fund.status });
        }
        shortfall = BigInt(0);
      }

      if (shortfall > BigInt(0)) {
        return Response.json(
          {
            error: leveragePlan
              ? `Solde ${quote} insuffisant pour la marge.`
              : walletCurrency === 'MGA'
                ? 'Solde MGA insuffisant pour cet ordre.'
                : 'Solde disponible insuffisant pour cet ordre.',
          },
          { status: 409 },
        );
      }
    }
  }

  // Open a leveraged (margin) position instead of moving the full notional.
  if (leveragePlan) {
    const opened = await openLeveragePosition({
      userId: user.id,
      demo: demoMode,
      base,
      quote,
      strategy,
      side: leveragePlan.side,
      baseMicro,
      entryRateMicro: leveragePlan.rateMicro,
      notionalQuoteMicro: leveragePlan.notionalQuoteMicro,
      marginQuoteMicro: leveragePlan.marginQuoteMicro,
      leverage: leveragePlan.leverage,
      totalMga: leveragePlan.totalMga,
      now,
      expiresAt: now + durationSec,
      source,
    });
    if (!opened.ok) {
      return Response.json({ error: opened.error }, { status: opened.status });
    }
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
    const [balances, holdings, leveragePositions] = demoMode
      ? await Promise.all([
          getDemoBalances(user.id),
          getDemoHoldings(user.id),
          getLeveragePositions(user.id, true, 50),
        ])
      : await Promise.all([
          getBalances(user.id),
          getHoldings(user.id),
          getLeveragePositions(user.id, false, 50),
        ]);
    return Response.json(
      {
        leveraged: true,
        leveragePosition: opened.position,
        marginAmount: opened.position.marginQuote,
        notionalAmount: opened.position.notionalQuote,
        trade: {
          id: opened.position.id,
          base,
          quote,
          strategy: opened.position.strategy,
          side: leveragePlan.side === 'short' ? 'sell' : 'buy',
          positionSide: leveragePlan.side,
          amount: opened.position.amount,
          quoteAmount: opened.position.marginQuote,
          rate: opened.position.entryRate,
          totalMga: opened.position.totalMga,
          createdAt: now,
          expiresAt: opened.position.expiresAt,
        },
        balances,
        holdings,
        leveragePositions,
        demo: demoMode,
        converted: false,
        convertedCurrency: null,
        convertedAmount: 0,
        convertedMga: 0,
        conversionError: null,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const outcome = await executeSpotTrade({
    userId: user.id,
    demoMode,
    base,
    quote,
    // Leveraged Margin orders are handled above; remaining orders are Spot.
    strategy: 'spot',
    side,
    baseMicro,
    snapshot,
    now,
    expiresAt: durationSec > 0 ? now + durationSec : null,
    minBaseMicro,
    minTotalMga,
    source,
  });
  if (!outcome.ok) {
    return Response.json({ error: outcome.error }, { status: outcome.status });
  }

  // A sell credits the pair's quote currency. When a settlement currency is
  // requested (the UI now passes the user's wallet currency), immediately
  // convert the proceeds so the money lands directly in available cash.
  let convertedCurrency: AnyCurrency | null = null;
  let convertedAmount = 0;
  let convertedMga = 0;
  let conversionError: string | null = null;
  const settleRaw =
    typeof body.convertToCurrency === 'string'
      ? body.convertToCurrency.trim().toUpperCase()
      : '';
  const settleCurrency: AnyCurrency | null =
    settleRaw && isAnyCurrency(settleRaw)
      ? settleRaw
      : convertToMga
        ? 'MGA'
        : null;
  if (
    side === 'sell' &&
    settleCurrency &&
    settleCurrency !== quote &&
    outcome.trade.quoteAmountMicro > 0
  ) {
    const conv = await executeSpotTrade({
      userId: user.id,
      demoMode,
      base: quote,
      quote: settleCurrency,
      side: 'sell',
      baseMicro: BigInt(outcome.trade.quoteAmountMicro),
      snapshot,
      now,
      // Sweeping sale proceeds must never be blocked by order minimums.
      minBaseMicro: 1,
      minTotalMga: 1,
      silent: true,
      source,
      internal: true,
    });
    if (conv.ok) {
      convertedCurrency = settleCurrency;
      convertedAmount = conv.trade.quoteAmount;
      convertedMga =
        settleCurrency === 'MGA' ? conv.trade.quoteAmount : conv.trade.totalMga;
    } else {
      conversionError = conv.error;
    }
  }

  // Close any other timed positions that became due in the meantime, reusing
  // the snapshot we already fetched (no extra upstream call).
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

  const [balances, holdings, leveragePositions] = demoMode
    ? await Promise.all([
        getDemoBalances(user.id),
        getDemoHoldings(user.id),
        getLeveragePositions(user.id, true, 50),
      ])
    : await Promise.all([
        getBalances(user.id),
        getHoldings(user.id),
        getLeveragePositions(user.id, false, 50),
      ]);
  return Response.json(
    {
      trade: outcome.trade,
      balances,
      holdings,
      leveragePositions,
      demo: demoMode,
      converted: convertedAmount > 0,
      convertedCurrency,
      convertedAmount,
      convertedMga,
      conversionError,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
