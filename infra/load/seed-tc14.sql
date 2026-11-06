-- TC14.1 load data (Track C Part 14; D-TC-104). LOCAL ONLY, in a throwaway database, after seed-10k.sql,
-- seed-10k-images.sql, seed-10k-search.sql, seed-studio-find.sql and seed-studio-detail.sql. Never run
-- this against staging or production: it writes fake members, synthetic library designs and opens the
-- rate limits, the OTP limits included.
--
-- a. 500 published library designs over synthetic sources and licences: the five channels the library
--    accepts (REFUSED_CHANNELS leaves out member and ai_generated) and the three content kinds other
--    than ai_concept (D-TC-58), spread over the active Studio categories and rooms. Each file is owned
--    by the library holder (D-TC-52), clean and approved, with display, thumb, w400 and w800 variants
--    and a private original. features.licensed_content is turned on in this database only.
-- b. 200 homeowner load members (fake +91 71000 range, no test number uses it), each with 50
--    studio_hidden rows drawn at random from the eligible set (30 ideas, 20 designs of either kind),
--    interests on every axis at the limit (3 rooms, 3 styles, limits.interests materials and colour
--    families), and one board with 10 saved design photos so the community saved check runs.
-- c. Every Track C switch the routes need (canvas, studio, facets, community, canvas_prefs, boards,
--    licensed_content) and every bucket the runners touch opened, as earlier runs did.
--
-- Every count here is a placeholder for the founder (TC14-Q1), listed in infra/load/README.md.
BEGIN;

-- a. Library designs -------------------------------------------------------------------------------
CREATE TEMP TABLE lib AS
SELECT n,
       gen_random_uuid() AS source_id,
       gen_random_uuid() AS licence_id,
       gen_random_uuid() AS file_id,
       gen_random_uuid() AS design_id,
       (ARRAY['tatva_editorial', 'licensed_provider', 'professional', 'manufacturer',
              'creator_direct'])[1 + n % 5]::content_channel AS channel,
       (ARRAY['editorial', 'product_photo', 'designer_concept'])[1 + (n / 5) % 3] AS content_kind,
       (ARRAY['living','bedroom','kitchen','dining','bathroom','balcony','study','pooja','foyer']::room_type[])[1 + (n * 7) % 9] AS room_type
  FROM generate_series(0, 499) AS n;

INSERT INTO content_sources (id, channel, name)
SELECT source_id, channel, 'Load source ' || n FROM lib;

INSERT INTO content_licences (id, source_id, licence_type, rights_holder, allowed_commercial, allowed_edit,
                              attribution_required, attribution_text, attribution_url, starts_at, review_due_at)
SELECT licence_id, source_id,
       CASE channel WHEN 'tatva_editorial' THEN 'tatva-assignment'
                    WHEN 'licensed_provider' THEN 'written-licence'
                    WHEN 'professional' THEN 'contributor-agreement'
                    WHEN 'manufacturer' THEN 'manufacturer-agreement'
                    ELSE 'creator-agreement' END,
       'Load holder ' || n, true, true, true, 'Photo by load holder ' || n || ' (synthetic)',
       CASE WHEN n % 2 = 0 THEN 'https://example.com/load/' || n END,
       now() - interval '30 days', now() + interval '180 days'
  FROM lib;

INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height, scan_status,
                   moderation_status, exif_stripped, upload_completed_at, source_kind, rights, variants,
                   variants_meta)
