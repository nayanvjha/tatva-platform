-- Design Studio community, Phase 1 skeleton (29-KNOWLEDGE-BASE/03_DESIGN_STUDIO/COMMUNITY, run order
-- step 11; D-TC-30). Idempotent; runs in every environment. No personal data, no secrets. Numbered 022
-- because 021 is reserved by Track B's TB-3. All three switches start off and stay off until the founder
-- turns them on; `GET /community/status` reads them (never `GET /app/flags`, DS-05).
INSERT INTO settings (key, value, description) VALUES
  ('features.community', '{"enabled":false}',
   'Design Studio community: member posts, likes, comments, follows and profiles; off until the founder turns it on'),
  ('features.studio_foryou', '{"enabled":false}',
   'Design Studio community: the opt-in "For you" view; off until OD-07 (may saves and likes rank the feed) is decided'),
  ('features.studio_web', '{"enabled":false}',
   'Design Studio community: public web Studio pages; off until OD-12 (domain) and MVP-D-112 are revisited')
ON CONFLICT (key) DO NOTHING;
