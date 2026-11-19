-- 0057 plan reviews (BF-141 running DS-054). A homeowner asks a verified professional to review one
-- named version of a plan; the reviewer comments (pinned to a finding key, an element or a point)
-- and submits an outcome. The ladder step "Professionally reviewed" is computed from a submitted,
-- unexpired, unremoved review; nothing here is typed into a plan. Only the review service writes
-- these tables: staff read only, and the worker may only erase and anonymise (deletion).
-- `geometry_fingerprint` is the reviewed version's `geometryFingerprint` (DS-055 item 8), so the
-- review can count for the version a site visit writes from it. Forward-only, additive.

CREATE TABLE plan_reviews (
  id                         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id                    uuid        NOT NULL REFERENCES home_plans(id) ON DELETE CASCADE,
  version                    integer     NOT NULL,
  owner_user_id              uuid        NOT NULL REFERENCES users(id),
  reviewer_user_id           uuid        REFERENCES users(id) ON DELETE SET NULL,
  reviewer_professional_id   uuid        REFERENCES professionals(id) ON DELETE SET NULL,
  status                     text        NOT NULL DEFAULT 'requested',
  scope                      text[]      NOT NULL,
  request_note               text,
  reviewer_name_snapshot     text        NOT NULL,
  registration_body          text,
  registration_no_snapshot   text,
  registration_checked_at    timestamptz,
  geometry_fingerprint       text        NOT NULL,
  outcome                    text,
  summary                    text,
  decline_reason             text,
  requested_at               timestamptz NOT NULL DEFAULT now(),
  responded_at               timestamptz,
  submitted_at               timestamptz,
  withdrawn_at               timestamptz,
  removed_by_owner_at        timestamptz,
  request_expires_at         timestamptz NOT NULL,
  review_expires_at          timestamptz,
  CONSTRAINT plan_reviews_version_fk FOREIGN KEY (plan_id, version)
    REFERENCES home_plan_versions (plan_id, version) ON DELETE CASCADE,
  CONSTRAINT plan_reviews_status_ck CHECK (status IN ('requested', 'accepted', 'declined', 'submitted', 'withdrawn', 'expired')),
  CONSTRAINT plan_reviews_scope_ck CHECK (cardinality(scope) BETWEEN 1 AND 7
    AND scope <@ ARRAY['layout', 'room_sizes', 'light_air', 'circulation', 'accessibility', 'stairs', 'furniture']::text[]),
  CONSTRAINT plan_reviews_note_ck CHECK (request_note IS NULL OR char_length(request_note) BETWEEN 1 AND 500),
  CONSTRAINT plan_reviews_name_ck CHECK (char_length(reviewer_name_snapshot) BETWEEN 1 AND 120),
  CONSTRAINT plan_reviews_registration_ck CHECK (
      (registration_body IS NULL AND registration_no_snapshot IS NULL AND registration_checked_at IS NULL)
   OR (registration_body = 'coa' AND registration_no_snapshot IS NOT NULL AND registration_checked_at IS NOT NULL)),
  CONSTRAINT plan_reviews_not_self_ck CHECK (reviewer_user_id IS NULL OR owner_user_id <> reviewer_user_id),
  CONSTRAINT plan_reviews_outcome_ck CHECK (outcome IS NULL OR outcome IN ('no_concerns', 'minor_concerns', 'major_concerns')),
  CONSTRAINT plan_reviews_submitted_ck CHECK (
      (status = 'submitted' AND submitted_at IS NOT NULL AND outcome IS NOT NULL AND summary IS NOT NULL)
   OR (status <> 'submitted' AND outcome IS NULL)),
  CONSTRAINT plan_reviews_summary_ck CHECK (summary IS NULL OR char_length(summary) BETWEEN 1 AND 2000),
  CONSTRAINT plan_reviews_decline_ck CHECK (decline_reason IS NULL OR decline_reason IN ('not_my_service', 'no_time', 'not_enough_information', 'other')),
  CONSTRAINT plan_reviews_removed_ck CHECK (removed_by_owner_at IS NULL OR status = 'submitted')
);
CREATE INDEX plan_reviews_plan_idx ON plan_reviews (plan_id, version);
CREATE INDEX plan_reviews_reviewer_idx ON plan_reviews (reviewer_user_id, status, requested_at DESC);
CREATE UNIQUE INDEX plan_reviews_open_uq ON plan_reviews (plan_id, version, reviewer_professional_id)
  WHERE status IN ('requested', 'accepted');

CREATE TABLE plan_review_comments (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id       uuid        NOT NULL REFERENCES plan_reviews(id) ON DELETE CASCADE,
  author_user_id  uuid        REFERENCES users(id) ON DELETE SET NULL,
  finding_key     text,
  element_id      text,
  level_id        text,
  x_mm            integer,
  y_mm            integer,
  body            text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz,
  CONSTRAINT plan_review_comments_body_ck CHECK (char_length(body) BETWEEN 1 AND 1000),
  CONSTRAINT plan_review_comments_anchor_ck CHECK (
      (finding_key IS NOT NULL AND element_id IS NULL AND x_mm IS NULL AND y_mm IS NULL AND level_id IS NULL)
   OR (finding_key IS NULL AND element_id IS NOT NULL AND x_mm IS NULL AND y_mm IS NULL AND level_id IS NULL)
   OR (finding_key IS NULL AND element_id IS NULL AND x_mm IS NOT NULL AND y_mm IS NOT NULL)),
  CONSTRAINT plan_review_comments_key_ck CHECK (finding_key IS NULL OR char_length(finding_key) BETWEEN 1 AND 4000),
  CONSTRAINT plan_review_comments_element_ck CHECK (element_id IS NULL OR char_length(element_id) BETWEEN 1 AND 80)
);
CREATE INDEX plan_review_comments_review_idx ON plan_review_comments (review_id, created_at);

-- Only the review service writes (the API); staff read only; the worker erases and anonymises.
GRANT SELECT, INSERT, UPDATE ON plan_reviews, plan_review_comments TO tatva_app;
GRANT SELECT ON plan_reviews, plan_review_comments TO tatva_admin;
GRANT SELECT, UPDATE, DELETE ON plan_reviews, plan_review_comments TO tatva_worker;
