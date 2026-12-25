import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  hasSameOrigin,
  recordAuthAttempt,
  requireWalletUser,
  tooManyAttempts,
} from '@/app/lib/wallet-auth';
import { getSiteSettings } from '@/app/lib/site-settings';
import { CRYPTO_ASSETS, isCryptoCode } from '@/app/lib/fx';
import {
  cryptoDepositNetworkConfig,
  cryptoNetworkById,
  cryptoNetworksFor,
  getWalletSettings,
  isOperator,
  isPositiveInteger,
  OPERATOR_LABELS,
  type CryptoWalletCode,
} from '@/app/lib/wallet';

/**
 * Deposit requests.
 *
 * - Mobile Money (default, legacy payload): amount in whole Ariary between
 *   the admin min/max; credited to the MGA balance after admin review.
 * - Crypto (`method: 'crypto'` or `operator: 'crypto'`): decimal amount in
 *   the deposited asset (USD stablecoin or a supported crypto). Credited
 *   to that asset's holding after admin review of the transaction hash.
 */
export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rateKey = await authRateLimitKey(request, 'wallet-deposit', user.id);
  const rateNow = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 20, rateNow);
  if (retryAfter) return tooManyAttempts(retryAfter);
  await recordAuthAttempt(rateKey, rateNow);

  if (!(await getSiteSettings()).depositsEnabled) {
    return Response.json(
      { error: 'Les dépôts sont temporairement suspendus. Réessayez plus tard.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: {
    amount?: unknown;
    operator?: unknown;
    reference?: unknown;
    method?: unknown;
    currency?: unknown;
    networkId?: unknown;
    network?: unknown;
  };
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const { amount, operator } = body;
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  if (reference.length < 3 || reference.length > 120) {
    return Response.json({ error: 'La référence de paiement doit contenir entre 3 et 120 caractères.' }, { status: 400 });
  }

  const isCrypto =
    body.method === 'crypto' || body.operator === 'crypto';

  if (isCrypto) {
    const currencyRaw =
      typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
    const isStable = currencyRaw === 'USD';
    if (!isStable && !isCryptoCode(currencyRaw)) {
      return Response.json(
        { error: `Devise de dépôt crypto invalide. Actifs acceptés : USD, ${CRYPTO_ASSETS.map((a) => a.code).join(', ')}.` },
        { status: 400 },
      );
    }
    const currency = currencyRaw as CryptoWalletCode;
    const numericAmount = typeof amount === 'number' ? amount : Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return Response.json({ error: 'Montant invalide.' }, { status: 400 });
    }
    const amountMicro = Math.round(numericAmount * 1_000_000);
    if (!Number.isSafeInteger(amountMicro) || amountMicro <= 0) {
      return Response.json({ error: 'Montant invalide.' }, { status: 400 });
    }
    // USD deposits start at 1 USD; crypto assets at 0.001 unit.
    const minMicro = isStable ? 1_000_000 : 1_000;
    if (amountMicro < minMicro) {
      return Response.json(
        { error: isStable ? 'Le dépôt minimum est de 1 USD.' : `Le dépôt minimum est de 0,001 ${currency}.` },
        { status: 400 },
      );
    }

    const walletSettings = await getWalletSettings();
    const depositConfig = walletSettings.cryptoDeposits[currency];
    const networks = cryptoNetworksFor(currency);
    let network =
      cryptoNetworkById(currency, body.networkId) ?? cryptoNetworkById(currency, body.network);
    if (
      !network &&
      ((body.networkId !== undefined && body.networkId !== '') ||
        (body.network !== undefined && body.network !== ''))
    ) {
      return Response.json(
        {
          error: `Réseau invalide pour ${currency}. Réseaux acceptés : ${networks.map((n) => n.label).join(', ')}.`,
        },
        { status: 400 },
      );
    }
    if (!network) {
      network =
        networks.find(
          (candidate) =>
            cryptoDepositNetworkConfig(currency, depositConfig, candidate).address.trim(),
        ) ?? networks[0];
    }
    if (!cryptoDepositNetworkConfig(currency, depositConfig, network).address.trim()) {
      return Response.json(
        { error: `Le dépôt ${currency} sur ${network.label} n’est pas encore disponible. Contactez le support.` },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const id = crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);
    try {
      await env.DB.prepare(
        `INSERT INTO wallet_crypto_deposits
         (id, user_id, currency, amount_micro, reference, network, network_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      ).bind(id, user.id, currency, amountMicro, reference, network.label, network.id, now).run();
    } catch (error) {
      if (error instanceof Error &&
          error.message.includes('wallet_crypto_deposits.currency, wallet_crypto_deposits.reference')) {
        return Response.json({ error: 'Cette transaction a déjà été utilisée pour cet actif.' }, { status: 409 });
      }
      throw error;
    }

    return Response.json({
      request: {
        id, kind: 'deposit', amount: numericAmount, amountMicro, currency,
        network: network.label, networkId: network.id,
        operator: 'crypto', reference, status: 'pending', created_at: now,
      },
      message: `Demande de dépôt ${currency} enregistrée. Le crédit sera ajouté dans votre solde ${currency} après vérification de la transaction.`,
    }, { status: 201 });
  }

  if (!isPositiveInteger(amount)) {
    return Response.json({ error: 'Montant invalide.' }, { status: 400 });
  }
  if (!isOperator(operator)) {
    return Response.json({ error: 'Opérateur Mobile Money invalide.' }, { status: 400 });
  }

  const settings = await getWalletSettings();
  if (amount < settings.minDepositAmount || amount > settings.maxDepositAmount) {
    return Response.json({
      error: `Le dépôt doit être compris entre ${settings.minDepositAmount} Ar et ${settings.maxDepositAmount} Ar.`,
    }, { status: 400 });
  }
  if (!settings.merchants[operator].number.trim()) {
    return Response.json({
      error: `${OPERATOR_LABELS[operator]} n’est pas encore configuré pour les dépôts.`,
    }, { status: 503 });
  }

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  try {
    await env.DB.prepare(
      `INSERT INTO wallet_requests
       (id, user_id, kind, amount, fee, net_amount, operator, reference, status, created_at, currency, amount_micro)
       VALUES (?, ?, 'deposit', ?, 0, ?, ?, ?, 'pending', ?, 'MGA', ?)`,
    ).bind(id, user.id, amount, amount, operator, reference, now, amount * 1_000_000).run();
  } catch (error) {
    if (error instanceof Error &&
        error.message.includes('wallet_requests.operator, wallet_requests.reference')) {
      return Response.json({ error: 'Cette référence a déjà été utilisée pour cet opérateur.' }, { status: 409 });
    }
    throw error;
  }

  return Response.json({
    request: { id, kind: 'deposit', amount, operator, reference, status: 'pending', currency: 'MGA', created_at: now },
    message: 'Demande enregistrée. Le crédit sera ajouté après vérification manuelle du paiement.',
  }, { status: 201 });
}
