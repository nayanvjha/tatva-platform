-- 0086 canvas hidden (G-13 gap close, Track G; 09_CANVAS section 7). Hiding a layer becomes a saved
-- element field, like `locked`: every viewer sees it, it undoes, and exports and the shared viewer
-- leave hidden elements (and what is inside them) out. Older rows stay shown (default false).
-- Rollback: ALTER TABLE canvas_elements DROP COLUMN hidden.
ALTER TABLE canvas_elements ADD COLUMN hidden boolean NOT NULL DEFAULT false;
