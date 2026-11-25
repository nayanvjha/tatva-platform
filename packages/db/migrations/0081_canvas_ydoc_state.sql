-- 0081 canvas realtime state (G-16, Track G; D-G-06 under master plan section 8.1: built and tested
-- locally, no service deployed). `canvas_documents.ydoc_state` keeps the Yjs document the realtime
-- service last saved, so it loads fast; `ydoc_version` is the document `version` it matches. The rows
-- in `canvas_elements` stay the record: a state whose version no longer matches is ignored and the
-- document is rebuilt from the rows. Capped at 8 MB (a 2,000-element canvas measured well under; see
-- docs/canvas/G-16-RECORD.md).
--
-- Deletion: the state lives on the document row, so J-10 and the canvas deletes cover it already.
-- Rollback (forward-only migrator): ALTER TABLE canvas_documents DROP COLUMN ydoc_state, DROP COLUMN
-- ydoc_version.
ALTER TABLE canvas_documents
  ADD COLUMN ydoc_state   bytea,
  ADD COLUMN ydoc_version integer,
  ADD CONSTRAINT canvas_documents_ydoc_ck CHECK (
    (ydoc_state IS NULL) = (ydoc_version IS NULL)
    AND (ydoc_state IS NULL OR octet_length(ydoc_state) <= 8388608));
