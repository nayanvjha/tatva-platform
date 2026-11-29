# Data model for Track G: NEW and EXTEND items

**Proposed, numbers reserved at build time.** Written 24 Nov 2026. Planning only: no migration exists for anything here. Each section names its G prompt; that prompt inspects first and may adapt (master plan rule 7). Stop-and-explain points (D-G-02, D-G-04, D-G-05) come before their migrations.

Entity summary and status: `docs/13_BACKEND.md` section 2.

## 1. Conventions (from existing migrations)

- `uuid PRIMARY KEY DEFAULT gen_random_uuid()`, `created_at`/`updated_at timestamptz NOT NULL DEFAULT now()`, trigger `set_updated_at` (0001).
- Text length and jsonb type checks as named constraints (`<table>_<field>_ck`), as in 0048 and 0067.
- Soft delete with `deleted_at` where members can restore; hard delete by J-10 for account deletion.
- File FKs owned by an engine are `ON DELETE RESTRICT` and registered in `ai_file_is_owned_by_project()` (0067), so J-15 never deletes bytes still in use.
- Enum values added in their own migration file before use (0066 pattern). Short closed lists use `text` with a CHECK (0067 pattern), which is preferred here.
- Every header states purpose, deletion coverage and the rollback order (0065 pattern).
- `schema.ts` mirror updated and a parity test added (`packages/db/src/ard-engine-schema.test.ts` pattern).

## 2. Collections (G-05, D-G-02)

```
taxonomy_nodes
  id uuid PK
  kind text NOT NULL            CHECK IN ('category','style','colour','material','room','budget_band')
  slug text NOT NULL
  parent_id uuid NULL REFERENCES taxonomy_nodes(id) ON DELETE RESTRICT
  title text NOT NULL           CHECK length 1..80
  position smallint NOT NULL DEFAULT 0
  status text NOT NULL DEFAULT 'draft'  CHECK IN ('draft','live','retired')
  replacement_id uuid NULL REFERENCES taxonomy_nodes(id)
  tag_id uuid NULL REFERENCES tags(id)  -- bridge to the visual taxonomy (0013)
  created_at, updated_at
  UNIQUE (kind, slug)
  INDEX (parent_id, position)

collection_spec_fields
  id uuid PK
  node_id uuid NOT NULL REFERENCES taxonomy_nodes(id) ON DELETE CASCADE
  key text NOT NULL             CHECK ~ '^[a-z][a-z0-9_]{0,39}$'
  label text NOT NULL
  type text NOT NULL            CHECK IN ('text','number_mm','enum','finish_ref','product_ref')
  options jsonb NOT NULL DEFAULT '[]'
  position smallint NOT NULL
  UNIQUE (node_id, key)

collections
  id uuid PK
  slug text NOT NULL UNIQUE
  title text NOT NULL, dek text NULL
  primary_node_id uuid NULL REFERENCES taxonomy_nodes(id) ON DELETE SET NULL
  cover_file_id uuid NULL REFERENCES files(id) ON DELETE RESTRICT
  status text NOT NULL DEFAULT 'draft'  CHECK IN ('draft','scheduled','live','unpublished')
  published_at, unpublished_at timestamptz NULL
  created_by_staff_id uuid NOT NULL REFERENCES staff(id)
  created_at, updated_at
  INDEX (status, published_at DESC)
  INDEX gin (title gin_trgm_ops)

collection_items
  id uuid PK
  collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE
  studio_design_id uuid NULL REFERENCES studio_designs(id) ON DELETE CASCADE
  library_asset_id uuid NULL REFERENCES library_assets(id) ON DELETE CASCADE
  position integer NOT NULL
  spec jsonb NOT NULL DEFAULT '{}'      CHECK jsonb_typeof = 'object'
  made_with_ai boolean NOT NULL DEFAULT false
  added_by_staff_id uuid NOT NULL REFERENCES staff(id)
  created_at
  CHECK (num_nonnulls(studio_design_id, library_asset_id) = 1)
  UNIQUE (collection_id, studio_design_id), UNIQUE (collection_id, library_asset_id)
  INDEX (collection_id, position)

collection_item_nodes
  item_id uuid REFERENCES collection_items(id) ON DELETE CASCADE
  node_id uuid REFERENCES taxonomy_nodes(id) ON DELETE RESTRICT
  PRIMARY KEY (item_id, node_id); INDEX (node_id, item_id)
```

Rights: a trigger (or the service) refuses an item whose licence lacks `allowed_display` (`content_licences`, 0031). Deletion: staff-owned; no member data; J-10 not involved. Library expiry (J-35) unpublishes items whose asset is removed.

