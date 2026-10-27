-- Ideas (MB-4, roadmap A2). Idempotent; runs in every environment. No personal data, no secrets.
-- Five sample styles, all `draft` until the founder approves the list and its wording (Ideas study 12.3,
-- A2 blocker "style list"); the style filter and the P-14 style chips stay hidden while none is active.
-- The descriptors are Tatva-written one-sentence descriptions for the founder to approve (D-MB4-05).
INSERT INTO styles (slug, name, descriptor, status, sort_order, introduced_in) VALUES
  ('warm-modern',   'Warm modern',
   'Clean lines softened with warm woods, textured fabrics and earthy colours.', 'draft', 10, 1),
  ('japandi',       'Japandi',
   'Calm, uncluttered rooms that mix Japanese restraint with Scandinavian light wood and simple forms.', 'draft', 20, 1),
  ('contemporary',  'Contemporary',
   'Current, uncluttered design with neutral colours, smooth surfaces and a few bold pieces.', 'draft', 30, 1),
  ('modern-indian', 'Modern Indian',
   'Modern layouts with Indian craft, materials and colour, such as cane, brass, carved wood and handloom.', 'draft', 40, 1),
  ('minimal',       'Minimal',
   'Only what is needed: plain surfaces, hidden storage and a quiet, limited palette.', 'draft', 50, 1)
ON CONFLICT (slug) DO NOTHING;

-- Ideas settings (prompt 05 section 8.2). `thin_supply_min_per_room` is an ASSUMPTION until real supply exists:
-- the MB-0 count on staging was 0 eligible photos (21/15 OD-01, 26 Oct 2026), so it cannot be set from data.
INSERT INTO settings (key, value, description) VALUES
  ('ideas.feed', '{"page_size":20,"prefetch_screens":2,"thin_supply_min_per_room":6}',
   'MB-4 (prompt 05 section 8.2): feed page size, prefetch distance, thin-supply threshold per room (ASSUMPTION)')
ON CONFLICT (key) DO NOTHING;

-- Ideas buckets (L-IDEAS): guest 60 per minute per IP, member 300 per minute, detail 120 per minute.
UPDATE settings
   SET value = value || '{"ideas_guest_per_ip_min":60,"ideas_member_per_min":300,"ideas_detail_per_min":120}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'ideas_guest_per_ip_min');
