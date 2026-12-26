-- Attribute executions to their initiator (manual user order or automated bot
-- order) and flag internal funding/settlement conversion legs. The bot stats
-- endpoint only counts and computes P&L on bot-attributed rows.

ALTER TABLE wallet_trades ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE demo_trades ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE wallet_leverage_positions ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';

ALTER TABLE wallet_trades ADD COLUMN is_internal INTEGER NOT NULL DEFAULT 0;
ALTER TABLE demo_trades ADD COLUMN is_internal INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS wallet_trades_user_source_idx
  ON wallet_trades(user_id, source, created_at);

CREATE INDEX IF NOT EXISTS demo_trades_user_source_idx
  ON demo_trades(user_id, source, created_at);

CREATE INDEX IF NOT EXISTS wallet_leverage_positions_user_source_idx
  ON wallet_leverage_positions(user_id, demo, source);
