# 13 Backend plan (G-05 to G-26)

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Facts carry paths (sources: `apps/api/src`, `packages/db/migrations`, and the audits in the session scratchpad). **Proposed** marks design. Migration, seed and contracts numbers are reserved at build time; at writing time the next free were migration 0071, seed 062, contracts 0.133.0 (master plan rule 3), but 0070 already exists (`0070_spatial_explain_capability.sql`), so G prompts must read `RESERVATIONS.md`, not this line.

DDL sketches: `docs/database/DATA_MODEL.md`. Routes: `docs/api/API_PLAN.md`.

## 1. Shape today

- NestJS monolith, global prefix `api/v1`, 41 feature modules, 528 routes, every route with an access policy, exact surface pinned by `apps/api/test/route-coverage.test.ts`.
- Postgres 16, forward-only SQL migrations (`packages/db/migrations`, runner `packages/db/src/migrator.ts`), hand-kept Drizzle mirror `packages/db/src/schema.ts`. No RLS; ownership is enforced inside queries (`packages/db/src/visibility.ts`, `modules/plans/plan-access.ts`).
- Valkey (Redis 8.2 on Railway) for sessions cache, rate limits and BullMQ.
- One worker process, five queues (`maintenance`, `ai`, `media`, `notifications`, `exports`).
- S3-compatible storage (SeaweedFS locally, one Railway bucket on staging for both roles).
- Staging only, Railway Singapore. Production has no services (D-RW-14).

The plan keeps this shape. The only new always-on service proposed is the realtime service under D-G-06, which needs the founder's approval.

## 2. Data model: entity by entity

Legend: **EXISTS** (use as is), **EXTEND** (add columns or enum values), **NEW** (proposed table). "G" is the prompt that does the work.

