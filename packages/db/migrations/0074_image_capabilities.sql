-- 0074 image engine capabilities (G-11, Track G). Enum values only, in their own file before any use
-- (Postgres cannot use a new enum value in the transaction that adds it; the 0066 pattern).
-- `image_to_video` is added here too because DATA_MODEL section 3 lists it with the image values
-- and G-18 has not run; G-18 uses it without a migration of its own for the value.
--
-- Rollback strategy: enum values cannot be dropped in place. A later migration that must remove
-- one recreates the type without it (rename, create, cast columns, drop old), after every row
-- using the value is gone. Additive and safe to leave in place.

ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'image_generate';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'image_outpaint';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'image_enhance';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'image_upscale';
ALTER TYPE ai_capability ADD VALUE IF NOT EXISTS 'image_to_video';
