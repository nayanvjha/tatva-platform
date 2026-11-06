-- Ideas feed order keys (Track C Part 14, TC14.3, J-23; D-TC-106, TC14-Q6). Idempotent; runs in every
-- environment; no personal data, no secrets. Numbered 027 as reserved (RESERVATIONS.md). Off everywhere
-- until the founder decides (Phase 15); 300 s is the PROPOSED staleness bound for a newly published photo.
INSERT INTO settings (key, value, description) VALUES
  ('ideas.feed_order', '{"enabled":false,"refresh_seconds":300}',
   'J-23: page the Ideas and Canvas feeds from the materialised order keys (eligibility stays live); refresh_seconds is the most a newly published photo waits to appear [PROPOSED]')
ON CONFLICT (key) DO NOTHING;
