-- 0033 board item kind post: Track C Part 6a (TC-6a, D-TC-91). A saved member post keeps its source and
-- resolves on read (Canvas rule 3, COMMUNITY_DATABASE_SCHEMA.md section 3.9). Schema only: posts do not
-- exist yet, so the API keeps refusing the kind with 422 BOARD_ITEM_KIND_UNAVAILABLE (WRITABLE is unchanged).
-- Its own file, as every enum append (D-TC-36): PostgreSQL cannot use a value inside the transaction that
-- added it.
ALTER TYPE board_item_kind ADD VALUE IF NOT EXISTS 'post';
