-- 0079 canvas export file purpose (G-15, Track G). The enum value on its own, before any use (the 0066
-- and 0076 pattern): a PNG, JPG or PDF the canvas-export job renders from a canvas, private to the
-- member who asked, served through a short signed link and removed by the export sweep. Rollback:
-- enum values cannot be dropped in place (recreate the type once no row uses the value). Additive.
ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'canvas_export';
