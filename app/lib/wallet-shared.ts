/**
 * Client-safe wallet primitives.
 *
 * This module must stay free of server-only imports (for example
 * `cloudflare:workers`) because client components import it directly.
 */

export const OPERATORS = ['mvola', 'orange_money', 'airtel'] as const;
export type MobileMoneyOperator = (typeof OPERATORS)[number];

export const OPERATOR_LABELS: Record<MobileMoneyOperator, string> = {
  mvola: 'MVola',
  orange_money: 'Orange Money',
  airtel: 'Airtel Money',
};

/**
 * Assets accepted for crypto deposits and withdrawals. USD is the
 * stablecoin leg and uses the same TRC-20 deposit address/network.
 */
export const CRYPTO_CODES = [
  'USD',
  'BTC',
  'ETH',
  'SOL',
  'XRP',
  'ADA',
  'DOGE',
  'LTC',
  'LINK',
] as const;
export type CryptoWalletCode = (typeof CRYPTO_CODES)[number];

export type CryptoNetworkId =
  | 'trc20'
  | 'erc20'
  | 'bep20'
  | 'bitcoin'
  | 'solana'
  | 'xrp'
  | 'cardano'
  | 'dogecoin'
  | 'litecoin';

export type CryptoNetworkMeta = {
  id: CryptoNetworkId;
  /** Human-readable network shown next to the address. */
  label: string;
  /** Label of the memo/tag field, or null when the chain has none. */
  memoLabel: string | null;
  /** Whether the memo/tag is mandatory (for example XRP destination tag). */
  requiresMemo: boolean;
  addressPattern: RegExp;
  /** Explorer base URL to which a transaction hash is appended. */
  explorerTxBase?: string;
};

const EVM_ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

const TRC20_NETWORK: CryptoNetworkMeta = {
  id: 'trc20',
  label: 'TRC-20 (Tron)',
  memoLabel: null,
  requiresMemo: false,
  addressPattern: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
  explorerTxBase: 'https://tronscan.org/#/transaction/',
};

const ERC20_NETWORK: CryptoNetworkMeta = {
  id: 'erc20',
  label: 'ERC-20 (Ethereum)',
  memoLabel: null,
  requiresMemo: false,
  addressPattern: EVM_ADDRESS_PATTERN,
  explorerTxBase: 'https://etherscan.io/tx/',
};

const BEP20_NETWORK: CryptoNetworkMeta = {
  id: 'bep20',
  label: 'BEP-20 (BNB Smart Chain)',
  memoLabel: null,
  requiresMemo: false,
  addressPattern: EVM_ADDRESS_PATTERN,
  explorerTxBase: 'https://bscscan.com/tx/',
};

/**
 * Networks accepted per asset. The seller wallet is Trust Wallet, so the
 * stablecoin (USD) and EVM assets can be received/sent on Tron, Ethereum or
 * BNB Smart Chain; every other asset uses its native network. The first
 * network of each list is the legacy default used when no network is sent.
 * The admin configures one deposit address per asset + network.
 */
