import { env } from 'cloudflare:workers';
import {
  CRYPTO_ASSET_NETWORKS,
  CRYPTO_CODES,
  OPERATORS,
  type CryptoWalletCode,
  type MobileMoneyOperator,
  type WalletSettings,
} from './wallet-shared';

export * from './wallet-shared';

const CRYPTO_SETTING_KEYS = CRYPTO_CODES.flatMap((code) => [
  `crypto_deposit_address_${code}`,
  `crypto_deposit_memo_${code}`,
  ...CRYPTO_ASSET_NETWORKS[code].flatMap((network) => [
    `crypto_deposit_address_${code}_${network.id.toUpperCase()}`,
    `crypto_deposit_memo_${code}_${network.id.toUpperCase()}`,
  ]),
]);

const SETTING_KEYS = [
  'min_deposit_amount',
  'max_deposit_amount',
  'min_withdrawal_amount',
  'withdrawal_fee_percent',
  'merchant_mvola_number',
  'merchant_mvola_name',
  'merchant_orange_money_number',
  'merchant_orange_money_name',
  'merchant_airtel_number',
  'merchant_airtel_name',
  ...CRYPTO_SETTING_KEYS,
] as const;

export async function getWalletSettings(): Promise<WalletSettings> {
  const rows = await env.DB.prepare(
    `SELECT key, value FROM platform_settings WHERE key IN (${SETTING_KEYS.map(() => '?').join(', ')})`,
  ).bind(...SETTING_KEYS).all<{ key: string; value: string }>();
  const values = new Map((rows.results ?? []).map((row) => [row.key, row.value]));
  const numberSetting = (key: string) => {
    const value = Number(values.get(key));
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error(`Invalid wallet setting: ${key}`);
    }
    return value;
  };
  const textSetting = (key: string) => values.get(key) ?? '';
  const minDepositAmount = numberSetting('min_deposit_amount');
  const maxDepositAmount = numberSetting('max_deposit_amount');
  const minWithdrawalAmount = numberSetting('min_withdrawal_amount');
  const withdrawalFeePercent = numberSetting('withdrawal_fee_percent');
  if (minDepositAmount > maxDepositAmount) {
    throw new Error('Invalid wallet settings: minimum deposit exceeds maximum deposit');
  }
  if (withdrawalFeePercent > 20) {
    throw new Error('Invalid wallet setting: withdrawal_fee_percent');
  }

  const merchants = Object.fromEntries(
    OPERATORS.map((operator: MobileMoneyOperator) => [
      operator,
      {
        number: textSetting(`merchant_${operator}_number`),
        name: textSetting(`merchant_${operator}_name`),
      },
    ]),
  ) as WalletSettings['merchants'];

  const cryptoDeposits = Object.fromEntries(
    CRYPTO_CODES.map((code: CryptoWalletCode) => {
      const networks = Object.fromEntries(
        CRYPTO_ASSET_NETWORKS[code].map((network) => {
          const specificAddress = textSetting(
            `crypto_deposit_address_${code}_${network.id.toUpperCase()}`,
          );
          const specificMemo = textSetting(
            `crypto_deposit_memo_${code}_${network.id.toUpperCase()}`,
          );
          const isDefault = CRYPTO_ASSET_NETWORKS[code][0].id === network.id;
          return [
            network.id,
            {
              address: specificAddress || (isDefault ? textSetting(`crypto_deposit_address_${code}`) : ''),
              memo: specificMemo || (isDefault ? textSetting(`crypto_deposit_memo_${code}`) : ''),
            },
          ];
        }),
      );
      const defaultConfig = networks[CRYPTO_ASSET_NETWORKS[code][0].id];
      return [
        code,
        {
          address: defaultConfig?.address ?? '',
          memo: defaultConfig?.memo ?? '',
          networks,
        },
      ];
    }),
  ) as WalletSettings['cryptoDeposits'];

  return {
    minDepositAmount,
    maxDepositAmount,
    minWithdrawalAmount,
    withdrawalFeePercent,
    merchants,
    cryptoDeposits,
  };
}
