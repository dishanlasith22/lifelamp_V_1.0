-- 0021: Claude models for writing articles (admin decision, Dec 2026).
-- Prices are Anthropic's first-party API rates (USD per million tokens, prompts up to 100K tokens).
-- Existing rows are left alone so an admin's own price edits are never overwritten.
insert into ai_model_pricing (model, input_usd_per_million, output_usd_per_million)
values
  ('claude-haiku-5-5', 0.10, 0.50),
  ('claude-sonnet-5-5', 2.00, 10.00)
on conflict (model) do nothing;