export const CRYPTO_ASSET_NETWORKS: Record<CryptoWalletCode, CryptoNetworkMeta[]> = {
  USD: [TRC20_NETWORK, BEP20_NETWORK, ERC20_NETWORK],
  BTC: [
    {
      id: 'bitcoin',
      label: 'Bitcoin',
      memoLabel: null,
      requiresMemo: false,
      addressPattern: /^(bc1[a-z0-9]{25,62}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/,
      explorerTxBase: 'https://blockstream.info/tx/',
    },
  ],
  ETH: [ERC20_NETWORK, BEP20_NETWORK],
  SOL: [
    {
      id: 'solana',
      label: 'Solana',
      memoLabel: null,
      requiresMemo: false,
      addressPattern: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
      explorerTxBase: 'https://solscan.io/tx/',
    },
  ],
  XRP: [
    {
      id: 'xrp',
      label: 'XRP Ledger',
      memoLabel: 'Destination tag',
      requiresMemo: true,
      addressPattern: /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/,
      explorerTxBase: 'https://xrpscan.com/tx/',
    },
  ],
  ADA: [
    {
      id: 'cardano',
      label: 'Cardano',
      memoLabel: null,
      requiresMemo: false,
      addressPattern: /^(addr1[a-z0-9]{20,100}|Ae2[a-zA-Z0-9]{50,110}|DdzFF[a-zA-Z0-9]{50,110})$/,
      explorerTxBase: 'https://explorer.cardano.org/en/transaction?id=',
    },
  ],
  DOGE: [
    {
      id: 'dogecoin',
      label: 'Dogecoin',
      memoLabel: null,
      requiresMemo: false,
      addressPattern: /^[DA9][1-9A-HJ-NP-Za-km-z]{33}$/,
      explorerTxBase: 'https://dogechain.info/tx/',
    },
  ],
  LTC: [
    {
      id: 'litecoin',
      label: 'Litecoin',
      memoLabel: null,
      requiresMemo: false,
      addressPattern: /^(ltc1[a-z0-9]{25,62}|[LM3][1-9A-HJ-NP-Za-km-z]{26,33})$/,
      explorerTxBase: 'https://blockchair.com/litecoin/transaction/',
    },
  ],
  LINK: [ERC20_NETWORK, BEP20_NETWORK],
};

/** Legacy view: the default (first) network of each asset. */
export const CRYPTO_NETWORKS: Record<CryptoWalletCode, CryptoNetworkMeta> =
  Object.fromEntries(
    CRYPTO_CODES.map((code) => [code, CRYPTO_ASSET_NETWORKS[code][0]]),
  ) as Record<CryptoWalletCode, CryptoNetworkMeta>;

export function cryptoNetworksFor(code: CryptoWalletCode): CryptoNetworkMeta[] {
  return CRYPTO_ASSET_NETWORKS[code];
}

export function cryptoDefaultNetwork(code: CryptoWalletCode): CryptoNetworkMeta {
  return CRYPTO_ASSET_NETWORKS[code][0];
}

export function cryptoNetworkById(
  code: CryptoWalletCode,
  id: unknown,
): CryptoNetworkMeta | null {
  if (typeof id !== 'string' || !id.trim()) return null;
  const wanted = id.trim().toLowerCase();
  return CRYPTO_ASSET_NETWORKS[code].find((network) => network.id === wanted) ?? null;
}

export function cryptoNetworkByLabel(
  code: CryptoWalletCode,
  label: string | null | undefined,
): CryptoNetworkMeta | null {
  if (!label) return null;
  return (
    cryptoNetworkById(code, label) ??
    CRYPTO_ASSET_NETWORKS[code].find((network) => network.label === label) ??
    null
  );
}

/** Networks of this asset whose address format matches the given address. */
export function detectCryptoNetworks(
  code: CryptoWalletCode,
  address: string,
): CryptoNetworkMeta[] {
  const value = address.trim();
  if (!value) return [];
  return CRYPTO_ASSET_NETWORKS[code].filter((network) =>
    network.addressPattern.test(value),
  );
}

export function explorerTxUrl(
  networkLabelOrId: string | null | undefined,
  txHash: string | null | undefined,
): string | null {
  const hash = (txHash ?? '').trim();
  if (!networkLabelOrId || hash.length < 6) return null;
  for (const code of CRYPTO_CODES) {
    const meta = cryptoNetworkByLabel(code, networkLabelOrId);
    if (meta?.explorerTxBase) return `${meta.explorerTxBase}${hash}`;
  }
  return null;
}

export function isCryptoWalletCode(value: unknown): value is CryptoWalletCode {
  return typeof value === 'string' && (CRYPTO_CODES as readonly string[]).includes(value);
}

export function cryptoDepositNetworkConfig(
  code: CryptoWalletCode,
  config: CryptoDepositConfig | undefined,
  network: CryptoNetworkMeta,
): CryptoDepositNetworkConfig {
  const entry = config?.networks?.[network.id];
  if (entry) return entry;
  if (network.id === cryptoDefaultNetwork(code).id) {
    return { address: config?.address ?? '', memo: config?.memo ?? '' };
  }
  return { address: '', memo: '' };
}

export function isValidCryptoAddress(code: CryptoWalletCode, address: string): boolean {
  return isValidCryptoAddressForNetwork(cryptoDefaultNetwork(code), address);
}

export function isValidCryptoAddressForNetwork(
  network: CryptoNetworkMeta,
  address: string,
): boolean {
  return network.addressPattern.test(address.trim());
}

/** Technical minimum: 1 USD stablecoin, 0.001 unit for other crypto. */
export function cryptoMinWithdrawalMicro(code: CryptoWalletCode): number {
  return code === 'USD' ? 1_000_000 : 1_000;
}

export function cryptoDecimals(code: CryptoWalletCode): number {
  if (code === 'USD') return 2;
  if (code === 'BTC' || code === 'ETH' || code === 'LTC' || code === 'LINK') return 6;
  return 4;
}

export type CryptoDepositNetworkConfig = {
  address: string;
  memo: string;
};

export type CryptoDepositConfig = {
  /** Address/memo of the default network (legacy settings keys). */
  address: string;
  memo: string;
  /** Deposit address per network id (for example `bep20`). */
  networks: Record<string, CryptoDepositNetworkConfig>;
};

export type CryptoSavedAddress = {
  id: string;
  label: string;
  currency: string;
  network: string;
  network_id: string;
  address: string;
  memo: string | null;
  created_at: number;
};

export type WalletSettings = {
  minDepositAmount: number;
  maxDepositAmount: number;
  minWithdrawalAmount: number;
  withdrawalFeePercent: number;
  merchants: Record<MobileMoneyOperator, { number: string; name: string }>;
  cryptoDeposits: Record<CryptoWalletCode, CryptoDepositConfig>;
};

export function isOperator(value: unknown): value is MobileMoneyOperator {
  return typeof value === 'string' && OPERATORS.includes(value as MobileMoneyOperator);
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function calculateWithdrawalFee(amount: number, feePercent: number) {
  if (!Number.isSafeInteger(amount) || amount < 0 ||
      !Number.isSafeInteger(feePercent) || feePercent < 0 || feePercent > 100) {
    throw new Error('Invalid withdrawal fee input');
  }
  return Number(
    (BigInt(amount) * BigInt(feePercent) + BigInt(99)) / BigInt(100),
  );
}

export function validPhone(value: unknown): value is string {
  return typeof value === 'string' && /^\+?[0-9][0-9 ]{6,17}$/.test(value.trim());
}

export function settingKey(operator: MobileMoneyOperator, property: 'number' | 'name') {
  const suffix = property === 'number' ? 'number' : 'name';
  return `merchant_${operator}_${suffix}`;
}
