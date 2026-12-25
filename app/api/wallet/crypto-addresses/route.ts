import { env } from 'cloudflare:workers';
import { requireWalletUser, hasSameOrigin } from '@/app/lib/wallet-auth';
import {
  cryptoNetworkById,
  cryptoNetworksFor,
  detectCryptoNetworks,
  isCryptoWalletCode,
  isValidCryptoAddressForNetwork,
  type CryptoSavedAddress,
  type CryptoWalletCode,
} from '@/app/lib/wallet';

/**
 * Saved crypto withdrawal addresses (address book). Each row is one
 * destination the user already uses, for example their Trust Wallet receive
 * address for a given asset/network, so later withdrawals only need a tap.
 */

function toAddress(row: {
  id: string;
  label: string;
  currency: string;
  network: string;
  network_id: string;
  address: string;
  memo: string | null;
  created_at: number;
}): CryptoSavedAddress {
  return {
    id: row.id,
    label: row.label,
    currency: row.currency,
    network: row.network,
    network_id: row.network_id,
    address: row.address,
    memo: row.memo,
    created_at: row.created_at,
  };
}

export async function GET(request: Request) {
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rows = await env.DB.prepare(
    `SELECT id, label, currency, network, network_id, address, memo, created_at
     FROM wallet_crypto_addresses WHERE user_id = ?
     ORDER BY created_at DESC LIMIT 50`,
  ).bind(user.id).all<{
    id: string;
    label: string;
    currency: string;
    network: string;
    network_id: string;
    address: string;
    memo: string | null;
    created_at: number;
  }>();

  return Response.json(
    { addresses: (rows.results ?? []).map(toAddress) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  let body: {
    label?: unknown;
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

  const currencyRaw =
    typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
  if (!isCryptoWalletCode(currencyRaw)) {
    return Response.json({ error: 'Actif crypto invalide.' }, { status: 400 });
  }
  const currency: CryptoWalletCode = currencyRaw;
  const address = typeof body.address === 'string' ? body.address.trim() : '';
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
  const labelRaw = typeof body.label === 'string' ? body.label.trim() : '';
  if (labelRaw.length > 40) {
    return Response.json({ error: 'Le nom de l’adresse ne peut pas dépasser 40 caractères.' }, { status: 400 });
  }
  const label = labelRaw || `${currency} · ${network.label}`;

  const existing = await env.DB.prepare(
    `SELECT id, label, currency, network, network_id, address, memo, created_at
     FROM wallet_crypto_addresses
     WHERE user_id = ? AND currency = ? AND network_id = ? AND address = ? LIMIT 1`,
  ).bind(user.id, currency, network.id, address).first<{
    id: string;
    label: string;
    currency: string;
    network: string;
    network_id: string;
    address: string;
    memo: string | null;
    created_at: number;
  }>();
  if (existing) {
    return Response.json({ address: toAddress(existing) }, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO wallet_crypto_addresses
     (id, user_id, label, currency, network, network_id, address, memo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, user.id, label, currency, network.label, network.id, address, memo || null, now).run();

  return Response.json({
    address: {
      id,
      label,
      currency,
      network: network.label,
      network_id: network.id,
      address,
      memo: memo || null,
      created_at: now,
    },
  }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const id = new URL(request.url).searchParams.get('id') ?? '';
  if (!id || id.length > 64) {
    return Response.json({ error: 'Adresse introuvable.' }, { status: 400 });
  }
  const result = await env.DB.prepare(
    'DELETE FROM wallet_crypto_addresses WHERE id = ? AND user_id = ?',
  ).bind(id, user.id).run();
  if (!result.meta.changes) {
    return Response.json({ error: 'Adresse introuvable.' }, { status: 404 });
  }
  return Response.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
}
