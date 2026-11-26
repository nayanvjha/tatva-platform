-- 0076 canvas asset file purpose (G-13, Track G). The enum value on its own, before any use (the 0066
-- pattern): pictures a member drops, pastes or picks onto a Creative Canvas, processed by J-12 like
-- other member images, private. Rollback: enum values cannot be dropped in place (recreate the type
-- once no row uses the value). Additive.
ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'canvas_asset';
