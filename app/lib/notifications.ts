import { env } from 'cloudflare:workers';
import { fromMga, isWalletCurrency, mgaRateOf, type AnyCurrency } from './pairs';
import type { AssetCode, PairQuote } from './fx';

/**
 * Server-side user notifications. Every money event that matters to the
 * user (deposit credited, withdrawal paid/refused, realized gain/loss)
 * inserts a row here; the app polls them for the notification center and
 * turns gain/loss entries into animated toasts.
 */
export type NotificationInput = {
  userId: string;
  type:
    | 'gain'
    | 'loss'
    | 'deposit'
    | 'deposit_rejected'
    | 'withdrawal_approved'
    | 'withdrawal_paid'
    | 'withdrawal_rejected'
    | (string & {});
  title: string;
  body?: string | null;
  /** Signed amount in micro-units of `currency` (for gains/losses/deposits). */
  amountMicro?: number | null;
  currency?: string | null;
  link?: string | null;
};

export async function notifyUser(input: NotificationInput): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO wallet_notifications
       (id, user_id, type, title, body, amount_micro, currency, link, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        input.userId,
        input.type,
        input.title.slice(0, 160),
        input.body ? input.body.slice(0, 400) : null,
        typeof input.amountMicro === 'number' && Number.isFinite(input.amountMicro)
          ? Math.round(input.amountMicro)
          : null,
        input.currency ?? null,
        input.link ?? null,
        Math.floor(Date.now() / 1000),
      )
      .run();
  } catch (error) {
    // A notification must never break the money movement that triggered it.
    console.error('notifyUser failed', error);
  }
}

export function formatMicroFr(amountMicro: number, decimals = 6): string {
  const value = amountMicro / 1_000_000;
  return value.toLocaleString('fr-FR', { maximumFractionDigits: decimals });
}

/** The user's chosen wallet currency (MGA by default). */
export async function userWalletCurrency(userId: string): Promise<AnyCurrency> {
  const row = await env.DB.prepare(
    'SELECT wallet_currency FROM wallet_users WHERE id = ? LIMIT 1',
  )
    .bind(userId)
    .first<{ wallet_currency: string | null }>();
  return isWalletCurrency(row?.wallet_currency) ? row.wallet_currency : 'MGA';
}

/**
 * Convert a money amount into the user's wallet currency for display in
 * notifications (never forced into USD/the pair quote). Falls back to the
 * original currency when a rate is unavailable.
 */
export function convertToWalletCurrency(
  amountUnits: number,
  fromCurrency: AnyCurrency,
  walletCurrency: AnyCurrency,
  quotes: Record<AssetCode, PairQuote> | null,
): { amount: number; currency: AnyCurrency } {
  if (fromCurrency === walletCurrency) return { amount: amountUnits, currency: fromCurrency };
  const fromRateMga = mgaRateOf(quotes, fromCurrency);
  const toRateMga = mgaRateOf(quotes, walletCurrency);
  if (!(fromRateMga > 0) || !(toRateMga > 0)) {
    return { amount: amountUnits, currency: fromCurrency };
  }
  return {
    amount: fromMga(amountUnits * fromRateMga, quotes, walletCurrency),
    currency: walletCurrency,
  };
}

export function formatMoneyUnits(amount: number, currency: AnyCurrency): string {
  const decimals =
    currency === 'MGA'
      ? 0
      : Math.abs(amount) >= 1000
        ? 0
        : Math.abs(amount) >= 1
          ? 2
          : 6;
  return amount.toLocaleString('fr-FR', { maximumFractionDigits: decimals });
}