| Entity | Status | Tables today (migration) | Proposal | G |
|---|---|---|---|---|
| Users | EXISTS | `users`, `user_roles`, `sessions`, `consents` (0001 to 0004) | None. Roles stay `homeowner`, `professional`; staff stay separate (`staff`) | none |
| Workspaces | EXISTS in narrow sense | No team or organisation table. "Workspace" today means an AI Redesign project: `design_projects.kind = 'workspace'` (0067) | No team workspaces in G. A member's "workspace" is their list of projects. Team or studio accounts for professionals are a later decision, recorded as out of scope | none |
| Projects | EXTEND | Three concepts: `home_projects` (0048), `design_projects` (0026, kinds `design` and `workspace`), `home_plans` (0039); plus `projects` (0041, the homeowner and professional project record) | Per D-G-04 default: `home_projects` becomes the spine. Add `cover_file_id`, `room_count`, `last_activity_at`; link the others through `project_assets`. Stop-and-explain point in G-10 | G-10 |
| Project members (collaborators) | NEW | Per-object only: `plan_members` (0053, roles `editor`, `commenter`, `viewer`), `board_shares` (0015), `redesign_shares` (0065), named approval on `design_projects` (0065) | `project_members` with the same three roles as `plan_members`; object shares keep working for single-object links | G-10, G-15 |
| Project assets | NEW | Assets scattered: `files`, `board_items`, `redesign_versions`, `ai_run_outputs`, `home_plan_versions` | `project_assets`: polymorphic row (kind plus one typed FK column per kind, CHECK exactly one) with provenance (`source_kind`, `source_id`, `made_with_ai`, `licence_id`) | G-10 |
| Rooms | EXISTS | No rooms table: rooms live inside `PlanScene` (`home_plan_versions.scene`), `design_projects.room_type`, `room_photo_sets` (0045), `plan_room_links` (0052) | No rooms table. `project_assets.plan_room_id` (text, as `plan_room_links.plan_room_id`) tags an asset to a plan room | G-10 |
| Floor plans | EXISTS | `home_plans`, `home_plan_versions` (0039), `plan_exports` (0043, 0068), `spatial_captures` (0069) | EXTEND `plan_exports.kind` with `ifc`, `boq_xlsx`; file purpose `plan_source` | G-21, G-23 |
| Design versions | EXISTS | `design_versions` (0026), `redesign_versions` (0047, kinds `original`, `ai_redesign`, `copy`, `ai_edit`), `home_plan_versions` | None; `project_assets` points at the version rows | none |
| Collections (curated) | NEW | `studio_categories`, `studio_designs` (0025), `library_assets`, `content_licences` (0031), `tags`, `styles`, `file_tags` (0013, 0017) | Per D-G-02 default: `collections`, `collection_items`, `taxonomy_nodes`, `collection_spec_fields`; items point at `studio_designs` or `library_assets`, never copy images | G-05 |
| Collection assets | EXISTS plus NEW link | `studio_designs`, `library_assets`, `files` | `collection_items` is the link (section above) | G-05 |
| Saved items (member collections) | EXISTS | `boards`, `board_items` (0015) | Keep boards as the member's saved collections; G-07 "save" writes `board_items` | G-07 |
| Studio sessions | EXISTS | `design_projects` kind `workspace`, `workspace_specs`, `workspace_references`, `workspace_edits`, `workspace_turns` (0067); `design_assistant_sessions` (0036) | EXTEND `workspace_edits` writes (no writer today) | G-11, G-12 |
| Canvas documents | NEW | `board_canvases` (0024, `placements jsonb`, A4 boards) | Per D-G-05 default: `canvas_documents`; existing A4 boards migrate in as fixed-size frames | G-13 |
| Canvas elements | NEW | inside `board_canvases.placements` | `canvas_elements`, one row per element, with `z`, `parent_id` (groups and frames), `version`, `asset_id` | G-13 |
| Generated images | EXISTS | `ai_run_outputs` (0020, 0067) plus `files` (`ai_output`, `ai_master`) | None beyond the run columns in section 2.1 | G-11 |
| Generated videos | NEW | none | `video_jobs`; AI kind also an `ai_runs` row (`docs/11_ANIMATION_VIDEO.md` section 8) | G-18 |
| AI jobs | EXTEND | `ai_runs`, `ai_run_events`, `ai_usage`, `ai_prompts`, `ai_eval_*` | Add `project_id`, `negative_prompt`, `mask_file_id`, `credits_charged`; enum values `image_generate`, `image_outpaint`, `image_enhance`, `image_upscale`, `image_to_video` | G-11, G-18, G-24 |
| Furniture | EXISTS | `catalogue_products`, `catalogue_variants` (0050), `catalogue_variant_assets` | None for G; plan binding reads `catalogue_variants` dimensions | G-22 |
| Materials | EXISTS | `catalogue_finishes`, `catalogue_variant_finishes`, `catalogue_finish_maps` | None | G-22 |
| Comments | EXISTS for plans, NEW for canvas | `plan_threads`, `plan_comments`, `plan_comment_reads` (0054); `plan_review_comments` | `canvas_threads`, `canvas_comments` modelled on the plan pair (anchor is an element id or x, y on the document) | G-15 |
| Exports | EXISTS per domain, NEW for canvas | `board_exports` (0024), `plan_exports`, `redesign_exports` (0063) | `canvas_exports` in the same pattern (status, stage, progress, file, sweep) | G-15 |
| Credits | NEW | none (`ai_usage` is a quota counter, not a balance) | `credit_accounts`, `credit_ledger` (append-only), `credit_prices` | G-24 |
| Subscriptions | NEW, gated | none; no payment code (audit section 6) | `billing_plans`, `subscriptions`, `payment_events`; payment part gated on MVP-D-002 | G-24 |
| Homepage curation | NEW | none | `curation_slots` | G-25 |
| Job failures | NEW | BullMQ failed sets only | `job_failures` | G-26 |

### 2.1 AI run additions in one place
`ai_runs.project_id` (FK to `home_projects`, nullable), `ai_runs.negative_prompt`, `ai_runs.mask_file_id` (FK to `files`, RESTRICT like `workspace_edits.mask_file_id`), `ai_runs.credits_charged`. Mapping table: `docs/10_IMAGE_ENGINE.md` section 10.

### 2.2 Deletion coverage
Every NEW table must be covered by J-10 (`apps/worker/src/jobs/deletion.ts`) for account deletion and, where it holds files, by J-15 (`media/purge-files.ts`). The 0067 rule stands: file FKs that the engine owns are RESTRICT and `ai_file_is_owned_by_project()` must learn the new owners (`project_assets`, `canvas_elements`, `video_jobs`). Per-table notes are in `DATA_MODEL.md`.

## 3. Authentication and authorisation

Reuse everything; add no new auth mechanism.
- Members: phone OTP, opaque bearer token (`sessions.token_hash`), web cookie `__Host-tatva_member` with CSRF double submit on `@WebSession()` routes (`modules/auth/web-auth.controller.ts`, `common/access/access.guard.ts`).
- Staff: Argon2id plus TOTP, `staff_sessions`, roles `ops`, `support`, `super_admin` (`modules/staff`).
- Policies: `@Access({...})` on every route (`common/access/access.decorator.ts`); `AccessGuard` fails closed; `route-coverage.test.ts` fails CI on a route without a policy.
- Project roles: **Proposed** `project_members.role` in `editor`, `commenter`, `viewer`, the set already used by `plan_members` (0053). 0065 adds named approval of a redesign version and view-only links (`redesign_shares`); approval stays owner-only. A helper `projectAccess(actor, projectId, need)` in a new `modules/projects/project-access.ts` returns the effective role (owner, editor, commenter, viewer, none), modelled on `modules/plans/plan-access.ts`. Every project-scoped query joins it; a missing row answers 404 (never 403, so existence is not leaked), as plans do.
- Policy constants: one shared `common/access/policies.ts` for new modules instead of per-file copies (audit debt: at least 15 controllers copy `HOMEOWNER`, `ALL`, `OPS`).

