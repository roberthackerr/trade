import { env } from 'cloudflare:workers';
import { hasSameOrigin, requireAdmin } from '@/app/lib/wallet-auth';
import {
  CRYPTO_CODES,
  cryptoDefaultNetwork,
  cryptoNetworksFor,
  getWalletSettings,
  isCryptoWalletCode,
  isOperator,
  isValidCryptoAddressForNetwork,
  settingKey,
  validPhone,
  type CryptoNetworkMeta,
} from '@/app/lib/wallet';

export async function GET(request: Request) {
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;
  return Response.json({ settings: await getWalletSettings() }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function PATCH(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const authorized = await requireAdmin(request);
  if (authorized instanceof Response) return authorized;

  let body: {
    minDepositAmount?: unknown;
    maxDepositAmount?: unknown;
    minWithdrawalAmount?: unknown;
    withdrawalFeePercent?: unknown;
    merchants?: unknown;
    cryptoDeposits?: unknown;
  };
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const updates: Array<[string, string]> = [];
  const addInteger = (input: unknown, key: string, label: string, allowZero = false) => {
    if (input === undefined) return null;
    if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < (allowZero ? 0 : 1)) {
      return `${label} invalide.`;
    }
    updates.push([key, String(input)]);
    return null;
  };
  const errors = [
    addInteger(body.minDepositAmount, 'min_deposit_amount', 'Dépôt minimum'),
    addInteger(body.maxDepositAmount, 'max_deposit_amount', 'Dépôt maximum'),
    addInteger(body.minWithdrawalAmount, 'min_withdrawal_amount', 'Retrait minimum'),
    addInteger(body.withdrawalFeePercent, 'withdrawal_fee_percent', 'Frais de retrait', true),
  ].filter((error): error is string => error !== null);
  if (typeof body.withdrawalFeePercent === 'number' && body.withdrawalFeePercent > 20) {
    errors.push('Les frais de retrait ne peuvent pas dépasser 20 %.');
  }

  const current = await getWalletSettings();
  const minDeposit = typeof body.minDepositAmount === 'number' ? body.minDepositAmount : current.minDepositAmount;
  const maxDeposit = typeof body.maxDepositAmount === 'number' ? body.maxDepositAmount : current.maxDepositAmount;
  if (minDeposit > maxDeposit) errors.push('Le dépôt minimum ne peut pas dépasser le dépôt maximum.');

  if (body.merchants !== undefined) {
    if (!body.merchants || typeof body.merchants !== 'object' || Array.isArray(body.merchants)) {
      errors.push('Configuration Mobile Money invalide.');
    } else {
      const merchants = body.merchants as Record<string, unknown>;
      for (const operator of ['mvola', 'orange_money', 'airtel'] as const) {
        const entry = merchants[operator];
        if (entry === undefined) continue;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`Configuration ${operator} invalide.`);
          continue;
        }
        const values = entry as Record<string, unknown>;
        if (values.number !== undefined) {
          if (typeof values.number !== 'string' || (values.number !== '' && !validPhone(values.number))) {
            errors.push(`Numéro ${operator} invalide.`);
          } else {
            updates.push([settingKey(operator, 'number'), values.number.trim()]);
          }
        }
        if (values.name !== undefined) {
          if (typeof values.name !== 'string' || values.name.trim().length > 80) {
            errors.push(`Nom marchand ${operator} invalide.`);
          } else {
            updates.push([settingKey(operator, 'name'), values.name.trim()]);
          }
        }
      }
      for (const key of Object.keys(merchants)) {
        if (!isOperator(key)) errors.push(`Opérateur inconnu : ${key}.`);
      }
    }
  }
  if (body.cryptoDeposits !== undefined) {
    if (!body.cryptoDeposits || typeof body.cryptoDeposits !== 'object' || Array.isArray(body.cryptoDeposits)) {
      errors.push('Configuration crypto invalide.');
    } else {
      const cryptoDeposits = body.cryptoDeposits as Record<string, unknown>;
      const applyNetworkConfig = (
        code: (typeof CRYPTO_CODES)[number],
        network: CryptoNetworkMeta,
        raw: unknown,
      ) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          errors.push(`Configuration ${code} / ${network.label} invalide.`);
          return;
        }
        const values = raw as Record<string, unknown>;
        const suffix = network.id.toUpperCase();
        if (values.address !== undefined) {
          if (typeof values.address !== 'string' || values.address.trim().length > 200) {
            errors.push(`Adresse de dépôt ${code} invalide pour ${network.label}.`);
          } else {
            const address = values.address.trim();
            if (address && !isValidCryptoAddressForNetwork(network, address)) {
              errors.push(`Adresse de dépôt ${code} invalide pour ${network.label}.`);
            } else {
              updates.push([`crypto_deposit_address_${code}_${suffix}`, address]);
              if (network.id === cryptoDefaultNetwork(code).id) {
                updates.push([`crypto_deposit_address_${code}`, address]);
              }
            }
          }
        }
        if (values.memo !== undefined) {
          if (typeof values.memo !== 'string' || values.memo.trim().length > 100) {
            errors.push(`Mémo de dépôt ${code} (${network.label}) invalide.`);
          } else {
            updates.push([`crypto_deposit_memo_${code}_${suffix}`, values.memo.trim()]);
            if (network.id === cryptoDefaultNetwork(code).id) {
              updates.push([`crypto_deposit_memo_${code}`, values.memo.trim()]);
            }
          }
        }
      };

      for (const code of CRYPTO_CODES) {
        const entry = cryptoDeposits[code];
        if (entry === undefined) continue;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          errors.push(`Configuration ${code} invalide.`);
          continue;
        }
        const values = entry as Record<string, unknown>;
        // Legacy payload: address/memo describe the default network.
        if (values.address !== undefined || values.memo !== undefined) {
          applyNetworkConfig(code, cryptoDefaultNetwork(code), {
            address: values.address,
            memo: values.memo,
          });
        }
        if (values.networks !== undefined) {
          if (!values.networks || typeof values.networks !== 'object' || Array.isArray(values.networks)) {
            errors.push(`Configuration réseaux ${code} invalide.`);
          } else {
            const networks = values.networks as Record<string, unknown>;
            for (const network of cryptoNetworksFor(code)) {
              if (networks[network.id] !== undefined) {
                applyNetworkConfig(code, network, networks[network.id]);
              }
            }
            for (const key of Object.keys(networks)) {
              if (!cryptoNetworksFor(code).some((network) => network.id === key)) {
                errors.push(`Réseau inconnu pour ${code} : ${key}.`);
              }
            }
          }
        }
      }
      for (const key of Object.keys(cryptoDeposits)) {
        if (!isCryptoWalletCode(key)) errors.push(`Actif crypto inconnu : ${key}.`);
      }
    }
  }
  if (errors.length) return Response.json({ error: errors[0] }, { status: 400 });

  if (updates.length) {
    await env.DB.batch(updates.map(([key, value]) => env.DB.prepare(
      `INSERT INTO platform_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).bind(key, value)));
  }
  return Response.json({ settings: await getWalletSettings() });
}
