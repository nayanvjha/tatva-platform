-- Design Studio Phase 1 (TATVA-DOCS/28-DESIGN-STUDIO doc 09). Idempotent; runs in every environment. No
-- personal data, no secrets. Numbered 018 because 017 is held by the unmerged `ai-design-slice` branch.
-- `features.studio`: off until the founder turns it on (DS-05). Not `features.design_studio`, which belongs
-- to the AI design slice.
INSERT INTO settings (key, value, description) VALUES
  ('features.studio', '{"enabled":false}',
   'Design Studio Phase 1 (28-DESIGN-STUDIO): the Studio entry, feed and design detail; off until the founder turns it on'),
  ('studio.feed', '{"page_size":20,"related_limit":6}',
   'Design Studio Phase 1: feed page size and the "More in this category" count on a design')
ON CONFLICT (key) DO NOTHING;

-- Studio buckets, the same values as the Ideas buckets they sit beside (seed 010): guests 60 per minute per
-- IP, members 300 per minute on the feed and 120 per minute on a design.
UPDATE settings
   SET value = value || '{"studio_guest_per_ip_min":60,"studio_member_per_min":300,"studio_detail_per_min":120}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'studio_guest_per_ip_min');

-- Studio categories (doc 07 section 4): how Indian homeowners phrase a need. The set and its wording are
-- PROPOSED until the founder confirms them (DS-08); they are active so the slice can be walked on staging.
-- The descriptors are Tatva-written one-line descriptions.
INSERT INTO studio_categories (slug, name, descriptor, room_types, status, sort_order) VALUES
  ('living-rooms',     'Living rooms',
   'Sitting rooms and family spaces, from compact flats to large homes.', '{living}', 'active', 10),
  ('bedrooms',         'Bedrooms',
   'Calm bedrooms for adults and children, with storage that fits.', '{bedroom,master_bedroom,kids_bedroom}', 'active', 20),
  ('modular-kitchens', 'Modular kitchens',
   'Kitchens planned for Indian cooking, with shutters, counters and storage.', '{kitchen}', 'active', 30),
  ('pooja-corners',    'Pooja corners',
   'Pooja rooms, units and corners, from a niche in the living room to a full room.', '{pooja}', 'active', 40),
  ('wardrobes',        'Wardrobes and storage',
   'Wardrobes, lofts and built-in storage.', '{bedroom,master_bedroom,kids_bedroom,utility}', 'active', 50),
  ('bathrooms',        'Bathrooms',
   'Bathrooms and powder rooms, wet and dry areas.', '{bathroom}', 'active', 60),
  ('balconies',        'Balconies and terraces',
   'Balconies, terraces and sit-outs with plants and seating.', '{balcony}', 'active', 70),
  ('dining',           'Dining',
   'Dining areas, crockery units and breakfast counters.', '{dining}', 'active', 80),
  ('study-and-work',   'Study and work',
   'Study corners and home offices.', '{study}', 'active', 90),
  ('small-homes',      'Small homes',
   'Ideas that make the most of compact flats.', '{}', 'active', 100)
ON CONFLICT (slug) DO NOTHING;
