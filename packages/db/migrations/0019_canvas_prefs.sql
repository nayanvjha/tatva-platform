-- 0019 canvas preferences: phase MB-7 (TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/08 sections 5.1, 8).
-- A homeowner's optional Ideas preferences: up to 3 styles and up to 3 rooms (limits enforced in the API).
-- On `homeowner_profiles` (D-MB7-01): the row is per account, already personal data, and J-10 already
-- deletes it, so no new deletion map is needed. `preferred_style_ids` points at `styles.id`; an array
-- cannot carry a foreign key, so the API checks the ids are active styles. No index: the feed filters the
-- `ideas` view by these values, it never searches profiles by them.

ALTER TABLE homeowner_profiles
  ADD COLUMN preferred_style_ids  uuid[]      NOT NULL DEFAULT '{}',
  ADD COLUMN preferred_room_types room_type[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT homeowner_prefs_styles_max_ck CHECK (cardinality(preferred_style_ids) <= 3),
  ADD CONSTRAINT homeowner_prefs_rooms_max_ck  CHECK (cardinality(preferred_room_types) <= 3);
