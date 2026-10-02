-- Seed for batch M3 (07 v1.1 §8.3, §8.4). Idempotent; runs in every environment. No personal data.
-- 16 F1 categories (MVP-D-008): 15 active with published_at so discovery works on day one; Furniture
-- inactive and unpublished until the founder defines it (MVP-D-062). Services per category are [MISSING]
-- (07 G-08): none are seeded; ops add them on ADM-14 without a deploy (D-P4-02).
INSERT INTO categories (slug, name, sort_order, status, requires_registration, target_count, published_at) VALUES
  ('interior-designers', 'Interior Designer', 1, 'active', NULL, 500, now()),
  ('contractors', 'Contractor', 2, 'active', NULL, 500, now()),
  ('carpenters', 'Carpenter', 3, 'active', NULL, 500, now()),
  ('architects', 'Architect', 4, 'active', 'coa', 500, now()),
  ('electricians', 'Electrician', 5, 'active', NULL, 400, now()),
  ('furniture', 'Furniture', 6, 'inactive', NULL, 400, NULL),
  ('plumbers', 'Plumber', 7, 'active', NULL, 350, now()),
  ('painters', 'Painter', 8, 'active', NULL, 300, now()),
  ('modular', 'Modular', 9, 'active', NULL, 250, now()),
  ('lighting', 'Lighting', 10, 'active', NULL, 250, now()),
  ('flooring', 'Flooring', 11, 'active', NULL, 250, now()),
  ('false-ceiling', 'False Ceiling', 12, 'active', NULL, 200, now()),
  ('civil-site', 'Civil/Site', 13, 'active', NULL, 200, now()),
  ('marble-stone', 'Marble/Stone', 14, 'active', NULL, 100, now()),
  ('home-automation', 'Home Automation', 15, 'active', NULL, 100, now()),
  ('other-specialists', 'Other Specialist', 16, 'active', NULL, 100, now())
ON CONFLICT (slug) DO NOTHING;

-- The 26 Gurugram localities from tatva-website directory.json; pincodes are [MISSING] there, seeded NULL.
INSERT INTO localities (city_slug, slug, name, zone, sort_order) VALUES
  ('gurugram', 'dlf-phase-1', 'DLF Phase 1', 'Old Gurugram and DLF', 1),
  ('gurugram', 'dlf-phase-2', 'DLF Phase 2', 'Old Gurugram and DLF', 2),
  ('gurugram', 'dlf-phase-3', 'DLF Phase 3', 'Old Gurugram and DLF', 3),
  ('gurugram', 'dlf-phase-4', 'DLF Phase 4', 'Old Gurugram and DLF', 4),
  ('gurugram', 'dlf-phase-5', 'DLF Phase 5', 'Golf Course Road', 5),
  ('gurugram', 'golf-course-road', 'Golf Course Road', 'Golf Course Road', 6),
  ('gurugram', 'golf-course-extension', 'Golf Course Extension Road', 'Golf Course Road', 7),
  ('gurugram', 'sushant-lok', 'Sushant Lok', 'Old Gurugram and DLF', 8),
  ('gurugram', 'south-city', 'South City', 'Old Gurugram and DLF', 9),
  ('gurugram', 'sector-43', 'Sector 43', 'Golf Course Road', 10),
  ('gurugram', 'sector-45', 'Sector 45', 'Sohna Road belt', 11),
  ('gurugram', 'sector-49', 'Sector 49', 'Sohna Road belt', 12),
  ('gurugram', 'sector-50', 'Sector 50', 'Sohna Road belt', 13),
  ('gurugram', 'sector-54', 'Sector 54', 'Golf Course Road', 14),
  ('gurugram', 'sector-56', 'Sector 56', 'Golf Course Road', 15),
  ('gurugram', 'sector-57', 'Sector 57', 'Golf Course Road', 16),
  ('gurugram', 'sector-65', 'Sector 65', 'Golf Course Extension', 17),
  ('gurugram', 'sector-66', 'Sector 66', 'Golf Course Extension', 18),
  ('gurugram', 'sector-70', 'Sector 70', 'Southern Peripheral Road', 19),
  ('gurugram', 'sohna-road', 'Sohna Road', 'Sohna Road belt', 20),
  ('gurugram', 'palam-vihar', 'Palam Vihar', 'Old Gurugram and DLF', 21),
  ('gurugram', 'sector-82', 'Sector 82', 'New Gurugram', 22),
  ('gurugram', 'sector-84', 'Sector 84', 'New Gurugram', 23),
  ('gurugram', 'sector-92', 'Sector 92', 'New Gurugram', 24),
  ('gurugram', 'dwarka-expressway', 'Dwarka Expressway', 'New Gurugram', 25),
  ('gurugram', 'nirvana-country', 'Nirvana Country', 'Sohna Road belt', 26)
ON CONFLICT (city_slug, slug) DO NOTHING;
