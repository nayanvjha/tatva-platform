-- 0101 paper presets for canvas PDF exports (Scenario 2 W2.01).
-- * `canvas_exports.paper`: the page a PDF export is fitted to: A4 or A3, portrait or landscape. Null
--   keeps the existing behaviour (one page per frame at the frame's own size).
-- * Additive, nullable. Rollback: drop the column.

ALTER TABLE canvas_exports ADD COLUMN paper text
  CONSTRAINT canvas_exports_paper_ck CHECK (paper IS NULL OR paper IN ('A4-portrait', 'A4-landscape', 'A3-portrait', 'A3-landscape'));
