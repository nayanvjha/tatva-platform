-- 0141 board item likes: design parity P1.3 (screens 036-037, "What do you like about it?").
-- Additive only: one array column and its check on `board_items`. No existing row changes; every
-- row reads the empty set, which is today's behaviour.
--
-- * `liked_aspects` is the optional set of reasons a member saved an item: colour, layout,
--   material, furniture, mood. Written by `PATCH /boards/{id}/items/{itemId}` (the owner only, as
--   `item_note` from 0038) and read by `GET /boards/{id}/likes`. The free-text "why I saved this"
--   stays in `item_note` (0038); no second note column.
-- * Project scope needs no column: a board joins a home project through `project_assets` kind
--   `board` (0074). A deleted project cascades its asset rows; the board and its items stay.
--
-- 0140 is the enquiry project share (P2.5).
--
-- Rollback strategy (forward-only migrator): a later migration
--   ALTER TABLE board_items DROP CONSTRAINT board_items_liked_aspects_ck, DROP COLUMN liked_aspects;

ALTER TABLE board_items
  ADD COLUMN liked_aspects text[] NOT NULL DEFAULT '{}'::text[],
  ADD CONSTRAINT board_items_liked_aspects_ck CHECK (
    liked_aspects <@ ARRAY['colour', 'layout', 'material', 'furniture', 'mood']::text[]
    AND cardinality(liked_aspects) <= 5);