- Scenario 2 W0.03 (29 Nov 2026): `projectAccess` is the only access check for plans, canvases, briefs and jobs on a home project.
  - `planAccess` resolves the role from the plan's project membership first. `plan_members` is a logged fallback that never widens access.
  - The `professional` project role adds the `job` need: steps and the job records linked to the project.
  - A job's `home_project_id` must be owned by its homeowner (409 PROJECT_MISMATCH).

- Scenario 2 W0.04 (29 Nov 2026): **the approvals record**, `approvals` (migration 0093), is the one history of human sign-offs.
  - **Writers.** `ApprovalsService.record` (`modules/projects`) writes one row per decision in the flow's own transaction:
    - estimate accept and decline;
    - plan quote accept and withdraw;
    - execution approve and withdraw;
    - redesign approve and withdraw;
    - the generic `POST /home-projects/:id/approvals` for plan and studio design versions.
  - **Hash.** `content_hash` is SHA-256 of `canonicalJson` of a snapshot built by `@tatva/core` approvals.ts, the same builders the backfill uses.
  - **Freeze rule.** A trigger refuses DELETE, and any UPDATE except the approver name becoming `Former Tatva member` and `home_project_id` clearing. `tatva_app` has INSERT and SELECT only.
  - **Superseding.** A newer approval writes a `superseded` row for the old one. Withdrawals and rejections are new rows that point at the previous one.
  - **Only people approve.** No module under `modules/ai`, `modules/workspace` or the design orchestrator imports the service; the guard test is `ai-never-approves`. The redesign approval routes live in `modules/projects` for that reason.

## 4. Storage and signed URLs

- Keep `packages/storage`: presigned POST upload with exact key, type and length, 10 minute TTL; signed GET, 5 minute default TTL; `ResponseContentType` forced; non-images as `attachment`.
- New purposes (Proposed): `canvas_export`, `canvas_asset` (member uploads placed on a canvas, through J-12), `video_output`, `video_render`, `video_capture`, `video_poster`, `plan_source`. `ai_mask` opened for client upload in G-11.
- Sniffing extended for MP4 and WebM (G-18) and DXF (text sniff: `0\nSECTION` header, G-21). PDF stays refused as an upload for general purposes; `plan_source` accepts PDF with its own sniff and is never rendered by the server except page 1 to a thumbnail.
- Per-purpose size caps replace the single 15 MiB `files_size_ck` for video and DXF purposes.
- Public delivery stays for portfolio images only. Collections (G-07) show licensed images through the same public read path (`modules/discovery/public-reads.controller.ts`) with `media.public_delivery.mode`; no member-private asset is ever public.
- Debt to close in G-26: both bucket roles point at one Railway bucket; object storage has no backup or versioning described (`docs/deploy.md`).

## 5. Queues

| Queue | Status | Concurrency | Jobs | G |
|---|---|---|---|---|
| `maintenance`, `ai`, `media`, `notifications`, `exports` | EXISTS | 1, 4, 2, 5, 1 (`apps/worker/src/main.ts`) | as audited | none |
| `video` | NEW | 1 | J-51 render and transcode, J-52 sweep on `maintenance` | G-18, G-19 |
| `canvas-export` | NEW | 1 | canvas PNG, JPG and PDF export | G-15 |
| Dead-letter handling | NEW | n/a | A `failed` handler on every worker (the `exports` worker has none today, `main.ts` line 583 onward) writes a `job_failures` row after the final attempt, sends Sentry, and the console shows counts | G-26 |

Rules for new jobs: deterministic jobId; claim the row `queued` to `preparing` before work (J-25, J-39 pattern); check `cancelled` between stages; a sweep per export kind; `removeOnFail` retention long enough for staff to look (setting).

Worker capacity: everything shares one Node process. G-18 and G-26 measure memory for encodes and PDFs and bring the founder a decision on splitting `video` and `exports` into a second worker service (stop-and-explain: new always-on service).

## 6. Realtime (D-G-06)

