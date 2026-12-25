-- 0020: switch the preferred Master AI provider to OpenRouter
-- (model nvidia/nemotron-3.5-super-vl:free, key in OPENROUTER_API_KEY).
-- Other configured providers remain as automatic fallbacks.

INSERT INTO platform_settings (key, value) VALUES ('ai_provider', 'openrouter')
ON CONFLICT(key) DO UPDATE SET value = 'openrouter';
