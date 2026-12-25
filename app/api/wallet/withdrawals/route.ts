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
import { getFxSnapshot } from '@/app/lib/fx-server';
import { ensureCurrencyFunds } from '@/app/lib/wallet-auto-convert';
import {
  cryptoMinWithdrawalMicro,
  cryptoNetworkById,
  cryptoNetworksFor,
  detectCryptoNetworks,
  getWalletSettings,
  isCryptoWalletCode,
  isOperator,
  isPositiveInteger,
  isValidCryptoAddressForNetwork,
  calculateWithdrawalFee,
  validPhone,
  type CryptoWalletCode,
} from '@/app/lib/wallet';

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rateKey = await authRateLimitKey(request, 'wallet-withdraw', user.id);
  const rateNow = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 20, rateNow);
  if (retryAfter) return tooManyAttempts(retryAfter);
  await recordAuthAttempt(rateKey, rateNow);

  if (!(await getSiteSettings()).withdrawalsEnabled) {
    return Response.json(
      { error: 'Les retraits sont temporairement suspendus. Réessayez plus tard.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: {
    amount?: unknown;
    operator?: unknown;
    phone?: unknown;
    accountName?: unknown;
    method?: unknown;
    currency?: unknown;
    networkId?: unknown;
    network?: unknown;
    address?: unknown;
    memo?: unknown;
  };
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const isCrypto = body.method === 'crypto' || body.operator === 'crypto';
  if (isCrypto) {
    const currencyRaw =
      typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
    if (!isCryptoWalletCode(currencyRaw)) {
      return Response.json({ error: 'Actif crypto invalide.' }, { status: 400 });
    }
    const currency: CryptoWalletCode = currencyRaw;
    const networks = cryptoNetworksFor(currency);
    const address = typeof body.address === 'string' ? body.address.trim() : '';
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
      // No network requested: detect it from the address when unambiguous
      // (for example a Tron `T...` address), otherwise use the default.
      const detected = detectCryptoNetworks(currency, address);
      network = detected.length === 1 ? detected[0] : networks[0];
    }
    if (
      address.length < 10 ||
      address.length > 200 ||
      !isValidCryptoAddressForNetwork(network, address)
    ) {
      return Response.json(
        { error: `Adresse ${currency} invalide pour le réseau ${network.label}.` },
        { status: 400 },
      );
    }
    const memo = typeof body.memo === 'string' ? body.memo.trim() : '';
    if (memo.length > 100) {
      return Response.json({ error: 'Le mémo ne peut pas dépasser 100 caractères.' }, { status: 400 });
    }
    if (network.requiresMemo && !memo) {
      return Response.json(
        { error: `${network.memoLabel ?? 'Mémo'} requis pour ${currency} sur ${network.label}.` },
        { status: 400 },
      );
    }

    const numericAmount = typeof body.amount === 'number' ? body.amount : Number(body.amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return Response.json({ error: 'Montant invalide.' }, { status: 400 });
    }
    const amountMicro = Math.round(numericAmount * 1_000_000);
    if (!Number.isSafeInteger(amountMicro) || amountMicro <= 0) {
      return Response.json({ error: 'Montant invalide.' }, { status: 400 });
    }
    const minMicro = cryptoMinWithdrawalMicro(currency);
    if (amountMicro < minMicro) {
      return Response.json(
        {
          error: currency === 'USD'
            ? 'Le retrait minimum est de 1 USD.'
            : `Le retrait minimum est de 0,001 ${currency}.`,
        },
        { status: 400 },
      );
    }

    const settings = await getWalletSettings();
    const feeMicro = calculateWithdrawalFee(amountMicro, settings.withdrawalFeePercent);
    const netMicro = amountMicro - feeMicro;
    if (netMicro <= 0) {
      return Response.json({ error: 'Le montant est trop faible après déduction des frais.' }, { status: 400 });
    }

    const now = Math.floor(Date.now() / 1000);
    const snapshot = await getFxSnapshot();
    if (!snapshot) {
      return Response.json(
        { error: 'Cours indisponible, réessayez dans un instant.' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const ensured = await ensureCurrencyFunds({
      userId: user.id,
      currency,
      requiredMicro: BigInt(amountMicro),
      snapshot,
      now,
    });
    if (!ensured.ok) {
      return Response.json({ error: ensured.error }, { status: 409 });
    }

    const id = crypto.randomUUID();
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE wallet_holdings SET amount_micro = amount_micro - ?, updated_at = ?
         WHERE user_id = ? AND currency = ? AND amount_micro >= ?`,
      ).bind(amountMicro, now, user.id, currency, amountMicro),
      env.DB.prepare(
        `INSERT INTO wallet_crypto_withdrawals
         (id, user_id, currency, amount_micro, fee_micro, net_micro, network,
          network_id, address, memo, status, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ? WHERE changes() = 1`,
      ).bind(
        id, user.id, currency, amountMicro, feeMicro, netMicro,
        network.label, network.id, address, memo || null, now,
      ),
    ]);
    if (!results[0].meta.changes) {
      return Response.json(
        { error: `Solde ${currency} insuffisant pour ce retrait.` },
        { status: 409 },
      );
    }

    return Response.json({
      request: {
        id, kind: 'withdrawal', amount: numericAmount, amountMicro,
        feeMicro, netMicro, currency, network: network.label, networkId: network.id, address,
        memo: memo || null, operator: 'crypto', status: 'pending', created_at: now,
      },
      balanceReserved: true,
      message: `Retrait ${currency} enregistré. Le montant est réservé et sera envoyé à l’adresse indiquée après vérification.`,
    }, { status: 201 });
  }

  const { amount, operator } = body;
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const accountName = typeof body.accountName === 'string' ? body.accountName.trim() : '';
  if (!isPositiveInteger(amount)) {
    return Response.json({ error: 'Montant invalide.' }, { status: 400 });
  }
  if (!isOperator(operator)) {
    return Response.json({ error: 'Opérateur Mobile Money invalide.' }, { status: 400 });
  }
  if (!validPhone(phone)) {
    return Response.json({ error: 'Numéro Mobile Money invalide.' }, { status: 400 });
  }
  if (accountName.length < 2 || accountName.length > 80) {
    return Response.json({ error: 'Le nom du titulaire doit contenir entre 2 et 80 caractères.' }, { status: 400 });
  }

  const settings = await getWalletSettings();
  if (amount < settings.minWithdrawalAmount) {
    return Response.json({
      error: `Le retrait minimum est de ${settings.minWithdrawalAmount} Ar.`,
    }, { status: 400 });
  }
  const fee = calculateWithdrawalFee(amount, settings.withdrawalFeePercent);
  const netAmount = amount - fee;
  if (netAmount <= 0) {
    return Response.json({ error: 'Le montant est trop faible après déduction des frais.' }, { status: 400 });
  }

  const now = Math.floor(Date.now() / 1000);
  const snapshot = await getFxSnapshot();
  if (!snapshot) {
    return Response.json(
      { error: 'Cours indisponible, réessayez dans un instant.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const ensured = await ensureCurrencyFunds({
    userId: user.id,
    currency: 'MGA',
    requiredMicro: BigInt(amount) * BigInt(1_000_000),
    snapshot,
    now,
  });
  if (!ensured.ok) {
    return Response.json({ error: ensured.error }, { status: 409 });
  }

  const id = crypto.randomUUID();
  const ledgerId = crypto.randomUUID();
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE wallet_accounts SET balance = balance - ?, updated_at = ?
       WHERE user_id = ? AND balance >= ?`,
    ).bind(amount, now, user.id, amount),
    env.DB.prepare(
      `INSERT INTO wallet_requests
       (id, user_id, kind, amount, fee, net_amount, operator, phone, account_name, status, created_at, currency, amount_micro)
       SELECT ?, ?, 'withdrawal', ?, ?, ?, ?, ?, ?, 'pending', ?, 'MGA', ? WHERE changes() = 1`,
    ).bind(id, user.id, amount, fee, netAmount, operator, phone, accountName, now, amount * 1_000_000),
    env.DB.prepare(
      `INSERT INTO wallet_ledger
       (id, user_id, request_id, entry_type, direction, amount, created_at)
       SELECT ?, ?, ?, 'withdrawal_hold', 'out', ?, ? WHERE changes() = 1`,
    ).bind(ledgerId, user.id, id, amount, now),
  ]);
  if (!results[0].meta.changes) {
    return Response.json({ error: 'Solde insuffisant pour ce retrait.' }, { status: 409 });
  }

  return Response.json({
    request: {
      id, kind: 'withdrawal', amount, fee, net_amount: netAmount,
      operator, phone, account_name: accountName, status: 'pending', created_at: now,
    },
    balanceReserved: true,
    message: 'Demande enregistrée. Le paiement sera effectué après vérification manuelle.',
  }, { status: 201 });
}
