-- Ideas search and related (MB-5, prompt 06 section 8.2). Idempotent; runs in every environment.
-- No personal data, no secrets.

-- Thresholds start equal to `discovery.search` (seed 001) and the statement timeout equal to
-- `discovery.timeouts` (seed 006); tuned values are recorded in D-MB5-06 after the evaluation set.
INSERT INTO settings (key, value, description) VALUES
  ('ideas.search',
   '{"min_chars":2,"max_chars":100,"similarity_threshold":0.3,"word_similarity_threshold":0.6,"statement_timeout_ms":2000}',
   'MB-5 (prompt 06 section 8.2): Ideas search text limits, pg_trgm thresholds and statement timeout'),
  ('ideas.related',
   '{"per_project":1,"per_professional":2,"page":8,"enabled":true}',
   'MB-5 (prompt 06 section 8.2): related ideas caps and page size; enabled is the rail kill switch')
ON CONFLICT (key) DO NOTHING;

-- Buckets: search guest 60 per minute per IP, member 300 per minute; related 120 per minute.
UPDATE settings
   SET value = value || '{"ideas_search_guest_per_min":60,"ideas_search_member_per_min":300,"ideas_related_per_min":120}'::jsonb
 WHERE key = 'limits.rate' AND NOT (value ? 'ideas_search_guest_per_min');

-- Search words for existing tags (prompt 06 section 5 item 5; 21/12 section 6.1; 21/04 section 5.3).
-- Hindi-influenced and trade words people type in Gurugram. Room words live in packages/core rooms.ts.
INSERT INTO tag_synonyms (tag_id, term)
SELECT t.id, v.term FROM (VALUES
  ('lighting',  'chandelier',     'jhoomar'),
  ('lighting',  'chandelier',     'jhumar'),
  ('lighting',  'pendant',        'hanging light'),
  ('lighting',  'cove',           'cove light'),
  ('lighting',  'cove',           'cove lighting'),
  ('lighting',  'track',          'track light'),
  ('lighting',  'natural-light',  'sunlight'),
  ('material',  'walnut',         'akhrot'),
  ('material',  'brass',          'pital'),
  ('material',  'brass',          'peetal'),
  ('material',  'teak',           'teak wood'),
  ('material',  'granite',        'granite top'),
  ('furniture', 'wardrobe',       'cupboard'),
  ('furniture', 'wardrobe',       'closet'),
  ('furniture', 'dresser',        'dressing table'),
  ('furniture', 'study-desk',     'study table'),
  ('furniture', 'coffee-table',   'centre table'),
  ('furniture', 'coffee-table',   'center table'),
  ('furniture', 'tv-unit',        'tv cabinet'),
  ('furniture', 'tv-unit',        'tv panel'),
  ('furniture', 'crockery-unit',  'crockery cabinet'),
  ('furniture', 'shoe-cabinet',   'shoe rack'),
  ('furniture', 'bookshelf',      'bookcase'),
  ('furniture', 'bed',            'double bed'),
  ('furniture', 'sofa',           'couch'),
  ('feature',   'wall-panelling', 'cladding'),
  ('feature',   'wall-panelling', 'wall panel'),
  ('feature',   'arched-opening', 'arch'),
  ('feature',   'island',         'kitchen island'),
  ('feature',   'false-ceiling',  'pop false ceiling'),
  ('theme',     'vastu-aware',    'vastu'),
  ('theme',     'small-space',    'compact'),
  ('colour_family', 'grey',       'gray')
) AS v(kind, slug, term)
JOIN tags t ON t.kind = v.kind::tag_kind AND t.slug = v.slug
ON CONFLICT (term) DO NOTHING;
