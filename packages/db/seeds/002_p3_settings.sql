-- Settings added in P3 (identity). Idempotent; runs in every environment. No personal data, no secrets.
INSERT INTO settings (key, value, description) VALUES
  ('consent.essential_purposes', '["account","terms_acceptance"]',
   'REQ-CNS-006: withdrawing one of these routes the person to A-20 (the account cannot run without it). The list is [MISSING] (counsel); these are the placeholder notices'' own core purposes [PROPOSED]'),
  ('app.versions', '{"min_supported":{"android":null,"ios":null},"latest":{"android":null,"ios":null}}',
   'MVP-D-118 [PROPOSED]: per-platform minimum and latest app versions for A-16; null means no gate')
ON CONFLICT (key) DO NOTHING;
