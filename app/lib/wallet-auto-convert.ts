import { env } from 'cloudflare:workers';
import { pairRate, type AnyCurrency } from './pairs';
import { isCryptoCode, isMarketCode } from './fx';
import { userWalletCurrency } from './notifications';
import { ceilDiv, executeSpotTrade, MICRO, type FxSnapshot } from './trade-exec';

type Snapshot = NonNullable<FxSnapshot>;

export interface AvailableFunds {
  available: Map<AnyCurrency, bigint>;
  locked: Map<AnyCurrency, bigint>;
}

/**
 * Real wallet balances, converted to micro-units, minus amounts locked in
 * open timed positions (those cannot be sold/converted early by an automatic
 * sweep). MGA is stored as whole Ariary in wallet_accounts; foreign assets
 * live in wallet_holdings.
 */
export async function getAvailableFunds(userId: string): Promise<AvailableFunds> {
  const [account, holdings, lockedRows] = await Promise.all([
    env.DB.prepare('SELECT balance FROM wallet_accounts WHERE user_id = ? LIMIT 1')
      .bind(userId)
      .first<{ balance: number }>(),
    env.DB.prepare(
      'SELECT currency, amount_micro FROM wallet_holdings WHERE user_id = ? AND amount_micro > 0',
    )
      .bind(userId)
      .all<{ currency: string; amount_micro: number }>(),
    env.DB.prepare(
      `SELECT base_currency AS currency, COALESCE(SUM(amount_micro), 0) AS locked
       FROM wallet_trades
       WHERE user_id = ? AND side = 'buy' AND base_currency IS NOT NULL
         AND expiry_status IN ('open', 'closing') AND expires_at IS NOT NULL
       GROUP BY base_currency`,
    )
      .bind(userId)
      .all<{ currency: string; locked: number }>(),
  ]);

  const locked = new Map<AnyCurrency, bigint>();
  for (const row of lockedRows.results ?? []) {
    const quantity = Math.max(0, Math.round(Number(row.locked) || 0));
    if (row.currency && quantity > 0) {
      locked.set(row.currency as AnyCurrency, BigInt(quantity));
    }
  }

  const available = new Map<AnyCurrency, bigint>();
  const mgaBalance = BigInt(Math.max(0, Math.round(Number(account?.balance ?? 0)))) * MICRO;
  const mgaLocked = locked.get('MGA') ?? BigInt(0);
  available.set('MGA', mgaBalance > mgaLocked ? mgaBalance - mgaLocked : BigInt(0));

  for (const row of holdings.results ?? []) {
    if (!row.currency) continue;
    const code = row.currency as AnyCurrency;
    const quantity = BigInt(Math.max(0, Math.round(Number(row.amount_micro) || 0)));
    const rowLocked = locked.get(code) ?? BigInt(0);
    available.set(code, quantity > rowLocked ? quantity - rowLocked : BigInt(0));
  }

  return { available, locked };
}

/**
 * Ensure the user holds at least `requiredMicro` of `currency`. If not, sell
 * other available assets automatically (best-effort, in priority order) until
 * the target amount is covered. Conversions are silent internal sells.
 */
export async function ensureCurrencyFunds(input: {
  userId: string;
  currency: AnyCurrency;
  requiredMicro: bigint;
  snapshot: Snapshot;
  now: number;
}): Promise<{ ok: true; converted: boolean } | { ok: false; error: string }> {
  const { userId, currency, requiredMicro, snapshot, now } = input;
  if (requiredMicro <= BigInt(0)) return { ok: true, converted: false };

  const funds = await getAvailableFunds(userId);
  let targetAvailable = funds.available.get(currency) ?? BigInt(0);
  if (targetAvailable >= requiredMicro) return { ok: true, converted: false };

  const preferred = await userWalletCurrency(userId);
  const rankOf = (code: AnyCurrency): number => {
    if (code === preferred) return 0;
    if (isCryptoCode(code)) return 3;
    if (isMarketCode(code)) return 2;
    return 1;
  };

  const sources = [...funds.available.entries()]
    .filter(([code, amount]) => code !== currency && amount > BigInt(0))
    .sort(([a], [b]) => {
      const diff = rankOf(a) - rankOf(b);
      if (diff !== 0) return diff;
      return a.localeCompare(b);
    });

  let converted = false;
  for (const [source, sourceInitial] of sources) {
    if (targetAvailable >= requiredMicro) break;
    const pair = pairRate(snapshot.quotes, source, currency);
    if (!pair || !Number.isFinite(pair.bid) || !(pair.bid > 0)) continue;
    const rateMicro = BigInt(Math.max(1, Math.round(pair.bid * 1_000_000)));

    const deficit = requiredMicro - targetAvailable;
    // Target MGA is credited in whole Ariary units: ask for one extra Ariary
    // so rounding never leaves the user a few ariary short.
    const deficitWithBuffer = currency === 'MGA' ? deficit + MICRO : deficit;
    let sourceToSell = ceilDiv(deficitWithBuffer * MICRO, rateMicro);
    if (source === 'MGA') {
      // MGA debits use whole Ariary units.
      sourceToSell = ceilDiv(sourceToSell, MICRO) * MICRO;
    }
    if (sourceToSell <= BigInt(0)) continue;
    if (sourceToSell > sourceInitial) sourceToSell = sourceInitial;
    if (sourceToSell <= BigInt(0)) continue;

    const outcome = await executeSpotTrade({
      userId,
      demoMode: false,
      base: source,
      quote: currency,
      side: 'sell',
      baseMicro: sourceToSell,
      snapshot,
      now,
      minBaseMicro: 1,
      minTotalMga: 1,
      silent: true,
    });
    if (!outcome.ok) continue;
    const received = BigInt(
      Math.max(0, Math.round(Number(outcome.trade.quoteAmountMicro) || 0)),
    );
    if (received <= BigInt(0)) continue;
    targetAvailable += received;
    converted = true;
  }

  if (targetAvailable >= requiredMicro) return { ok: true, converted };
  return {
    ok: false,
    error:
      'Solde insuffisant : aucun actif disponible ne couvre ce montant, même après conversion automatique.',
  };
}

/** Total available portfolio value in MGA micro-units, valued at sell rates. */
export async function getAvailableValueMgaMicro(
  userId: string,
  snapshot: Snapshot,
): Promise<bigint> {
  const funds = await getAvailableFunds(userId);
  let total = BigInt(0);
  for (const [code, quantity] of funds.available) {
    if (quantity <= BigInt(0)) continue;
    if (code === 'MGA') {
      total += quantity;
      continue;
    }
    const pair = pairRate(snapshot.quotes, code, 'MGA');
    if (!pair || !Number.isFinite(pair.bid) || !(pair.bid > 0)) continue;
    const rateMicro = BigInt(Math.max(1, Math.round(pair.bid * 1_000_000)));
    total += (quantity * rateMicro) / MICRO;
  }
  return total;
}
