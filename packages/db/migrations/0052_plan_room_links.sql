-- 0052 (EC-012 stage 1 = DS-037, home design ecosystem Prompt 012): a room of a home plan opened in
-- the room designer.
--
-- `plan_room_links`: one link per plan room and one per design project (D-EC-1201). Made when the
-- member opens a plan room in the room designer: the room is projected with DS-007's
-- `projectPlanRoom` and becomes an ordinary design project whose first version is that scene, so
-- installed phone builds open it as any room. `base` is the projection's `PlanRoomLinkBase`, the
-- common ancestor the differences are worked out against. Nothing is copied back either way
-- (D-EC-1202): the member sees the differences and marks them reviewed. ADR 0009 replaces ADR 0004.
-- Rows go with the plan or the design project (ON DELETE CASCADE); the owner is RESTRICT, as
-- `home_plans`, so account deletion removes plans and projects first.

CREATE TABLE plan_room_links (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id            uuid        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  plan_id                  uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  plan_room_id             text        NOT NULL CHECK (plan_room_id ~ '^[a-z0-9_-]{1,40}$'),
  design_project_id        uuid        NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
  linked_plan_version      integer     NOT NULL CHECK (linked_plan_version >= 1),
  linked_design_version    integer     NOT NULL CHECK (linked_design_version >= 1),
  reviewed_plan_version    integer     NOT NULL,
  reviewed_design_version  integer     NOT NULL,
  base                     jsonb       NOT NULL CHECK (jsonb_typeof(base) = 'object'),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, plan_room_id),
  UNIQUE (design_project_id),
  CHECK (reviewed_plan_version >= linked_plan_version),
  CHECK (reviewed_design_version >= linked_design_version)
);
CREATE INDEX plan_room_links_owner_idx ON plan_room_links (owner_user_id);
CREATE TRIGGER plan_room_links_set_updated_at BEFORE UPDATE ON plan_room_links
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON plan_room_links TO tatva_app, tatva_admin, tatva_worker;
