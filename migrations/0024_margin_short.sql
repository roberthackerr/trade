-- Margin short positions and fixed-expiry duration rules.
--
-- Margin positions can now be Long (buy) or Short (sell without owning the
-- asset). Margin no longer offers open-ended holding; the default 15s validity
-- is added to the allowed Margin durations when missing.

ALTER TABLE wallet_leverage_positions
ADD COLUMN side TEXT NOT NULL DEFAULT 'long';

UPDATE platform_settings
SET value = '15,' || value
WHERE key = 'margin_durations'
  AND value <> ''
  AND value NOT LIKE '15,%'
  AND value NOT LIKE '%,15,%'
  AND value NOT LIKE '%,15';
