-- Settings added in P6 (portfolio). Idempotent; runs in every environment. No personal data, no secrets.
-- `limits.portfolio` and `limits.professional` were seeded in 001 and are read as they are.
INSERT INTO settings (key, value, description) VALUES
  ('features.portfolio', '{"pairing":false}',
   'P6-Q1, D-P6-03: before and after pairing stays off; any pair input answers 422 PAIR_INVALID pairing_not_available')
ON CONFLICT (key) DO NOTHING;