SELECT file_id, '7a7e11b0-0000-4000-8000-000000000001', 'library_asset',
       'files/' || file_id || '/original.jpg', 'image/jpeg', 900000, 2400, 1600, 'clean', 'approved', true,
       now(), CASE WHEN channel = 'tatva_editorial' THEN 'tatva_owned' ELSE 'licensed' END,
       jsonb_build_object('licence_id', CASE WHEN channel = 'tatva_editorial' THEN 'tatva-assignment' ELSE 'creator-agreement' END,
                          'licence_record_id', licence_id),
       jsonb_build_object('original', 'files/' || file_id || '/original.jpg',
                          'display', 'files/' || file_id || '/display.jpg',
                          'thumb', 'files/' || file_id || '/thumb.jpg',
                          'w400', 'files/' || file_id || '/w400.webp',
                          'w800', 'files/' || file_id || '/w800.webp'),
       jsonb_build_object('display', jsonb_build_object('w', 2048, 'h', 1365, 'bytes', 300000),
                          'thumb', jsonb_build_object('w', 480, 'h', 320, 'bytes', 30000),
                          'w400', jsonb_build_object('w', 400, 'h', 267, 'bytes', 22000 + (n * 37) % 18000),
                          'w800', jsonb_build_object('w', 800, 'h', 533, 'bytes', 70000 + (n * 53) % 40000))
  FROM lib;

WITH cats AS (
  SELECT id, row_number() OVER (ORDER BY sort_order) - 1 AS k, count(*) OVER () AS total
    FROM studio_categories WHERE status = 'active'
)
INSERT INTO studio_designs (id, source_kind, file_id, category_id, title, summary, attribution, status, published_at)
SELECT l.design_id, 'licensed', l.file_id, c.id, 'Library load design ' || l.n, 'A synthetic library design for the load run',
       jsonb_build_object('creator', 'Load holder ' || l.n, 'licence_id', l.licence_id, 'source_ref', NULL,
                          'consent_ref', NULL, 'label', CASE WHEN l.channel = 'tatva_editorial' THEN 'tatva_editorial' ELSE 'licensed' END),
       'published', now() - make_interval(mins => (l.n * 4 + 1)::int)
  FROM lib l JOIN cats c ON c.k = l.n % c.total;

UPDATE studio_designs SET search_text = coalesce(studio_search_text(id), '')
 WHERE id IN (SELECT design_id FROM lib);

INSERT INTO library_assets (status, source_id, licence_id, file_id, title, room_type, category_id, content_kind,
                            checklist, studio_design_id, published_at)
SELECT 'published', l.source_id, l.licence_id, l.file_id, 'Library load design ' || l.n, l.room_type, d.category_id,
       l.content_kind, '{}'::jsonb, l.design_id, now()
  FROM lib l JOIN studio_designs d ON d.id = l.design_id;

-- b. Load members ----------------------------------------------------------------------------------
CREATE TEMP TABLE mem AS
SELECT n, gen_random_uuid() AS user_id, gen_random_uuid() AS board_id,
       '+9171000' || lpad(n::text, 5, '0') AS phone
  FROM generate_series(1, 200) AS n;

INSERT INTO users (id, phone, name, status, active_role, homeowner_onboarded_at)
SELECT user_id, phone, 'Load member ' || n, 'active', 'homeowner', now() - interval '10 days' FROM mem;
INSERT INTO user_roles (user_id, role) SELECT user_id, 'homeowner' FROM mem;

-- Interests on every axis, at the limit: 3 rooms and 3 styles (MAX_PREFS), and the
-- limits.interests materials and colour families (5 each on this seed).
INSERT INTO homeowner_profiles (user_id, preferred_room_types, preferred_style_ids)
SELECT m.user_id,
       ARRAY[(ARRAY['living','bedroom','kitchen','dining','bathroom','balcony','study']::room_type[])[1 + m.n % 7],
             (ARRAY['living','bedroom','kitchen','dining','bathroom','balcony','study']::room_type[])[1 + (m.n + 2) % 7],
             (ARRAY['living','bedroom','kitchen','dining','bathroom','balcony','study']::room_type[])[1 + (m.n + 4) % 7]],
       (SELECT array_agg(id) FROM (SELECT id FROM styles WHERE status = 'active'
                                    ORDER BY md5(id::text || m.n) LIMIT 3) s)
  FROM mem m;

