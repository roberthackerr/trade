-- Admin trading controls: global + per-pair minimum order and disabled pairs.

INSERT OR IGNORE INTO platform_settings (key, value) VALUES
  ('min_trade_mga', '1000'),
  ('min_base_micro', '1000'),
  ('disabled_pairs', ''),
  ('pair_min_mga', '{}');
