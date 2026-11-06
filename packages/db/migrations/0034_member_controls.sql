-- 0034 member controls: Track C Part 6a (TC-6a, D-TC-91 to D-TC-94). Expand-only: one new column on
-- `boards`, two enums and two tables from COMMUNITY_DATABASE_SCHEMA.md section 3.7, and their grants. No
-- existing table, view or index changes; MB-7's `preferred_style_ids` and `preferred_room_types` stay
-- where they are (the interests page reads and writes both).
--
-- * boards.description: optional, at most 280 characters; the API screens it for phone numbers and links
--   (BLOCKED_TEXT) before it is written.
-- * studio_hidden: a member's "Not for me" list. It only removes named items from that member's own
--   discovery reads; it never reorders anything and nobody else's feed reads it.
-- * user_interests: chosen materials and colour families (source `chosen`, weight 1). The other axes and
--   sources are declared for later phases and are not written here.
-- Both tables are personal data: J-10 deletes the member's rows (the user row stays as a tombstone, so
-- the foreign key cascade alone would never remove them).

ALTER TABLE boards
  ADD COLUMN description text,
  ADD CONSTRAINT boards_description_ck CHECK (description IS NULL OR char_length(description) <= 280);

CREATE TYPE interest_axis   AS ENUM ('room', 'style', 'material', 'colour_family', 'category', 'maker');
CREATE TYPE interest_source AS ENUM ('chosen', 'save', 'like', 'follow', 'search');

CREATE TABLE studio_hidden (
  user_id    uuid        REFERENCES users(id) ON DELETE CASCADE,
  item_kind  text        NOT NULL CHECK (item_kind IN ('idea', 'design', 'post')),
  item_id    uuid        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, item_kind, item_id)
);

CREATE TABLE user_interests (
  user_id    uuid            REFERENCES users(id) ON DELETE CASCADE,
  axis       interest_axis   NOT NULL,
  key        text            NOT NULL,   -- room_type value, style id, tag id, category id, professional id
  weight     real            NOT NULL DEFAULT 1 CHECK (weight BETWEEN -1 AND 1),
  source     interest_source NOT NULL,
  updated_at timestamptz     NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, axis, key, source),
  CONSTRAINT user_interests_key_ck CHECK (char_length(key) BETWEEN 1 AND 64)
);

GRANT SELECT, INSERT, DELETE ON studio_hidden TO tatva_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_interests TO tatva_app;
GRANT SELECT, DELETE ON studio_hidden, user_interests TO tatva_worker;