INSERT INTO user_interests (user_id, axis, key, weight, source)
SELECT m.user_id, t.kind::text::interest_axis, t.id::text, 1, 'chosen'
  FROM mem m
  CROSS JOIN LATERAL (
    SELECT id, kind FROM (
      SELECT id, kind, row_number() OVER (PARTITION BY kind ORDER BY md5(id::text || m.n)) AS r
        FROM tags WHERE status = 'active' AND kind IN ('material', 'colour_family')) x
     WHERE r <= CASE kind WHEN 'material'
                          THEN (SELECT (value ->> 'materials')::int FROM settings WHERE key = 'limits.interests')
                          ELSE (SELECT (value ->> 'colour_families')::int FROM settings WHERE key = 'limits.interests') END
  ) t;

-- 50 "Not for me" rows each: 30 ideas from the eligible set, 20 published designs (either kind).
CREATE TEMP TABLE eligible_ideas AS SELECT idea_id, row_number() OVER (ORDER BY random()) AS r FROM ideas_eligible;
CREATE TEMP TABLE published_designs AS
SELECT id, row_number() OVER (ORDER BY random()) AS r FROM studio_designs WHERE status = 'published';

INSERT INTO studio_hidden (user_id, item_kind, item_id)
SELECT m.user_id, 'idea', e.idea_id
  FROM mem m CROSS JOIN generate_series(1, 30) g
  JOIN eligible_ideas e
    ON e.r = 1 + (abs(hashtext(m.user_id::text || g::text)) % (SELECT count(*) FROM eligible_ideas))
ON CONFLICT DO NOTHING;
INSERT INTO studio_hidden (user_id, item_kind, item_id)
SELECT m.user_id, 'design', d.id
  FROM mem m CROSS JOIN generate_series(1, 20) g
  JOIN published_designs d
    ON d.r = 1 + (abs(hashtext(m.user_id::text || 'd' || g::text)) % (SELECT count(*) FROM published_designs))
ON CONFLICT DO NOTHING;

-- One board with 10 saved design photos each, so the community saved check finds rows.
INSERT INTO boards (id, owner_user_id, name) SELECT board_id, user_id, 'Load board ' || n FROM mem;
CREATE TEMP TABLE designed_photos AS
SELECT portfolio_image_id AS idea_id, row_number() OVER (ORDER BY random()) AS r
  FROM studio_designs WHERE status = 'published' AND source_kind = 'idea';
INSERT INTO board_items (board_id, kind, portfolio_image_id, added_by_user_id, sort_order)
SELECT m.board_id, 'idea', p.idea_id, m.user_id, g
  FROM mem m CROSS JOIN generate_series(1, 10) g
  JOIN designed_photos p ON p.r = 1 + (abs(hashtext(m.user_id::text || 'b' || g::text)) % (SELECT count(*) FROM designed_photos))
ON CONFLICT DO NOTHING;

-- c. Switches and buckets --------------------------------------------------------------------------
UPDATE settings SET value = '{"enabled":true}'
 WHERE key IN ('features.canvas', 'features.studio', 'features.studio_facets', 'features.community',
               'features.canvas_prefs', 'features.licensed_content');
UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'features.boards';
-- The OTP limits (sign-in of the load members through the dev SMS path, every run) and every
-- bucket the runners touch.
UPDATE settings SET value = value || '{"resend_after_s":1,"per_phone_15min":100000,"per_ip_hour":100000000}'::jsonb
 WHERE key = 'auth.otp';
UPDATE settings SET value = value || '{"otp_per_phone_24h":100000000,"otp_verify_fail_per_ip_hour":100000000,"authenticated_default_per_min":100000000,"studio_hide_per_min":100000000,"studio_member_per_min":100000000,"studio_detail_per_min":100000000,"ideas_member_per_min":100000000,"ideas_detail_per_min":100000000,"ideas_related_per_min":100000000,"ideas_search_member_per_min":100000000,"ideas_search_guest_per_min":100000000,"ideas_guest_per_ip_min":100000000,"studio_guest_per_ip_min":100000000,"studio_suggest_member_per_min":100000000,"studio_suggest_guest_per_ip_min":100000000,"public_default_per_ip_min":100000000}'::jsonb
 WHERE key = 'limits.rate';

COMMIT;
ANALYZE;
