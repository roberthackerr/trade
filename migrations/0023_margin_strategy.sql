-- Replace MFT with Margin and store the AI-recommended Margin leverage.
--
-- Spot positions are strictly 1x cash (no leverage). Margin positions are
-- leveraged (2x..maxLeverage) and may be open-ended (expires_at NULL) or
-- temporary (expires_at set). Existing MFT rows become Margin, and the admin
-- MFT duration list is moved to the Margin setting without losing its value.

UPDATE wallet_trades SET strategy = 'margin' WHERE strategy = 'mft';
UPDATE demo_trades SET strategy = 'margin' WHERE strategy = 'mft';
UPDATE wallet_leverage_positions
SET strategy = 'margin'
WHERE strategy = 'mft' OR leverage > 1;

UPDATE wallet_ai_predictions SET strategy = 'margin' WHERE strategy = 'mft';

ALTER TABLE wallet_ai_predictions ADD COLUMN recommended_leverage INTEGER;

INSERT OR IGNORE INTO platform_settings (key, value)
SELECT 'margin_durations', value
FROM platform_settings
WHERE key = 'mft_durations';

DELETE FROM platform_settings WHERE key = 'mft_durations';