**As built in G-05 (migration 0071, 25 Nov 2026)**, with reasons in `docs/collections/G-05-RECORD.md` section 1:
- `taxonomy_nodes.kind` holds the 07 families (`rooms`, `modular`, `surfaces`, `homes`, `styles`, `colours`, `materials`, `budget`, `guides`) instead of `category`, `style`, `colour`, `material`, `room`, `budget_band`: the URL grammar needs the family, and `category` could not tell Modular from Surfaces.
- Slug uniqueness is `(kind, slug)` for top-level nodes and `(parent_id, slug)` for children (two partial unique indexes), so a child such as `kitchen/island` cannot clash with a top-level slug.
- Nodes add `description`, `seo_title`, `seo_description` (07), `style_id` (styles are not tags), `studio_category_id` (bridge to the Studio groups, unchanged) and `synonyms text[]` (rooms and units have no tag, so "mandir" for Pooja room lives on the node).
- `collection_spec_fields.type` adds `list` and `size`.
- `collections` adds `kind` (`taxonomy`, `editorial`, `seasonal`, `smart`), `rule` jsonb (smart only), `starts_at`, `ends_at` (seasonal needs both).
- `collection_items` adds `pinned` and `updated_at`. Rights: trigger `collection_items_guard` at write; view `collection_items_visible` at read (library items resolve through their asset's Studio design and `library_designs_eligible`).
- `ai_file_is_owned_by_project()` also counts `collections.cover_file_id`, so J-15 never removes a cover's bytes.

## 3. AI runs (G-11, G-18, G-24): EXTEND

```
ALTER TABLE ai_runs
  ADD COLUMN project_id uuid NULL REFERENCES home_projects(id) ON DELETE SET NULL,
  ADD COLUMN negative_prompt text NULL,
  ADD COLUMN mask_file_id uuid NULL REFERENCES files(id) ON DELETE RESTRICT,
  ADD COLUMN credits_charged integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT ai_runs_negative_ck CHECK (negative_prompt IS NULL OR char_length(negative_prompt) <= 1000),
  ADD CONSTRAINT ai_runs_credits_ck CHECK (credits_charged >= 0);
CREATE INDEX ai_runs_project_idx ON ai_runs (project_id, created_at DESC)
  WHERE project_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX ai_runs_parent_idx ON ai_runs (parent_run_id) WHERE parent_run_id IS NOT NULL;

-- separate file, before use:
ALTER TYPE ai_capability ADD VALUE 'image_generate';
ALTER TYPE ai_capability ADD VALUE 'image_outpaint';
ALTER TYPE ai_capability ADD VALUE 'image_enhance';
ALTER TYPE ai_capability ADD VALUE 'image_upscale';
ALTER TYPE ai_capability ADD VALUE 'image_to_video';
```

Grants: the `tatva_ai` worker role gets column-level UPDATE on the new columns it writes (0020 grants pattern). `mask_file_id` is added to `ai_file_is_owned_by_project()`. Retention J-31 also marks mask files deleted with the run.

## 4. Project spine (G-10, D-G-04)

```
ALTER TABLE home_projects
  ADD COLUMN cover_file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL,
  ADD COLUMN last_activity_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX home_projects_activity_idx ON home_projects (owner_user_id, last_activity_at DESC)
  WHERE deleted_at IS NULL;

project_members
  id uuid PK
  project_id uuid NOT NULL REFERENCES home_projects(id) ON DELETE CASCADE
  user_id uuid NULL REFERENCES users(id) ON DELETE CASCADE
  invited_phone_hash text NULL, invited_phone_last4 text NULL
  role text NOT NULL            CHECK IN ('editor','commenter','viewer')   -- as plan_members (0053)
  status text NOT NULL DEFAULT 'invited' CHECK IN ('invited','active','declined','removed')
  invited_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
  created_at, responded_at, removed_at
  CHECK (num_nonnulls(user_id, invited_phone_hash) >= 1)
  UNIQUE (project_id, user_id) WHERE removed_at IS NULL
  INDEX (user_id) WHERE status = 'active'

project_assets
  id uuid PK
  project_id uuid NOT NULL REFERENCES home_projects(id) ON DELETE CASCADE
  kind text NOT NULL CHECK IN ('file','studio_design','library_asset','redesign_version',
                               'ai_output','plan_version','canvas_document','video_job','board','product')
  file_id uuid NULL REFERENCES files(id) ON DELETE RESTRICT
  studio_design_id uuid NULL REFERENCES studio_designs(id) ON DELETE SET NULL
  library_asset_id uuid NULL REFERENCES library_assets(id) ON DELETE SET NULL
  redesign_version_id uuid NULL REFERENCES redesign_versions(id) ON DELETE CASCADE
  ai_run_output_id uuid NULL REFERENCES ai_run_outputs(id) ON DELETE CASCADE
  plan_id uuid NULL REFERENCES home_plans(id) ON DELETE CASCADE, plan_version integer NULL
  plan_room_id text NULL
  canvas_document_id uuid NULL   -- FK added in G-13
  video_job_id uuid NULL         -- FK added in G-18
  board_id uuid NULL REFERENCES boards(id) ON DELETE CASCADE
  catalogue_product_id uuid NULL REFERENCES catalogue_products(id) ON DELETE SET NULL
  title text NULL
  source_kind text NOT NULL CHECK IN ('upload','collection','studio','canvas','plan','video','catalogue')
  made_with_ai boolean NOT NULL DEFAULT false
  added_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
  created_at, updated_at, deleted_at
  CHECK exactly the typed column for `kind` is non-null (one CHECK per kind, generated)
  INDEX (project_id, created_at DESC) WHERE deleted_at IS NULL
  INDEX on each typed FK column WHERE NOT NULL
```

Deletion: J-10 deletes the member's projects first (cascades members and assets), then RESTRICT file FKs are released. A project member's account deletion removes only their membership.

## 5. Canvas (G-13, G-15, D-G-05)

```
canvas_documents
  id uuid PK
  project_id uuid NULL REFERENCES home_projects(id) ON DELETE CASCADE
  owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT
  title text NOT NULL CHECK length 1..120
  kind text NOT NULL DEFAULT 'infinite' CHECK IN ('infinite','board_a4')
  source_board_id uuid NULL REFERENCES boards(id) ON DELETE SET NULL   -- migrated A4 boards
  version integer NOT NULL DEFAULT 1
  ydoc_state bytea NULL          -- only if D-G-06 approved
  thumbnail_file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL
  created_at, updated_at, deleted_at
  INDEX (owner_user_id, updated_at DESC) WHERE deleted_at IS NULL

canvas_elements
  id uuid PK
  document_id uuid NOT NULL REFERENCES canvas_documents(id) ON DELETE CASCADE
  parent_id uuid NULL REFERENCES canvas_elements(id) ON DELETE CASCADE  -- group or frame
  type text NOT NULL CHECK IN ('image','text','shape','line','frame','group','sticky','swatch','product','plan_snapshot','video')
  z numeric NOT NULL            -- fractional index for cheap reorder
  x, y, w, h double precision NOT NULL, rotation real NOT NULL DEFAULT 0
  props jsonb NOT NULL DEFAULT '{}' CHECK object, size <= 16 KB
  asset_id uuid NULL REFERENCES project_assets(id) ON DELETE SET NULL
  file_id uuid NULL REFERENCES files(id) ON DELETE RESTRICT
  locked boolean NOT NULL DEFAULT false
  version integer NOT NULL DEFAULT 1     -- optimistic concurrency, 409 on mismatch
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
  created_at, updated_at, deleted_at
  INDEX (document_id, z) WHERE deleted_at IS NULL
  INDEX (file_id) WHERE file_id IS NOT NULL

canvas_versions
  id uuid PK, document_id REFERENCES canvas_documents ON DELETE CASCADE
  number integer NOT NULL, snapshot jsonb NOT NULL, note text NULL, created_by, created_at
  UNIQUE (document_id, number)

canvas_threads   (as plan_threads, 0054)
  id, document_id CASCADE, element_id uuid NULL REFERENCES canvas_elements ON DELETE SET NULL,
  x double precision NULL, y double precision NULL, made_on_version integer,
  created_by, created_at, resolved_at, resolved_by
canvas_comments  (as plan_comments)
  id, thread_id CASCADE, author_user_id CASCADE, body text CHECK length 1..2000,
  mentions uuid[] NOT NULL DEFAULT '{}', edited_at, deleted_at, hidden_at, created_at
  INDEX (thread_id, created_at)

canvas_exports   (as board_exports, 0024)
  id, document_id CASCADE, user_id CASCADE, format text CHECK IN ('png','jpg','pdf'),
  scope jsonb (frame ids or whole), status text CHECK IN ('queued','preparing','done','failed','cancelled'),
  stage text, progress_total, progress_done, file_id REFERENCES files ON DELETE SET NULL,
  error_code, created_at, finished_at
```

Limits (settings): elements per document, comment length, export pixels. Deletion: documents with the owner's projects; comments by a deleted member are kept as "removed account" (plan comments rule) or deleted per the J-10 rule for plan comments, whichever 0054 does, checked at build.

## 6. Video jobs (G-18, G-19, G-20)

```
video_jobs
  id uuid PK
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT
  project_id uuid NULL REFERENCES home_projects(id) ON DELETE SET NULL
  kind text NOT NULL CHECK IN ('ai_image_to_video','animation','walkthrough_browser','walkthrough_server')
  preset text NOT NULL           -- closed list in contracts per kind
  settings jsonb NOT NULL DEFAULT '{}'
  source_file_ids uuid[] NOT NULL DEFAULT '{}'
  source_plan_id uuid NULL REFERENCES home_plans(id) ON DELETE SET NULL, source_plan_version integer NULL
  status text NOT NULL DEFAULT 'queued' CHECK IN ('queued','preparing','rendering','encoding','done','failed','cancelled')
  stage text NULL, progress jsonb NOT NULL DEFAULT '{}'
  ai_run_id uuid NULL REFERENCES ai_runs(id) ON DELETE SET NULL
  capture_file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL
  output_file_id uuid NULL REFERENCES files(id) ON DELETE RESTRICT
  poster_file_id uuid NULL REFERENCES files(id) ON DELETE RESTRICT
  seconds numeric(5,2) NULL, width integer NULL, height integer NULL
  label_kind text NOT NULL CHECK IN ('ai','animation','animation_of_ai','model_walkthrough')
  parent_job_id uuid NULL REFERENCES video_jobs(id) ON DELETE SET NULL
  credits_charged integer NOT NULL DEFAULT 0 CHECK >= 0
  error_code text NULL, cancel_requested_at timestamptz NULL
  started_at, finished_at, created_at, updated_at, deleted_at
  CHECK (kind <> 'ai_image_to_video' OR ai_run_id IS NOT NULL OR status = 'queued')
  INDEX (user_id, created_at DESC) WHERE deleted_at IS NULL
  INDEX (status) WHERE status IN ('queued','preparing','rendering','encoding')
  UNIQUE (user_id, kind) WHERE status IN ('queued','preparing','rendering','encoding')  -- one active per kind
```

Output and poster files registered in `ai_file_is_owned_by_project()` (or a sibling function). Deletion: J-10 deletes jobs then files; J-52 sweep removes unsaved outputs by age.

## 7. Credits and subscriptions (G-24, D-G-10, MVP-D-002)

```
credit_accounts
  user_id uuid PK REFERENCES users(id) ON DELETE CASCADE
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0)
  updated_at

credit_ledger   (append-only by trigger, like audit_log_append_only)
  id uuid PK
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
  kind text NOT NULL CHECK IN ('grant','revoke','charge','refund','plan_allowance','top_up','expiry')
  amount integer NOT NULL CHECK (amount <> 0)
  balance_after integer NOT NULL CHECK (balance_after >= 0)
  ai_run_id uuid NULL REFERENCES ai_runs(id) ON DELETE SET NULL
  video_job_id uuid NULL REFERENCES video_jobs(id) ON DELETE SET NULL
  staff_id uuid NULL REFERENCES staff(id), reason text NULL
  idempotency_key text NOT NULL, created_at
  UNIQUE (user_id, idempotency_key)
  INDEX (user_id, created_at DESC)
  CHECK (kind NOT IN ('grant','revoke') OR (staff_id IS NOT NULL AND reason IS NOT NULL))

credit_prices
  capability text PK, credits integer NOT NULL CHECK >= 0, effective_from timestamptz, updated_by_staff_id

billing_plans, subscriptions, payment_events
  -- sketched only; built when MVP-D-002 records a payment provider.
  subscriptions: id, user_id, plan_id, status CHECK IN ('active','past_due','cancelled'),
                 current_period_start, current_period_end, provider_ref, created_at
  payment_events: id, provider, provider_event_id UNIQUE, payload_hash, received_at, processed_at
```

Charge flow: a reservation row is not needed; the gateway checks balance before create and the worker writes `charge` on success and nothing on an empty failure, in the same transaction that writes `credits_charged`. Account deletion: ledger rows go with the account (DPDP deletion), after any legal retention period counsel sets for paid transactions.

## 8. Plans (G-21, G-23): EXTEND

```
ALTER TABLE plan_exports DROP CONSTRAINT plan_exports_kind_ck;
ALTER TABLE plan_exports ADD CONSTRAINT plan_exports_kind_ck
  CHECK (kind IN ('sheets','spatial_snapshot','ifc','boq_xlsx'));
```

`PlanScene` additions are contract changes, not columns (`docs/12_FLOORPLAN_3D.md` section 8). Upload originals use file purpose `plan_source`, owned by the plan; `home_plans` gains `source_file_id uuid NULL REFERENCES files(id) ON DELETE SET NULL`.

## 9. Homepage curation (G-25)

```
curation_slots
  id uuid PK
  slot_key text NOT NULL CHECK ~ '^[a-z]+(\.[a-z_]+)+$'
  items jsonb NOT NULL CHECK jsonb_typeof = 'array'   -- [{kind, id}], validated by contracts
  status text NOT NULL DEFAULT 'draft' CHECK IN ('draft','scheduled','live','ended')
  starts_at, ends_at timestamptz NULL
  created_by_staff_id, approved_by_staff_id uuid NULL REFERENCES staff(id)
  created_at, updated_at
  CHECK (approved_by_staff_id IS NULL OR approved_by_staff_id <> created_by_staff_id)
  UNIQUE (slot_key) WHERE status = 'live'
```

## 10. Job failures (G-26)

```
job_failures
  id uuid PK, queue text NOT NULL, job_name text NOT NULL, job_id text NOT NULL,
  attempts smallint NOT NULL, error_class text NOT NULL, error_code text NULL,
  object_ref jsonb NOT NULL DEFAULT '{}'   -- ids only, never URLs or member text
  status text NOT NULL DEFAULT 'open' CHECK IN ('open','retried','discarded')
  handled_by_staff_id uuid NULL REFERENCES staff(id), created_at, handled_at
  INDEX (status, created_at DESC); INDEX (queue, job_name)
```

Retention: purge after a settings age (J-09 pattern).

## 11. File purposes (EXTEND `file_purpose` enum, own migration)

`canvas_asset`, `canvas_export`, `video_output`, `video_render`, `video_capture`, `video_poster`, `plan_source`. `files_size_ck` becomes purpose-aware (video and DXF caps from settings, images stay 15 MiB). Private-only constraint like `files_ai_engine_private_ck` for every video purpose.

## 12. Deletion-job coverage checklist

| Table | J-10 account deletion | J-15 bytes | Sweep |
|---|---|---|---|
| `project_members`, `project_assets` | cascade from `home_projects` | RESTRICT file FK released first | none |
| `canvas_*` | cascade from documents | RESTRICT on `canvas_elements.file_id` | `canvas_exports` by age |
| `video_jobs` | delete before files | yes | J-52 |
| `credit_*` | delete with account | n/a | none |
| `ai_runs` new columns | existing J-10 path | mask file via J-31 | J-31 |
| `collections`, `taxonomy_nodes`, `curation_slots` | staff data, not member | cover files are library files | J-35 unpublishes |
| `job_failures` | ids only | n/a | J-09 by age |

## approvals (migration 0093, Scenario 2 W0.04)

One append-only row per human decision on a subject at a version.

| Column | Meaning |
|---|---|
| `subject_kind` | `estimate` (a job's estimate), `plan_quote`, `execution` (a plan version approved for building), `redesign` (a room design version), `plan_version`, `design_version` |
| `subject_id`, `subject_version`, `subject_ref_id` | The subject, the exact version, and a related row (the redesign version, the quote's plan, the review). No foreign key, so erasure of the subject never touches this table. |
| `scope` | `commercial` (price and terms), `design`, `execution` |
| `decision` | `approved`, `rejected`, `withdrawn`, `superseded` |
| `approver_user_id`, `approver_role`, `approver_name_snapshot` | The person (users RESTRICT; users are tombstoned), `homeowner` or `professional`, and their name then. The name becomes `Former Tatva member` on erasure. |
| `wording_version`, `wording` | The versioned words the person agreed to. |
| `content_hash` | SHA-256 of the canonical JSON of the approved snapshot (`@tatva/core` approvals.ts). |
| `pins` | The versions the decision was made against (an estimate pins the job's design version; its plan pin is null). |
| `supersedes_id` | The previous row in the chain (subject, scope, approver role). Unique, so each row is followed once. The first row of a chain is unique too. |
| `home_project_id` | The subject's home project, or NULL when it had none (listed by the integrity report). SET NULL on erasure. |
| `backfilled` | Written by the worker for a decision made before the table existed. |

A freeze trigger allows only the two erasure changes. Grants: `tatva_app` SELECT and INSERT; `tatva_worker` SELECT, INSERT and UPDATE (the trigger still limits it); `tatva_admin` SELECT.