- Today: none by design; clients poll (`apps/mobile/src/lib/use-polling.ts`, one-poller hooks in the AI workspace, export polling).
- Default under D-G-06: Yjs documents served by a small Hocuspocus service on Railway, persisted to Postgres (`canvas_documents.ydoc_state bytea` plus snapshots to `canvas_elements`), presence and cursors in memory. Authentication: the service calls the API (`POST /api/v1/realtime/tickets`, short-lived ticket bound to user, document and role) instead of reading sessions itself.
- Until the founder approves the service: canvas saves are element-level PATCH with `version` checks (409 on conflict), and polling for comments. This keeps G-13 to G-15 shippable without realtime.

## 7. Indexing

- Every NEW table gets indexes for its FK columns used in lookups or cascades, plus the list query it serves (owner and `updated_at DESC` with `WHERE deleted_at IS NULL`).
- Existing unindexed FK columns found by a heuristic (audit `audit-api-db.md` section 3.3) that G-26 should verify against live `pg_indexes` and index if confirmed: `ai_runs.parent_run_id`, `redesign_versions.run_id`, `workspace_edits.run_id`, `workspace_turns.run_id`, `board_items.file_id`, `room_redesigns.source_file_id`, `redesign_exports.project_id`.
- `ai_runs.project_id` gets `(project_id, created_at DESC) WHERE deleted_at IS NULL`.
- Collections: trigram search on title through `pg_trgm` (extension exists); facet filters through `taxonomy_nodes` joins with composite indexes. Embedding similarity stays gated (D-VD-01, D-VD-02).
- Indexes on large existing tables are created `CONCURRENTLY` in a migration of their own (the migrator runs one transaction per file, so a concurrent index needs a file the migrator runs outside a transaction; G-26 checks whether the runner supports that and records it).

## 8. Audit logs

- `audit_log` is append-only by trigger (0001); `common/audit/audit.service.ts` writes inside the caller's transaction; staff writes need a `reason`; `admin-audit-coverage.e2e.test.ts` checks coverage.
- New staff actions (collections curation, provider routing, credit grants, homepage slots, moderation) all write audit rows with dotted names, for example `collections.item.add`, `ai.route.update`, `credits.grant`, `curation.slot.publish`.
- Member actions that change shared state (project member added or removed, canvas element deleted by an editor who is not the owner) also write audit rows.

## 9. Rate limits

- Token bucket in Valkey (`common/rate-limit/rate-limit.service.ts`); `@RateLimit({id, limit, windowS, key})` per route; `rate-limit-coverage.test.ts`. Fails open when Valkey is down except OTP.
- Every new create route carries an explicit `@RateLimit` with a bucket id named after the route (for example `canvas.element.write`, `video.job.create`), limits in `settings.limits.rate`, values set at build.
- AI and video creates also keep `ai.limits` quotas and `ai.max_active_runs_per_user`.
- **Proposed**: AI and video create routes use `consumeStrict` (fail closed), because failing open there spends money.

## 10. Usage tracking

- AI: `ai_runs.cost_paise`, `tokens_*`, `images_out`, `ai_usage` per member and capability, `infra/load/sql/ai-cost.sql`.
- Product analytics: `POST /events` into `analytics_events` with an event catalogue in `packages/contracts/src/events.ts` and `event-coverage.test.ts`. New events for every G journey step (discover, save, open in Studio, generate, place on canvas, make video, export), names added to the catalogue in the prompt that builds the step.
- Credits: `credit_ledger` is the usage record for members (G-24).

## 11. Error monitoring

- Sentry on API (5xx only, scrubbed), worker and mobile. **No Sentry on web** (`apps/web`); G-03 adds it (master plan phase A).
- Logs: pino JSON with route templates, never raw URLs; URLs in AI calls never logged (`packages/ai/src/redact.ts`).
- Missing (G-26): worker health check, queue metrics (counts of waiting, active, failed, delayed per queue through BullMQ `getJobCounts`, exposed to staff at `GET /admin/ops/queues`), envelope alert (deferred to "MB-11" in `docs/deploy.md`), runbooks for queue failure, provider outage, key rotation and storage restore (`docs/runbooks` has none).

## 12. Order of work

G-05 collections tables, G-10 spine (`project_assets`, `project_members`, `home_projects` columns), G-11 AI run columns and enum values, G-13 canvas tables, G-15 canvas comments and exports, G-18 video jobs and purposes, G-21 and G-23 plan export kinds, G-24 credits and subscriptions, G-25 curation, G-26 job failures and indexes. Each is its own migration with a header that states purpose, deletion coverage and rollback, as 0065 does.
