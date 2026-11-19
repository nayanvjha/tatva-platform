-- 0058 site visits and execution approval (BF-141 running DS-055). A named professional records
-- measured wall lengths with photos for one plan version; on submit the server writes a new version
-- where only walls measured within tolerance are `site_verified` (the only path that writes it).
-- Execution approval needs the homeowner and the reviewing professional, each from their own
-- session, on one exact version; it is complete only when both acted and never carries forward.
-- `file_purpose` gains `site_photo`; the migrator runs each file in one transaction and a value
-- added with ALTER TYPE ... ADD VALUE cannot be used in that transaction, so nothing below names
-- it as an enum value. Only the site visit service writes these tables: staff read only; the worker
-- erases and anonymises, and never inserts an approval. Forward-only, additive.

ALTER TYPE file_purpose ADD VALUE IF NOT EXISTS 'site_photo';

CREATE TABLE site_visits (
  id                       uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id                  uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  version                  integer     NOT NULL,
  owner_user_id            uuid        NOT NULL REFERENCES users(id),
  visitor_user_id          uuid        REFERENCES users(id) ON DELETE SET NULL,
  visitor_professional_id  uuid        REFERENCES professionals(id) ON DELETE SET NULL,
  review_id                uuid        REFERENCES plan_reviews(id) ON DELETE SET NULL,
  visitor_name_snapshot    text        NOT NULL,
  request_note             text,
  status                   text        NOT NULL DEFAULT 'requested',
  requested_at             timestamptz NOT NULL DEFAULT now(),
  started_at               timestamptz,
  submitted_at             timestamptz,
  withdrawn_at             timestamptz,
  expires_at               timestamptz NOT NULL,
  result_version           integer,
  tolerance_mm             integer,
  CONSTRAINT site_visits_version_fk FOREIGN KEY (plan_id, version)
    REFERENCES home_plan_versions (plan_id, version) ON DELETE CASCADE,
  CONSTRAINT site_visits_status_ck CHECK (status IN ('requested', 'in_progress', 'submitted', 'withdrawn', 'expired')),
  CONSTRAINT site_visits_not_self_ck CHECK (visitor_user_id IS NULL OR owner_user_id <> visitor_user_id),
  CONSTRAINT site_visits_name_ck CHECK (char_length(visitor_name_snapshot) BETWEEN 1 AND 120),
  CONSTRAINT site_visits_note_ck CHECK (request_note IS NULL OR char_length(request_note) BETWEEN 1 AND 500),
  CONSTRAINT site_visits_submitted_ck CHECK (status <> 'submitted'
    OR (submitted_at IS NOT NULL AND result_version IS NOT NULL AND tolerance_mm IS NOT NULL)),
  CONSTRAINT site_visits_tolerance_ck CHECK (tolerance_mm IS NULL OR tolerance_mm BETWEEN 1 AND 500)
);
CREATE INDEX site_visits_plan_idx ON site_visits (plan_id, version);
CREATE INDEX site_visits_visitor_idx ON site_visits (visitor_user_id, status, requested_at DESC);
CREATE UNIQUE INDEX site_visits_open_uq ON site_visits (plan_id, version)
  WHERE status IN ('requested', 'in_progress');

CREATE TABLE site_measurements (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id      uuid        NOT NULL REFERENCES site_visits(id) ON DELETE CASCADE,
  element_kind  text        NOT NULL DEFAULT 'wall',
  element_id    text        NOT NULL,
  drawn_mm      integer     NOT NULL,
  measured_mm   integer     NOT NULL,
  note          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT site_measurements_kind_ck CHECK (element_kind IN ('wall', 'opening', 'wall_height')),
  CONSTRAINT site_measurements_measured_ck CHECK (measured_mm BETWEEN 1 AND 200000),
  CONSTRAINT site_measurements_drawn_ck CHECK (drawn_mm >= 0),
  CONSTRAINT site_measurements_element_ck CHECK (char_length(element_id) BETWEEN 1 AND 80),
  CONSTRAINT site_measurements_note_ck CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 300),
  CONSTRAINT site_measurements_uq UNIQUE (visit_id, element_kind, element_id)
);

CREATE TABLE site_measurement_photos (
  measurement_id  uuid NOT NULL REFERENCES site_measurements(id) ON DELETE CASCADE,
  file_id         uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  PRIMARY KEY (measurement_id, file_id)
);
CREATE INDEX site_measurement_photos_file_idx ON site_measurement_photos (file_id);

CREATE TABLE execution_approvals (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id               uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  version               integer     NOT NULL,
  owner_user_id         uuid        NOT NULL REFERENCES users(id),
  owner_name_snapshot   text        NOT NULL,
  owner_approved_at     timestamptz,
  reviewer_user_id      uuid        REFERENCES users(id) ON DELETE SET NULL,
  reviewer_review_id    uuid        REFERENCES plan_reviews(id) ON DELETE SET NULL,
  reviewer_name_snapshot text       NOT NULL,
  reviewer_approved_at  timestamptz,
  wording_version       text        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  completed_at          timestamptz,
  withdrawn_at          timestamptz,
  withdrawn_by          uuid        REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT execution_approvals_version_fk FOREIGN KEY (plan_id, version)
    REFERENCES home_plan_versions (plan_id, version) ON DELETE CASCADE,
  CONSTRAINT execution_approvals_two_people_ck CHECK (reviewer_user_id IS NULL OR owner_user_id <> reviewer_user_id),
  CONSTRAINT execution_approvals_complete_ck CHECK (completed_at IS NULL
    OR (owner_approved_at IS NOT NULL AND reviewer_approved_at IS NOT NULL)),
  CONSTRAINT execution_approvals_withdrawn_ck CHECK (withdrawn_at IS NULL OR completed_at IS NULL),
  CONSTRAINT execution_approvals_names_ck CHECK (char_length(owner_name_snapshot) BETWEEN 1 AND 120
    AND char_length(reviewer_name_snapshot) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX execution_approvals_open_uq ON execution_approvals (plan_id, version)
  WHERE withdrawn_at IS NULL;

-- Only the site visit service writes (the API); staff read only; the worker erases and anonymises
-- and has no INSERT on approvals.
GRANT SELECT, INSERT, UPDATE ON site_visits, site_measurements, execution_approvals TO tatva_app;
GRANT SELECT, INSERT, DELETE ON site_measurement_photos TO tatva_app;
GRANT DELETE ON site_measurements TO tatva_app;
GRANT SELECT ON site_visits, site_measurements, site_measurement_photos, execution_approvals TO tatva_admin;
GRANT SELECT, UPDATE, DELETE ON site_visits, site_measurements, site_measurement_photos, execution_approvals TO tatva_worker;
