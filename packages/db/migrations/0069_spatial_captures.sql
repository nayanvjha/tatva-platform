-- 0069 Spatial capture (SI-003 server path, TATVA-DOCS/39-SPATIAL-INTELLIGENCE, D-SI-05). A member's
-- uploaded plan image is stored as a private `plan_input` file (a PDF's first page is rasterised in
-- the browser first, so the file pipeline stays image-only), and the confirm-geometry record of the
-- plan is kept in `spatial_captures`: the four user confirmations (scale, boundaries, room types,
-- entrance), the stored upload, and who changed it last. Nothing is scored until every confirmation
-- is made. The new enum value is not used in this file (an enum value added in a transaction cannot
-- be used in it). Additive and forward-only.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'plan_input';

CREATE TABLE spatial_captures (
  plan_id            uuid        PRIMARY KEY REFERENCES home_plans(id) ON DELETE CASCADE,
  state              jsonb       NOT NULL,
  file_id            uuid        REFERENCES files(id) ON DELETE SET NULL,
  updated_by_user_id uuid        REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT spatial_captures_state_ck CHECK (jsonb_typeof(state) = 'object')
);

CREATE TRIGGER spatial_captures_set_updated_at BEFORE UPDATE ON spatial_captures
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- As home_plans: the API and the worker read and write; staff read for support.
GRANT SELECT, INSERT, UPDATE, DELETE ON spatial_captures TO tatva_app, tatva_admin, tatva_worker;
