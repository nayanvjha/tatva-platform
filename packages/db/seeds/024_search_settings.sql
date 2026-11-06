-- Search aids and facets (Track C Part 4, TC-4b; D-TC-65, D-TC-66, D-TC-67, D-TC-69, D-TC-73). Idempotent;
-- runs in every environment; no personal data, no secrets. Numbered 024 as reserved (RESERVATIONS.md).
-- Every number below is PROPOSED for the founder to review; none is measured.
INSERT INTO settings (key, value, description) VALUES
  ('features.studio_facets', '{"enabled":false}',
   'Studio search: material and colour facets (GET /studio/facets answers 404 while off)'),
  ('studio.search', '{"suggest_limit":8,"popular_limit":12,"popular_window_days":30,"min_count":5,"related_limit":8}',
   'Studio search aids: suggestion rows, popular chips, the 30-day window, the privacy floor, related chips [PROPOSED]'),
  ('studio.search.popular', '{"generated_at":null,"chips":[]}',
   'Popular Studio search chips, written by J-37 nightly; chip keys only, counts rounded down to 10, never text'),
  ('studio.facets', '{"material_words":false,"colour_derived":true,"colour_min_share":0.25}',
   'Facets: interim material word list (founder yes needed, TC4-Q1), measured colour families and their minimum share [PROPOSED]')
ON CONFLICT (key) DO NOTHING;
UPDATE settings SET value = value || '{"studio_suggest_member_per_min":240}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'studio_suggest_member_per_min');
UPDATE settings SET value = value || '{"studio_suggest_guest_per_ip_min":120}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'studio_suggest_guest_per_ip_min');
