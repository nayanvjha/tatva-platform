-- 0027 AI message kinds: Track B Part 3 (D-TB-29). `brief` is a design brief a homeowner shares into a
-- conversation; `ai_image` is reserved for the redesign card (TB-5) and is not allowed a card yet.
-- The constraints that use the new values are in 0029: a new enum value cannot be used in the same
-- transaction that adds it, and each migration file runs in its own transaction (migrator.ts, D-MB3-01).
-- The file number sits below 0028 by reservation (RESERVATIONS.md); the migrator applies any file it has
-- not applied yet, in file order.
ALTER TYPE message_kind ADD VALUE IF NOT EXISTS 'brief';
ALTER TYPE message_kind ADD VALUE IF NOT EXISTS 'ai_image';
