-- 0101 project asset rows for canvases copied from A4 boards (Scenario 2 W2.01).
-- * J-56 copied each A4 board into a canvas in the board's project but did not list the canvas in the
--   project's assets. This adds the missing row once per canvas, with provenance origin `board`.
-- * Idempotent: a canvas already listed in its project is skipped. No row is changed or removed.
-- * Rollback: delete the rows with provenance {"origin":"board","linked_by":"backfill"} and kind
--   canvas_document.

INSERT INTO project_assets (project_id, kind, canvas_document_id, title, source_kind, provenance, added_by)
SELECT d.project_id, 'canvas_document', d.id, d.title, 'canvas',
       '{"origin":"board","linked_by":"backfill"}'::jsonb, d.owner_user_id
  FROM canvas_documents d
  JOIN home_projects hp ON hp.id = d.project_id AND hp.deleted_at IS NULL
 WHERE d.source_board_id IS NOT NULL AND d.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM project_assets a
                    WHERE a.project_id = d.project_id AND a.canvas_document_id = d.id AND a.deleted_at IS NULL);
