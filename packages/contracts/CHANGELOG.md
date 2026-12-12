# @tatva/contracts changelog

Records every contract change with date and reason (08 §1.18).

## Unreleased (12 December 2026, AHS-P05.1, the web 3D editor switch; version bump at merge)

- Conflict C9, option A (12 Dec 2026): `feature-flags.ts` redefines `editor_3d` as the web 3D editor switch (title "Web 3D editor", area House plans). It is now `built: true`, backed by `features.editor_3d#enabled` (seed 140, stored false), `requires: ['plan_generation']` and `testingDefault: false`, so local and staging keep the stored switch too and it resolves off in every environment until staff turn it on. No route, nothing in OpenAPI. Phone 3D gets its own switch in AHS-P08.2. `FeatureFlagDef.testingDefault`'s comment now also names a scope gate.

## Unreleased (12 December 2026, AHS-P10.3, harness evaluation schemas; version bump at merge)

- Additive, test support only: no route, nothing in OpenAPI, no stored column. New `AhsHarnessManifest` (the frozen evaluation set: `set`, `kind` `evaluation` or `test_fixture`, `frame` `piece_local_mm`, `frozen_at`, `authors`, `reviewers`, `blind_scorer`, `arm` `product`, `prompt_version`, `runs_per_command`, `sessions[]`), `AhsHarnessSession` (`family`, `start_params`, `commands[]`), `AhsHarnessCommand` (`category` `edit`, `route`, `clarify` or `adversarial`, `language`, `injection`, `text`, `expect`), `AhsHarnessExpect` (`proposal` with the expected part boxes, `tol_mm` at most 0.01, `preserve` and `after_params`; `route`; `question` with the accepted reasons), `AhsHarnessBox`, `AhsHarnessLock` (the SHA-256 of the manifest's raw bytes, kept beside it, never inside it) and `AhsHarnessToolCall`. Used by `@tatva/design` `scoreObservation` and `scripts/ai-eval.mjs ahs-harness`.

## Unreleased (12 December 2026, AHS-P09.4, profile ops in a part spec; version bump at merge)

- Additive, behind `features.part_model`; still `part-spec-1` (no `upgradePartSpec` step: every older spec parses and compiles unchanged). `PartOp` gains `sweep` `{ profile_id, path }` (2 to 64 points), `loft` `{ profile_ids, stations_mm }` (2 to 4 each) and `revolve` `{ profile_id, axis: 'z', segments: 16 | 32 | 64 }`. A profile is an id from the closed code-held library `profiles@1` (`PART_PROFILES`, `PART_PROFILE_IDS`), never coordinates; every shape is drawn from first principles with estimate sizes (no third-party profile library, D-AHS-12).
- New rule PS-17 in the `PartSpec` refinement (`profileOpIssue`): the profile must be of the op's kind (`edge`, `section`, `turning`); a sweep path's legs run along x, y or z, are longer than twice the profile's reach, lie in one horizontal plane when there is more than one, never turn back and never close (`sweepLegs`); loft stations start at 0, rise and match the profiles. `partBoxMm` boxes the new ops exactly in whole mm (`partOpBoxMm`, `sweepLegBox`).
- `GeometryCapabilities` gains required `sweep`, `loft` and `revolve` (TypeScript only, no route). Manifold declares all three (revolve native; sweep as mitred extrusions; loft as the hull of neighbouring convex sections); `ts-box` declares none. The compiler refuses an op the executor lacks with PS-16, or draws its box labelled "profile not shown" where the family allows it.

## Unreleased (12 December 2026, AHS-P03.5, piece exports: part GLB and STEP draft; version bump at merge)

- Additive, behind `features.part_model`. `PlanExportKind` gains `part_glb` and `step_draft` (`PartExportKind`). New route `POST /plans/{id}/exports/part` with `CreatePartExport` `{ kind, version, object_id }` (strict); 201 a new `PlanExport`, 200 the active export of the same piece and version. Read and remove through the existing `GET` and `DELETE /plans/{id}/exports/{exportId}`.
- `PlanExport` gains optional `object_id` and `label` (both present on a piece export only). `label` is `PART_EXPORT_LABELS[kind]`: "Geometry preview, not manufacturing-ready" for `part_glb`, "Draft solid, not engineering-approved" for `step_draft`. The same words are in the file and its download name.
- Access: any reader of the plan for `part_glb`; commenter, editor or owner for `step_draft` once it is offered (403 for a viewer). An older version needs history access. The file is made from the piece's finished Manifold preview only: none yet, or another piece exporting, answers `EXPORT_NOT_READY` (409); a failed preview, or one whose inspection fails the layer 2 checks, answers `GEOMETRY_FAILED` (422); a `step_draft` answers `INVALID_STATE` (409, `step_not_offered`) for every role while STEP is not offered. The signed link lives at most 300 seconds.
- `step_draft` is built but OFF (`MANIFOLD_CAPABILITIES.step` is false): the recorded founder decision D-AHS-02 says "STEP is not offered". The writer and its unit tests stay, so turning it on is that one value plus a decision record. The web card offers only the GLB.

## Unreleased (12 December 2026, AHS-P03.3, part inspection surfaced; version bump at merge)

- Additive, behind `features.part_model`. No new route. `GET /plans/{id}/parts` (`PartsView`): each piece gains `checks` (`PartInspectionView` or null), the piece's AHS-P02.8 part checks in plain words, computed by code on read (no Tatva AI call, nothing written). Layer 2 reads the newest built preview of the same spec; without one the summary is `could_not_check`.
- New `PartInspectionView` `{ object_id, summary, summary_text, label, checks_version, measured_from, layers, parts[], findings[] }`, `PartInspectionSummary` (`pass`, `needs_attention`, `could_not_check`), `PartInspectionRow` (per part: `name`, `role`, `size_mm` whole mm, `volume_mm3`, `watertight`, `contacts`, `intersections`), `PartInspectionFinding` (a `PartFinding`'s ids and numbers with `status`, `sentence` and `rule_line` written by code; the engine `message` is never copied) and `PART_PREVIEW_LABEL` ("Geometry preview, not manufacturing-ready").

## Unreleased (12 December 2026, AHS-P02.8, part checks, repair loop and validation records; version bump at merge)

- Additive, behind `features.part_model`. Route `POST /plans/{id}/parts/checks` (`PartChecksRequest` `{ version, object_ids }`, 1 to 20 pieces, strict; 200 `PartCheckReport`): the part checks of doc 20 layers 1 to 3, synchronous, any reader of the version, no Tatva AI call and nothing written. Layer 2 reads the inspection of a built preview of the same spec on the server, never from the body.
- `PartCheckReport` is redefined (it had no route and no stored rows): `{ status, checks_version, pieces[], findings[] }`, with `status` `pass`, `fail` or `incomplete` (no built preview yet). New `PartFinding` `{ id, rule_id, layer, severity, object_id, part_id, other_part_id, measured, allowed, unit, basis, source, message }`. `PartCheckFinding` (the compiler's) is unchanged.
- `PartProposalResult`: a proposal gains optional `checks` (its report on a copy of the plan) and `repairs` (0 to 2); a question gains optional `findings` and `repairs`, and the reason `checks_failed` (the checks still failed after the automatic repairs). Older stored answers still parse.
- `ApplyPartCommandsResult.validation_record_ids` is now filled by approve (one `validation_records` row per method, at most four); a person's own apply still answers an empty list.
- Error `PART_CHECKS_FAILED` (409): approve refused because a built preview of the proposal's spec failed a layer 2 part check; `details.finding_ids` lists the finding ids only. Nothing is applied and no record is written. With no preview built, approve proceeds and the inspection record says `incomplete`.
- `AiLimitsSetting` entries gain optional `repairs` (0 to 2), read for `part_model` only (`ai.limits.part_model.repairs`, absent means 2).
- `PART_CHECK_METHODS` and `PART_CHECK_METHOD_IDS`: the four draft methods of seed 128 with their versions and 42/05 layers.

## Unreleased (12 December 2026, AHS-P02.9, geometry job lifecycle, timeouts and switches; version bump at merge)

- Additive, behind `features.part_model`. No new route. `GeometryJob` gains `simplified` (boolean): true when the pure TypeScript `ts-box` executor built the preview because `geometry.executor_enabled` is off; the app labels it "Simplified 3D".
- New `AiPauseTarget`: every `AiCapability` plus `geom_eval` (the geometry preview job, which is not a capability and has no `ai_runs` row). `AiPausedCapabilitiesSetting`, the keys of `AiTimeoutsSetting`, `AdminAiSettings.paused_capabilities` and `AdminAiSettingsView.paused_capabilities` take it, so staff can pause geometry previews alone and set their timeout. Every value that parsed before still parses.
- New `GeometryExecutorEnabledSetting` (boolean, settings key `geometry.executor_enabled`, seed 129, false in every environment) and `DEFAULT_GEOM_EVAL_TIMEOUT_MS` (10,000 ms, an estimate, used while `ai.timeouts_ms.geom_eval` is absent).
- `POST /plans/{id}/geometry-jobs` answers 503 `AI_DISABLED` (`paused` or `capability_paused`) instead of queuing a new run while the kill switch is on, the monthly envelope is reached, `geom_eval` is paused, or (for a proposal preview) `part_model` is paused. A preview that is already built still answers.

## Unreleased (11 December 2026, AHS-P02.6, approve and reject a Tatva AI part proposal; version bump at merge)

- Additive, behind `features.part_model`. Routes `POST /plans/{id}/parts/proposals/{pid}/approve` (`ApprovePartProposal` `{ base_version }`, strict; `Idempotency-Key` required; 200 `ApplyPartCommandsResult`, one new plan version) and `POST /plans/{id}/parts/proposals/{pid}/reject` (`RejectPartProposal` `{ reason }`, a string of at most 200 characters or null; 204). Only the caller's own proposal, owner or editor of the plan. The proposal is read from its `part_model` run on the server, never from the body.
- Acceptance is recorded on the run (`ai_runs.reviewed_at`, `output.part_review`) and as an `ai_run_events` row with step `approve`; never in `approvals` (D-AHS-13).
- Error `PART_PROPOSAL_EXPIRED` (409): the proposal expired, was already reviewed, was made on another version, or no longer builds to the spec it showed. A stale base answers `DESIGN_VERSION_CONFLICT` (409), as `/parts/apply` does.

## Unreleased (12 December 2026, AHS-P04.1, table, desk and chair families; version bump at merge)

- Additive. `PartParamName` gains `return_length` (`desk@1`) and `seat_height`, `seat_depth`, `seat_width`, `back_height` and `seat_thickness` (`chair@1`), the new length keys of the generators in `@tatva/design`. Word params (`pedestal`, `return_side`, `cable_cutout`) and counts (`drawers`) are not lengths and are left out, so Tatva AI never proposes them.
- `PART_MODEL_STEP_JSON_SCHEMA` lists the six new names, so it no longer equals seed 127's applied `part_model` p2 row. That row is unchanged (the enum only grew). Seed 132 adds an inactive `part_model` p3 row with the same text and the current schema, and the API's draft version for `part_model` moves to p3.
- No route, schema shape or OpenAPI change: `PartFamily` already listed `desk` and `chair`, which now have generators, so `set_part_spec` and the part routes accept them (still behind `part_model`, off in production).

## Unreleased (11 December 2026, AHS-P04.4, shelves, storage and free cabinets; version bump at merge)

- Additive. `PartParamName` gains `overall_height`, `shelf_pitch` and `board_thickness`, the new length keys of the `shelf_unit@1`, `storage@1` and `free_cabinet@1` generators (`@tatva/design`). The enum is now the length keys of every family; a design test keeps them equal. The counts `shelves` and `drawers` are not lengths and are left out, so Tatva AI never proposes them.
- `PART_MODEL_STEP_JSON_SCHEMA` lists the three new names, so it no longer equals seed 120's applied `part_model` p1 row. That row is unchanged (the enum only grew, so its outputs still parse). Seed 127 adds an inactive `part_model` p2 row with the same text and the current schema, and the API's draft version for `part_model` moves to p2.
- No route, schema shape or OpenAPI change: `PartFamily` already listed the three families, which now have generators, so `set_part_spec` and the part routes accept them (still behind `part_model`, off in production).

## Unreleased (11 December 2026, AHS-P02.7 part C, Tatva AI proposal previews; version bump at merge)

- Additive, behind `features.part_model`. No new route. `GeometryJobRequest` gains optional `proposal_id` (uuid): `POST /plans/{id}/geometry-jobs` then builds the preview of the caller's own stored Tatva AI proposal for this plan (`ai_runs.output.part_proposal`), whose `base_version` and `object_id` must equal `version` and `object_id`. The server reads the spec from the run and recomputes its hash; the body still never carries a spec. Another member's proposal, another plan's, a question or another piece answers 404; an expired proposal answers 409 `EXPIRED` and queues nothing.
- `GeometryJob` gains `proposal_id` (null for a piece's stored spec). A proposal's rows are seen only by its author in the list, the read and the cancel.
- `PartPreviewQuery` gains optional `proposal_id`: `GET /plans/{id}/parts/{objectId}/preview.glb` then answers the author's built proposal preview. Without it, the route serves only a stored spec's preview, never a proposal's.
- `POST /plans/{id}/parts/proposals` now also queues the stored proposal's preview, best effort (a failure is logged and never fails the 201; a replay queues nothing).

## Unreleased (11 December 2026, AHS-P03.6, part changes in version compare; version bump at merge)

- Additive. `PlanComparison.parts` (optional): one `PlanPartComparison` per modelled piece whose part spec differs by value between the two plans, sorted by `object_id`: `object_id`, `label`, `change` (`added_spec`, `removed_spec` or `changed`), `family_before` and `family_after`, `family_version_before` and `family_version_after`, `spec_hash_before` and `spec_hash_after` (the `specHash` content address, null on the side without a spec) and `rows` (`PartDiffRow[]` from `diffPartSpecs`).
- Absent when neither plan models a piece, so every older comparison is unchanged. `GET /plans/{id}/compare` and `GET /plans/compare` leave it out while `part_model` is off. No new route.
- `PlanComparison` moved from `plan.ts` to `plan-compare.ts` (it now references `PartDiffRow`, and `plan-parts.ts` imports `plan.ts`). The export from `@tatva/contracts` is unchanged.

## Unreleased (11 December 2026, AHS-P02.7 part B, part proposal routes and `part_model`; version bump at merge)

- Additive. `AiCapability` gains `part_model` (migration 0130); `AiCapabilitiesSetting` gains `part_model` (optional, missing reads as off); `PlanAiInlineCapability` gains `part_model`. Seed 120 stores it off with a limit (an estimate), the fake adapter route in region local, and an inactive `p1` prompt row whose schema equals `PART_MODEL_STEP_JSON_SCHEMA`. Staff set a real route per environment.
- `normalisePartModelStep` moved from `@tatva/design` to here (still re-exported by `@tatva/design`) so the `@tatva/ai` copy step shares it.
- `plan-parts.ts`: `PartProposalRequest` (`base_version`, `object_id`, `message`), `PartProposalQuestionReason` and `PartProposalResult`, a union of `proposal` (`PartSpecProposal` plus a code-written `summary`), `question` (`run_id`, `reason`, `question`, `rule`) and `route` (`placement`). Deviation recorded: the route answers this wrapper, not a bare `PartSpecProposal`, because a step may be a question or a placement route. No preview or job field: the geometry preview attaches after AHS-P02.4.
- Routes: `POST /plans/{id}/parts/proposals` (owner or editor, `Idempotency-Key` required, AI write rate L-41; 201) and `GET /plans/{id}/parts/proposals/{pid}` (the caller's own run for this plan). 404 while `features.part_model` is off; `AI_DISABLED` while `ai.capabilities.part_model` is off. Nothing is applied: approval is AHS-P02.6.

## Unreleased (11 December 2026, AHS-P02.4, geometry previews; version bump at merge)

- Additive, behind `features.part_model`. Routes `POST /plans/{id}/geometry-jobs` (202 queued, or 200 when a built preview of the same spec answers; body `GeometryJobRequest` `{ version, object_id }`, strict, never a spec or a program), `GET /plans/{id}/geometry-jobs` (`GeometryJobsQuery`, `GeometryJobList`, 20 a page), `GET /plans/{id}/geometry-jobs/{jid}`, `DELETE /plans/{id}/geometry-jobs/{jid}` (202; 409 `AI_RUN_NOT_CANCELLABLE` once ended) and `GET /plans/{id}/parts/{objectId}/preview.glb` (`PartPreviewQuery`; 302 to a 5-minute signed link).
- Error `GEOMETRY_FAILED` (422).
- `FilePurpose` gains `geometry_preview`: server-only and never served by `/files` (`NEVER_SERVED_PURPOSES`).
- `GeometryEvalSetting` and `DEFAULT_GEOMETRY_EVAL` (`geometry.eval`, `{ concurrency: 2 }`, seed 119).

## Unreleased (11 December 2026, AHS-P03.2, part dimension and transform edits with diffs; version bump at merge)

- Additive. `PartDiffRow` keeps `part_id`, `change` and `fields` and gains `bbox_before` and `bbox_after` (`PartBoxMm`, the part's box in the piece's local frame from `partBoxMm`, null for an added or removed part), `params_changed` (the changed family params declared as driving that part) and `finish_before` and `finish_after`. No route returned or stored `PartDiffRow` before this change.
- `PieceChange`: the piece's envelope before and after, its place (`x_mm`, `y_mm`, `rotation_deg`) before and after, `spec_changed`, `footprint_changed` and `clearance_shortfall` (null when the footprint did not change).
- `PART_COMMAND_TYPES` gains `set_part_dimension` (`furniture_id`, `part_id`, `axis` x, y or z, `value_mm` a whole number from 0 to `PART_DIMENSION_MAX_MM` 6,000, an estimate). Code rewrites it as `edit_part_params` on the single param that drives that part's size on that axis; none or several is refused `PART_SPEC_INVALID` with rule `part.no_driving_param`.
- `PART_APPLY_COMMAND_TYPES`, `MoveFurnitureInput`, `RotateFurnitureInput` and `PartApplyCommandInput`: `POST /plans/{id}/parts/apply` also takes the plan's own `move_furniture` and `rotate_furniture` (keyed by `id`) on a piece with a part spec. They never change the spec. Adding, resizing and removing a piece still answer `part.route_placement`.
- `ApplyPartCommandsResult` gains `diff` (`PartDiffRow[]`, from `base_version`) and `piece` (`PieceChange` or null). A replay with the same `Idempotency-Key` answers the same rows, recomputed from the two stored versions. Still behind `part_model` (404 while off).

## Unreleased (11 December 2026, AHS-P02.7 part A, part proposal tools; version bump at merge)

- Additive. `PlanToolName` and `PlanToolCall` gain `propose_part_spec` (`object_id`, `family`, `changes`) and `propose_part_edit` (`object_id`, `changes`, `preserve`). Each change is `{ param: PartParamName, value: PlanStatedLength }`, so a length always carries the person's words. Both are left out of the `plan_edit` `p2` schema, and the plan assistant's tool mapper refuses them.
- `PartModelStep` (the `part_model` `p1` output: `reply`, `ask`, at most one tool call, `route` `placement` or null, `flags`), `PART_MODEL_TOOLS`, `PartParamName` (the `table@1` keys), `PartParamChange`.
- `relaxedJsonSchema` and `PART_MODEL_STEP_JSON_SCHEMA`: the schema sent to a model, without length and range limits and with `anyOf` for `oneOf`. Zod re-validates on the way back. No capability, route or prompt row yet (part B).

## Unreleased (11 December 2026, AHS-P03.1, part hierarchy; version bump at merge)

- Additive. `PartSpecPart.parent` (optional, `PartId` or null; absent reads as null). A spec written before it parses and hashes unchanged: the key is never added on parse.
- Rule PS-13 in `PartSpec`: a parent names an earlier part of the same spec (so missing, self, forward and cyclic parents are refused alike), and a chain is at most `PART_SPEC_MAX_DEPTH` (4, an estimate) parts deep. Several roots are allowed.
- `GET /plans/{id}/parts` returns `parent` for each part through the existing `PartSpec`; no new route.

## Unreleased (11 December 2026, AHS-P02.5 part B, part routes; version bump at merge)

- Additive. `plan-parts.ts`: `PartsQuery`, `PartsView`, `PART_COMMAND_TYPES`, `PartCommandInput` (the four part commands, strict), `ApplyPartCommands` (`base_version`, `object_id`, up to 20 commands; the type is checked against the allow-list by the server so a placement command answers a pointer, not a bare validation failure) and `ApplyPartCommandsResult` (`version`, `validation_record_ids`, empty until AHS-P02.8).
- Error `PART_SPEC_INVALID` (422, details `{ rule, param }`, never the submitted value).
- Routes: `GET /plans/{id}/parts` (any reader) and `POST /plans/{id}/parts/apply` (owner or editor, `Idempotency-Key` required, one new plan version). 404 while `part_model` is off.
- Feature switch `part_model`: built, backed by `features.part_model` (seed 117, stored off). Off in production; on in staging, a testing environment.
- A plain plan save (`PUT /plans/{id}`) and a new plan (`POST /plans`) never write `part_spec`: the server carries the stored spec (and the size it made) for the same piece id and drops any other. A part spec changes only through `/parts/apply`.

## Unreleased (11 December 2026, AHS-P02.1 and AHS-P02.2, geometry port and part spec; version bump at merge)

- Additive. `geometry.ts` (AHS-P02.1): the engine-agnostic `GeometryExecutor` port. It holds:
  - `GeometryJobInput`, `ExecutorLimits` with defaults, `InspectionReport`, `GeometryResult`, `GeometryErrorCode` and `GeometryCapabilities`;
  - `executorAllowedIn`, which refuses the fake executor in staging and production.
  - No route and no runtime caller.
- Additive. `plan.ts` (AHS-P02.2, D-AHS-03): `PART_SPEC_SCHEMA` `part-spec-1`, `PartSpec`, `PartSpecPart`, `PartOp`, `PartFrame`, `PartId`, `PartRole`, `PartFamily`, `PartSpecParams`, `partBoxMm` and `partSpecUnionMm`.
  - `PlanFurniture` gains an optional `part_spec`. Plan-2 keeps its schema, following the precedent of `cabinet_runs`.
  - Part ids are not in the plan-wide id set.
  - Rules PS-01, PS-02, PS-04 and PS-05 are enforced, and every message starts with its rule id.
- Additive. `plan-parts.ts`: `PartSpecProposalInput` (family and params only, so `parts` is refused), `PartDiffRow`, `PartSpecProposal`, `GeometryJob`, `GeometryJobStatus`, `PartCheckFinding` and `PartCheckReport`. No route yet.
- Feature switch `part_model`: not built and off everywhere.
- Deploy order: no route writes `part_spec` while `part_model` is off. Correction (AHS-P02.5 part B): as first merged, a crafted plain scene save could still store the key; part B closes that (see the entry above).

## Unreleased (8 December 2026, MVP-T11, server version; version bump at merge)

- Additive. `platform.ts`: `ServerVersion` (`commit`, a 7 to 40 character lower-case hex id or null;
  `migration`, the newest applied `{ version, name }` from `schema_migrations` or null when it cannot
  be read). Named `ServerVersion` because `AppVersion` is the mobile build number already.
- Route: `GET /version` (no session; kept open during maintenance; 60 a minute per address;
  `Cache-Control: public, max-age=30`). No secret, host or address in the answer; a commit value
  that is not a hex id is reported as null.
- Migration 0126 grants `SELECT` on `schema_migrations` to `tatva_app` (read only).

## Unreleased (4 December 2026, Scenario 2 W4.06, SMS notices; version bump at merge)

- Additive. `notifications.ts`: `PreferenceChannel` gains `sms`; `SmsTarget` (`phone_last4`, four
  digits, never the whole number); `NotificationPreferences` gains optional `sms_available` and `sms`
  (null when SMS notices are off); `PreferencesQuery.channels` takes `email`, `sms` or `email,sms`
  (a build that sends `email` keeps its old answer, D-S2-4608); `NoticeChannelsSetting` gains an
  optional `sms` part (`codes`, `send_delay_min`); `SmsStatusAck` (`{ ok: true }`).
- Route: `POST /webhooks/msg91/sms-status` (no session; shared secret in `x-tatva-webhook-secret`;
  200 for every report once the secret matches, unknown ids ignored; 401 on a missing or wrong
  secret or with SMS notices off; JSON only). Payload shape assumed until D-RM-10 (D-S2-4607).
- Events: `notification_pref_changed.channel` and `notification_sent.channel` take `sms`. No number
  in any event.
- No new NTF code. Real sending waits on D-RM-10 (DLT templates and the auth key).

## Unreleased (4 December 2026, Scenario 2 W4.05, email notices; version bump at merge)

- Additive. `notifications.ts`: `PreferenceChannel` (`push`, `email`) for `PreferenceGroup.channel`;
  `EmailStatus` (none, pending, expired, verified, problem) and `NoticeEmail` (`address`, `status`);
  `NotificationPreferences` gains optional `email_available` and `email` (null when email notices
  are off); `PreferencesQuery.channels` (`email`, opt-in, so installed builds that parse strictly see
  no change, D-S2-4508); `UpdatePreferences` items gain optional `channel` (default push);
  `SetNoticeEmail`, `VerifyNoticeEmail` and `NoticeChannelsSetting`.
- Routes: `PUT /me/email` (202, pending; the worker mails a code) and `POST /me/email/verify` (200,
  verified; 400 on `token` for a wrong or expired code). Both answer 404 while EMAIL_PROVIDER is
  disabled (D-S2-4502).
- Events: `notification_pref_changed.channel` and `notification_sent.channel` are push or email;
  `notification_sent.platform` is optional. No address in any event.
- No new NTF code. Email provider D-RM-10 is not decided: only a fake test sender and a disabled
  sender exist.

## Unreleased (4 December 2026, Scenario 2 W4.03, controlled job closure; version bump at merge)

- Additive for the shapes. `project-record.ts`: `CloseProjectBody`, `ClosureItemKind`,
  `ClosureItem`, `CloseBlockedItem`, `ProjectClosure` and the pure helper `projectClosureItems`.
  `AdminProjectRecord.closure` (null until handover is first requested). `ProjectEventKind` gains
  `project_closed` (its fallback line says the job closed and nothing about money).
  `approvals.ts`: `ApprovalSubjectKind` gains `handover` (not a generic kind). Not additive for
  installed builds, as with the earlier W4 event kinds: a build without this release parses
  `MessageList` and the home project approvals list strictly, so a page holding a `project_closed`
  card or a `handover` approval fails to load there until the app is updated. Event `project_closed` (`project_id`, `approval_id`; ids only). `@tatva/core`:
  `HANDOVER_ACCEPT_WORDING_VERSION` (`handover-accept-v1`), `handoverAcceptWording`,
  `handoverSnapshot`.
- Routes: `POST /projects/{id}/close` (homeowner; 409 PROJECT_STATE `close_blocked` with
  `details.items` of kind, id and status; ESTIMATE_STALE for another accepted version or pack
  hash, which is 409 as for estimate accept, D-S2-4303) and `GET /projects/{id}/closure` (either
  side).
- Behaviour: a closed job refuses every write route with 409 PROJECT_STATE (reason `closed`); the
  pack export and download keep working. A closed job no longer counts as open, so the
  conversation can start a new job.
- Notice: NTF-41 job closed (to the professional), messages group. Codes stay two digits
  (D-S2-4209).

## Unreleased (4 December 2026, Scenario 2 W4.02, handover; version bump at merge)

- Additive for the shapes; one behaviour change. `project-record.ts`: `HANDOVER_NOTE_MAX`,
  `HANDOVER_LINE_NOTE_MAX`, `PROJECT_EXPORTS_PER_DAY`, `HandoverResult`, `RequestHandoverBody`,
  `WithdrawHandoverBody`, `CheckHandoverLineBody`, `HandoverBlockingReason`,
  `HandoverBlockingItem`, `HandoverLine`, `HandoverRoom`, `HandoverOutstandingKind`,
  `HandoverOutstandingItem`, `HandoverApproval`, `HandoverDocument`, `HandoverIssue`,
  `HandoverMilestone`, `HandoverSummary`, `ProjectExportStatus`, `ProjectExportStage`,
  `ProjectExport`, `CreateProjectExportBody`, and the pure helpers `handoverNoMoneyLine`,
  `handoverChangedInVersion`, `handoverOutstanding`, `handoverRooms`, `handoverPackFileName`.
  `AdminProjectRecord.handover` (null until handover is first requested). `ProjectEventKind` gains
  `handover_requested`, `handover_line_checked`, `handover_withdrawn`, `handover_returned`.
  `OPEN_PROJECT_STATUSES` now includes `handover` (a job in handover is open: one open job per
  conversation). `files.ts`: purpose `project_export` (server only). Events `handover_requested`,
  `handover_withdrawn`, `project_export_requested`. `Project` and `ProjectNeed` are unchanged.
- Routes: `POST /projects/{id}/handover/request`, `POST /projects/{id}/handover/withdraw`,
  `PUT /projects/{id}/handover/lines/{lineKey}`, `GET /projects/{id}/handover`,
  `POST /projects/{id}/exports` (202), `GET /projects/{id}/exports/{exportId}`.
- Notices: NTF-99 handover requested (to the homeowner), NTF-40 handover pack ready (to whoever
  asked), both in the messages group. Codes stay two digits (D-S2-4209).

## Unreleased (4 December 2026, Scenario 2 W4.01, snag list; version bump at merge)

- Additive only. `project-record.ts`: `IssueKind`, `IssueSeverity`, `IssueStatus`, `IssueFilter`,
  `EvidenceRole`, `IssueRoom`, `ProjectIssue`, `IssueListQuery`, `IssueList`, `IssueStatusChange`,
  `IssueDetail`, `RaiseIssueBody`, `PatchIssueBody`, `FixIssueBody`, `ReopenIssueBody`,
  `AdminOverdueIssue`, `AdminOverdueIssueQuery`, `AdminOverdueIssueList`;
  `AdminProjectRecord.issues`. `ProjectEventKind` gains `issue_raised`, `issue_updated`,
  `issue_fixed`, `issue_accepted`, `issue_reopened`, `milestone_issue_raised`;
  `ProjectEventCardPayload` gains optional `issue_id`, `issue_title`. `NudgeProjectBody` gains
  `issue_id` (at most one target). `safety.ts`: report target `project`; `admin-ops.ts`:
  `AdminReportTarget` type `project`. Events `issue_raised`, `issue_fixed`, `issue_accepted`,
  `issue_reopened`.
- Routes: `GET`/`POST /projects/{id}/issues`, `GET`/`PATCH /projects/{id}/issues/{iid}`,
  `POST /projects/{id}/issues/{iid}/start|fix|accept|reopen`, `GET /admin/projects/overdue-issues`.

## Unreleased (4 December 2026, Scenario 2 W4.04, agreed milestones; version bump at merge)

- Additive only. `project-record.ts`: `MilestoneStatus`, `EstimateMilestoneInput`,
  `EstimateMilestone`, `milestoneIssues`, `daysBetween`, `MilestoneSlip`, `MilestoneDateChange`,
  `MilestoneEvidence`, `Milestone`, `MilestoneList`, `MilestoneDetail`, `StartMilestoneBody`,
  `SubmitMilestoneBody`, `ConfirmMilestoneBody`, `MoveMilestoneBody`, `AddEvidenceBody`,
  `ProjectEvidence`, `NudgeProjectBody`. `EstimateDraftBody.milestones` (optional),
  `Estimate.milestones`, `AdminProjectRecord.milestones`. `ProjectEventKind` gains
  `milestone_started`, `milestone_submitted`, `milestone_confirmed`, `milestone_date_moved`,
  `evidence_added`; `ProjectEventCardPayload` gains optional `milestone_id`, `milestone_title`,
  `from_date`, `to_date`. `approvals.ts`: subject kind `milestone`. `files.ts`: purpose
  `project_evidence`. Events `milestone_submitted`, `milestone_confirmed`, `milestone_date_moved`.
- Routes: `GET /projects/{id}/milestones`, `GET /projects/{id}/milestones/{mid}`,
  `POST /projects/{id}/milestones/{mid}/start|submit|move|confirm`, `POST /projects/{id}/evidence`;
  `POST /projects/{id}/nudge` takes an optional body `{ milestone_id }`.

## Unreleased (3 December 2026, Scenario 2 W3.07, estimate staleness; version bump at merge)

- Additive only. `project-record.ts`: `StaleLine`, `StaleSpec`, `EstimateStaleness`.
- Routes: `GET /projects/{id}/estimates/{v}/staleness`,
  `POST /projects/{id}/estimates/draft/recalculate-from-plan`. `ESTIMATE_STALE` details may carry
  `reason` `plan_changed` or `newer_version`.

## Unreleased (3 December 2026, Scenario 2 W3.04, wardrobe designer; version bump at merge)

- Additive only. `plan.ts`: `CabinetModuleKind` gains `wardrobe`; `WardrobeInside`;
  `PlanCabinetModule` gains optional `inside` and `loft_mm`; `PlanCabinetRun` gains optional
  `family` (`kitchen`, `wardrobe`), `shutter` (`hinged`, `sliding`), `height_mm`, `depth_mm`.
- `cabinets.ts`: `CabinetsQuery.family`; `CabinetScheduleRow.inner` (optional); hardware items
  `sliding_track` and `hanging_rail`.
## Unreleased (3 December 2026, Scenario 2 W3.05, wall panel designer; version bump at merge)

- Additive only. `plan.ts`: `PanelFamily`, `PlanPanelDesign`, optional `PlanScene.panel_designs`
  (ids unique with the rest of the plan, level checked), `PlanLimits.panel_designs` (48).
- `panels.ts`: `PanelPiece`, `PanelScheduleRow`, `PanelDesignView`, `PanelsView`, `PanelsQuery`,
  `SavePanels`. `BoqCategory` gains `panels`. Error `PANELS_INVALID`. Feature flag `plan_panels`.
- Routes: `GET` and `PUT /plans/{id}/panels`, `GET /plans/{id}/panels/{panelId}/profile.dxf`.
## Unreleased (3 December 2026, Scenario 2 W3.06, plan-derived estimates; version bump at merge)

- Additive only. `project-record.ts`: `LineSource` gains kind `plan` (plan_id, plan_version,
  boq_line_id, caution, rate_card_id, band); `FillFromPlan`, `FillFromPlanSkip`,
  `FillFromPlanResult`. Feature flag `estimate_fill_from_plan`.
- Route: `POST /projects/{id}/estimates/draft/fill-from-plan`.

## Unreleased (3 December 2026, Scenario 2 W3.03, modular kitchen cabinets; version bump at merge)

- Additive only. `plan.ts`: `CabinetModuleKind`, `PlanCabinetModule`, `CabinetCarcass`,
  `PlanCabinetRun`; optional `PlanScene.cabinet_runs` (ids unique with the rest of the plan, level
  checked; a missing wall is allowed and read as an orphan finding); `PlanLimits.cabinet_runs` (24)
  and `cabinet_modules` (40).
- `cabinets.ts`: `CabinetRunState`, `CabinetRunView`, `CabinetScheduleRow`, `CabinetEdges`,
  `CabinetPart`, `CabinetHardwareLine`, `CabinetSheetCount`, `CabinetsView`, `CabinetsQuery`,
  `SaveCabinets`, `FillCabinetRun`, `FillCabinetResult`, `CreateCabinetScheduleExport`,
  `CUT_LIST_COLUMNS`, `HARDWARE_CSV_COLUMNS`.
- `PlanExportKind` gains `cabinet_schedule`; `BoqCategory` gains `cabinets`. Error `MODULES_INVALID`.
- Routes: `GET` and `PUT /plans/{id}/cabinets`, `POST /plans/{id}/cabinets/fill`,
  `GET /plans/{id}/cabinets/cut-list.csv`, `GET /plans/{id}/cabinets/hardware.csv`,
  `POST /plans/{id}/exports/cabinet-schedule`. Feature flag `plan_modules`.

## Unreleased (3 December 2026, Scenario 2 W3.02, physical sample approval; version bump at merge)

- `specification.ts`: `SpecSampleState`, `SpecSample`, `SpecSampleRecordIn`; `SpecificationLine`
  gains `sample_state` and `sample`; `SpecificationList` gains `project_id`, `can_write` and
  `can_decide_samples` (required fields on a response: clients read them).
- `approvals.ts`: subject kind `sample`, scope `material`; `ApprovalCreate` takes `sample` with
  scope `material` and an optional `reason` (required to reject a sample).
- `files.ts`: purpose `spec_sample`. Errors: `FILE_NOT_ALLOWED`, `SAMPLE_ALREADY_RECORDED`,
  `SAMPLE_PHOTO_REQUIRED`, `SAMPLE_STALE`, `SAMPLE_NO_PROJECT`, `SAMPLE_PENDING`, `SAMPLE_DECIDED`,
  `SPEC_SAMPLE_REQUIRED`, `SPEC_HAS_SAMPLES`.
- Routes: `POST /plans/{id}/specification/lines/{lineId}/samples`,
  `PUT /plans/{id}/specification/lines/{lineId}/samples/{sampleId}/record`,
  `POST /plans/{id}/specification/lines/{lineId}/lock`.

## Unreleased (3 December 2026, Scenario 2 W3.01, exact product specification; version bump at merge)

- Additive only. `specification.ts`: `SpecSubjectKind`, `SPEC_SUBJECT_SURFACE`, `SpecColourSystem`,
  `SpecSourceKind`, `SpecLineState`, `SpecColourIn` with `colourSourceProblem`, `SpecColour`,
  `SpecColourList`, `SpecColourQuery`, `SpecificationLineIn` (exactly one of variant, finish,
  colour), `SpecProduct`, `SpecificationLine`, `SpecSubject`, `SpecificationList`,
  `SpecOptionsQuery`, `SpecOptions`, `SPEC_CSV_COLUMNS`.
- Routes: `GET /plans/{id}/specification`, `GET /plans/{id}/specification.csv`,
  `GET /plans/{id}/specification/options`, `PUT` and `DELETE /plans/{id}/specification/lines/{lineId}`,
  staff `GET` and `POST /admin/studio/catalogue/colours`.
- Errors: `SPEC_CODE_UNSOURCED`, `SPEC_EXACT_REQUIRED`, `SPEC_SURFACE_MISMATCH`,
  `SPEC_PRODUCT_RETIRED`, `SPEC_PRODUCT_NOT_FOUND`, `SPEC_SUBJECT_NOT_FOUND` (422), `SPEC_LOCKED`,
  `SPEC_STALE` (409). Flag `plan_specification` (`features.plan_specification`, seed 111, off);
  flag owners with `features.`: 64. OpenAPI regenerated.

## Unreleased (3 December 2026, Scenario 2 W2.10, combined A3 drawing set; version bump at merge)

- Additive only. `PlanExportKind` gains `a3_set`. `A3SetInclude` (`plans`, `elevations`,
  `sections`, `rcp`, `schedules`) and `CreateA3Set` (`version` optional, `issue_id` optional,
  `include`) for `POST /plans/{id}/exports/a3-set` (201 new, 200 the active one; 403 a viewer or
  commenter, 404 no access or exports off, 409 `PLAN_VERSION_NOT_FOUND`, 422 `A3_SET_EMPTY` or
  `ISSUE_NOT_FOR_VERSION`). `PlanExport` gains optional `issue_id` (set on a3_set rows only).
- Errors `A3_SET_EMPTY` (422) and `ISSUE_NOT_FOR_VERSION` (422). OpenAPI: the new path and the
  `PlanExport` schema; regenerated.

## Unreleased (2 December 2026, Scenario 2 W2.09, real 3D furniture; version bump at merge)

- Additive only. `VariantModelsQuery` (`ids`, 1 to 50 comma-separated uuids), `VariantModel`
  (`variant_id`, `asset_id`, five-minute `url` and `url_expires_at`, `bbox_mm`, `licence`,
  `attribution`, `redistribution`), `VariantModelRefusal` (`size_mismatch`) and `VariantModelList`
  (`data`, `refused`) for `GET /catalogue/variants/models` (session; 404 while the catalogue is off).
- `PlanGlbQuery` (`version`, optional) for `GET /plans/{id}/exports/glb` (model/gltf-binary; 404 for
  a plan the caller cannot read, 413 when embedded models exceed the export budget).



## Unreleased (2 Dec 2026, prompt AI3-14; version bump at merge)

- Studio layout. Additive only; no schema, route or payload changed.
- `feature-flags.ts`: flag `studio_ux` (`features.studio_ux`, requires `ai_workspace`; seed 110
  stores it off, no testingDefault like its neighbours). Flag owners with `features.`: 62 on this
  branch (63 once AI3-12's `dataset_signals` merges too).
- OpenAPI: regenerated; only the flag id lists gain `studio_ux`.
## Unreleased (2 Dec 2026, prompt AI3-12; version bump at merge)

- Dataset signals and the AI3 acceptance set. Additive only; no existing field changed or removed,
  and no payload an installed phone parses gains a field.
- `dataset-signals.ts` (new): `RevisionReasonCode` (42/03 section 3: `client_request`, `clearance`,
  `budget`, `style`, `error_fix`, `validator`) with `REVISION_REASON_LABELS`, `RevisionObjectKind`,
  `DatasetConsentState`, `DatasetConsentBasis`, the versioned picker words
  (`REVISION_REASON_CONSENT_VERSION`, `REVISION_REASON_PROMPT`, `REVISION_REASON_CONSENT_WORDS`,
  PROPOSED until counsel), `AI_EVALUATION_PURPOSE`, `PREFERENCE_PAIR_CONSENT_VERSION`, the strict
  `CreateRevisionReason` (one code, no free text) and `DesignRevisionView`; the acceptance set
  schemas `Ai3AcceptanceManifest`, `Ai3AcceptanceCase` and `Ai3AcceptanceCaseResult` (T1 to T7 of
  42/08 section 3).
- `feature-flags.ts`: flag `dataset_signals` (`features.dataset_signals`, `testingDefault: false`
  because it is a consent gate; seed 109 stores it off). Flag owners with `features.`: 62.
- OpenAPI: `POST /design/projects/{id}/versions/{version}/revision-reason` and
  `POST /canvas/documents/{id}/versions/{n}/revision-reason`.

## Unreleased (2 Dec 2026, prompt AI3-11; version bump at merge)

- Dimensions-first spatial flow. Additive only; no existing field changed or removed, and no
  payload an installed phone parses gains a field.
- `spatial-plan.ts` (new): the strict `SpatialPlanRequest` (typed sizes within
  `APPROXIMATE_ROOM_BOUNDS`, `entered_unit`, doors and windows by wall, the brief with one to six
  furniture lines, optional style, materials, colours and notes, optional `workspace_project_id`
  and `home_project_id`, optional `concept` with a count and aspect), `SpatialPlanOpening`,
  `SpatialPlanBrief`, `SpatialPlanExplanation` (reader `rules` or `model`, the SI-008 fallback
  reasons), `SpatialPlanConceptReason` and `SpatialPlanResult` (room designer project, readiness,
  design status, pieces, up to three clearance lines, the layout in words, the explanation, the
  concept run or why none started, estimate label).
- `image-engine.ts`: `ImageRunParams.image_generate` gains optional `spatial_plan`
  (`design_project_id`, `prompt_version`, `layout_lines`, `rules`); the worker then puts no generic
  template in front of the compiled words.
- `feature-flags.ts`: flag `spatial_plan` (`features.spatial_plan`, requires `ai_workspace_scene`;
  seed 108 stores it off). Flag owners with `features.`: 61.
- OpenAPI: `POST /workspace/spatial-plans`.

## Unreleased (2 December 2026, AI3-10, engineering validation records and approvals; version bump at merge)

- Additive only; no existing field changed or removed. `Approval` (the history list) is unchanged,
  so installed phones that parse it strictly are not affected.
- `engineering-checks.ts` (new): the methods library ids and versions (`beam.ss.udl`,
  `storage.tip.ratio`, `chair.base.overhang`, `rules.scene`, `rules.furniture`, all version 1),
  `EngineeringMethodStatus`, `EngineeringCheckStatus` (`pass`, `fail`, `incomplete`),
  `EngineeringInputSource` (an `estimate` or a Tatva AI `proposal` never supports a pass),
  `EngineeringCheckRecord`, `EngineeringCheckRun`, `EngineeringCheckLatest`, the strict
  `ValidateProjectRequest` with `MemberCheckItem` (shelf with books only, storage unit, chair),
  `ProductionApproversSetting` (`nobody` or `verified_with_checked_registration`) and the member
  words (`ENGINEERING_STATUS_LABELS`, `ENGINEERING_NEEDS_ENGINEER`, `ENGINEERING_INDICATOR_NOTE`;
  never "passes", "safe" or "certified").
- `approvals.ts`: `ApprovalCreate` gains optional `design_scope` (`DesignApprovalScope`) and
  `validation_record_ids` (1 to 50 uuids), for a verified professional's scoped design approval
  with wording `design-scope-approve-v1` (`@tatva/core`).
- `feature-flags.ts`: flag `validation_records` (`features.validation_records`, requires
  `design_spec`; seed 107 stores it off).
- OpenAPI: `GET /workspace/projects/{id}/validation` and `POST /workspace/projects/{id}/validate`;
  `POST /home-projects/{id}/approvals` documents 400 and 403.
## Unreleased (2 December 2026, Scenario 2 W2.07, ceiling plans; version bump at merge)

- Additive only. `PlanCeilingFeature` (`id`, `kind` cove | drop, `offset_mm` 50 to 3,000,
  `depth_mm` 25 to 1,500, `finish` id or null), `CEILING_FEATURES_MAX` = 4, optional
  `PlanRoom.ceiling_features` (ids join the scene's unique-id check). Rooms without the key read
  unchanged.
- `RcpViewQuery` (`level`) for `GET /plans/{id}/versions/{version}/views/rcp` (image/svg+xml, 404 while
  `features.plan_ceilings` is off).

## Unreleased (2 December 2026, AI3-09, furniture and material intelligence; version bump at merge)

- Additive only; no existing field changed or removed.
- `ai.ts`: `AiCapability` gains `furniture_spec` (migration 0106); `AiCapabilitiesSetting` gains the
  optional `furniture_spec` switch (seed 106 stores it false).
- `furniture-spec.ts` (new): `FurnitureSpecCategory` (`chair`, `sofa`, `dining_table`, `bed`,
  `wardrobe`, each an AI3-07 furniture subject) with labels; `FurnitureParameter` (16) with
  `FURNITURE_PARAMETER_INFO` (label, unit `mm` | `deg` | `count` | `text`) and
  `FURNITURE_REQUIRED_PARAMETERS` per category; `FurnitureGivenValue`, the strict
  `CreateFurnitureSpec` (category, member words, typed values; at least one) and `UpdateFurnitureSpec`
  (version check, values set or cleared with null); `FurnitureSpecQuery` (no keys).
- The model answer `FurnitureSpecModelOutput` (sizes only in numeric fields, `from_member` claims
  that code checks, material keys, `flags.injection_suspected`) and `FURNITURE_SPEC_PROMPT_SCHEMA`
  (seed 106's p1 schema; a test keeps them equal).
- Stored and shown: `FurnitureValueOrigin` (`specified` | `proposed`) with labels, `FURNITURE_MATERIAL_PART_LABELS`,
  `FurnitureStoredValue`, `FurnitureStoredMaterial` (part, source `knowledge` | `catalogue`, row id),
  `FurnitureRuleRef` (rule id, range, basis, assumption, source), `FurnitureRangeState`,
  `FurnitureSpecValueView`, `FurnitureSpecMissing`, `FurnitureSpecMaterialView`, `FurnitureSpecView`
  (with `missing`, `structure: needs_test_data` and the AI3-02 `design_status`) and
  `FurnitureSpecList`; `furnitureValueText` and `furnitureConceptBrief` (the AI3-07 brief for a
  concept picture; sizes left out).
- Limits: `FURNITURE_VALUE_BOUNDS`, `FURNITURE_TEXT_MAX` 120, `FURNITURE_BRIEF_MAX` 600,
  `FURNITURE_MAX_GIVEN` 16, `FURNITURE_MAX_MATERIALS` 6, `FURNITURE_SPECS_PER_PROJECT` 30 (estimate).
- `feature-flags.ts`: `furniture_spec` (backed by `features.furniture_spec`, seed 106 off; requires
  `ai_workspace`).
- OpenAPI: the five `/workspace/projects/{id}/furniture-specs` routes, `FurnitureSpecView` and
  `FurnitureSpecList`.

## Unreleased (2 December 2026, AI3-08, dimensioned design specification; version bump at merge)

- Additive only; no existing field changed or removed. `RedesignExportKind` and
  `CreateRedesignExport` are unchanged, so `POST /rooms/versions/:versionId/exports` cannot ask for a
  spec PDF, and `GET`/`DELETE /rooms/exports/:exportId` never return one.
- `design-spec.ts` (new): `DesignSpecSizeSource` (`measured` | `catalogue` | `template_estimate`)
  with `DESIGN_SPEC_SOURCE_LABELS`; `DesignSpecSize`, `DesignSpecMeasure`, `DesignSpecPiece`,
  `DesignSpecSurface` (`floor` | `walls` | `ceiling` | `furniture` | `not_set`) with
  `DESIGN_SPEC_SURFACE_LABELS`, `DesignSpecKnowledgeNote`, `DesignSpecMaterial`,
  `DesignSpecLightingPoint` (switch boards), `DesignSpecOpenItemKind`, `DesignSpecOpenItem`,
  `DesignSpecOpening`, `DesignSpecRoom`, `DesignSpec` (with `design_status`, AI3-02) and the strict
  `DesignSpecQuery` for `GET /workspace/projects/:id/spec`.
- PDF through the existing J-41 export job: `CreateDesignSpecExport` (empty, strict) and
  `DesignSpecExport` (kind `spec_pdf`; J-41's stages and failures) for
  `POST /workspace/projects/:id/spec/exports` and `GET /workspace/projects/:id/spec/exports/:exportId`
  (`redesign_exports.kind` `spec_pdf` with the stored `spec`, migration 0105).
- Limits: `DESIGN_SPEC_MAX_PIECES` 40, `DESIGN_SPEC_MAX_OPEN_ITEMS` 40.
- `feature-flags.ts`: `design_spec` (backed by `features.design_spec`, seed 105 off; requires
  `ai_workspace`).
- OpenAPI: the three routes, `DesignSpec` and `DesignSpecExport`.

## Unreleased (1 December 2026, AI3-07, Gemini text to image and "Start from an idea"; version bump at merge)

- Additive apart from one widened limit; no field removed or renamed.
- `image-engine.ts`: `CONCEPT_CATEGORIES` (`furniture`, `ceiling`, `wall`, `exterior`), `ConceptCategory`,
  `CONCEPT_SUBJECTS` (a closed subject list per category), `ConceptBrief` (strict; the subject must belong
  to the category) and `ImageConceptBody` for `POST /ai/images/concepts` (strict: brief, count 1 to 4,
  aspect other than `auto`, optional `home_project_id`).
- `AiImageRun` gains optional `concept_category` and `design_status` (`visual_concept` on every
  `image_generate` run).
- `ImageRunParams.image_generate` gains optional `concept` (`category`, `brief`, `prompt_version`, `rules`).
- `ImageGenerateRequest.references` widened from at most 3 to at most 10; each adapter still refuses more
  than its own `features.max_refs` (Gemini 10, OpenAI image 4).
- `feature-flags.ts`: the `image_generate` note now names the concepts route and why seed 102 adds no route.

## Unreleased (1 December 2026, AI3-06, project-aware chat with engine tools; version bump at merge)

- Additive only; no existing field changed or removed. `TurnStep` and `TURN_STEP_JSON_SCHEMA` are
  unchanged (seeds 067 and 079 still equal them).
- `workspace.ts`: `ChatToolName` (`size_pieces`, `check_clearances`, `compute_quantities`,
  `lookup_knowledge`, `get_project_memory`), `ChatToolCall` (strict, discriminated on `tool`),
  `ProjectChatStep` (the `TurnStep` fields plus `tool_calls`, at most four) and
  `PROJECT_CHAT_STEP_JSON_SCHEMA` (stored with `ai_prompts ('design_turn','t3')`, seed 104).
- `ChatFigure` (`ref`, `tool`, `value`, `unit`, `label`, `basis`) and `FigureBasis`
  (`estimate` | `measured`); `WorkspaceTurn` gains optional `figures` (sent only when a reply cites
  engine figures, so older clients never see the key otherwise).
- `ProjectMemoryKind` (`requirement` | `decision` | `rejected`), `ProjectMemoryItem`,
  `ProjectMemoryList`, `CreateProjectMemoryRequest` for `GET`, `POST /workspace/projects/:id/memory`
  and `DELETE /workspace/projects/:id/memory/:memoryId` (table `design_project_memory`, migration 0104).
- Limits: `PROJECT_CHAT_MAX_TOOL_CALLS` 4, `PROJECT_CHAT_MAX_MODEL_CALLS` 5,
  `PROJECT_CHAT_MAX_FIGURES` 12, `PROJECT_MEMORY_MAX` 30, `PROJECT_MEMORY_CONTEXT` 12,
  `PROJECT_MEMORY_TEXT_MAX` 300.
- `feature-flags.ts`: `ai_project_chat` (backed by `features.ai_project_chat`, seed 104 off; requires
  `ai_workspace_chat`).

## Unreleased (1 December 2026, IE-M4 table half, Tatva design relations; version bump at merge)

- Additive only; no existing field changed or removed.
- `knowledge-relations.ts` (new): `KnowledgeRelationPredicate` (nine predicates from the material cards and
  style specs), `KnowledgeRelationEndKind`, `KnowledgeRelationType` (`design_recommendation`,
  `style_preference`), `KnowledgeRelationReview` (`unreviewed`, `approved`, `rejected`),
  `KnowledgeRelationUseScope` (`ai_retrieval`, `internal_reference`), `AdminKnowledgeRelation`,
  `AdminKnowledgeRelationList`, `AdminKnowledgeRelationQuery` and `KnowledgeRelationReviewRequest` for the staff
  routes `GET /admin/ai/knowledge/relations` and `POST /admin/ai/knowledge/relations/:id/review`.
- `AiWorkflowsContextSetting` gains optional `relations` (boolean). Absent or false means off; seed 100 has no
  field, so nothing changes until staff set it.

## Unreleased (1 December 2026, AI3-05, the Tatva workflow router; version bump at merge)

- Additive only; no existing field changed or removed.
- `ai-workflows.ts` (new): `AiWorkflowContextCapability` (`design_turn`, `design_spec`, `moodboard`,
  `design_brief`), `AiWorkflowsContextSetting` (`{ enabled, capabilities }`, strict) for the setting
  `ai.workflows.context` (seed 100, off), and `AI_WORKFLOWS_CONTEXT_OFF`.
- `AdminAiSettings` gains optional `workflow_context` (replaces the setting whole, audited as
  `ai.settings_update`); `AdminAiSettingsView` gains optional `workflow_context`.

## Unreleased (30 November 2026, Scenario 2 W1.10, requirement tracking; version bump at merge)

- `requirement-status.ts` (new): `RequirementStatus` (met, open, conflict) and labels, `RequirementEvidence` (a check
  on a version, or a person's confirmation on a version), `RequirementRow`, `RequirementList`,
  `RequirementConfirmation`, `ConfirmRequirement`, and `wishKey` (a stable key from a wish's words). Statuses are
  computed on read; no Tatva AI contract carries one.

## Unreleased (30 November 2026, Scenario 2 W1.01, output level labels; version bump at merge)

- `output-level.ts` (new): `OutputLevel` (1 to 5), `OUTPUT_LEVEL_LABELS` ("Level 1: Visual idea only" to
  "Level 5: Built and handed over"), `OUTPUT_LEVEL_HINTS`, `OUTPUT_LEVEL_REASONS`, `PlanVersionStatus`, the pure
  `outputLevel` rule (a Tatva AI picture is always 1; level 4 needs a recorded professional approval, otherwise 3
  with "No professional approval recorded"; missing or unknown input is 1 "Not checked"), `AI_PICTURE_LEVEL`,
  `AI_PICTURE_FOOTER`.
- `sharing.ts`: `SharedRedesign` (and `ReceivedRedesign`) gain `output_level` and `output_level_reason` (null for
  the person's own photo). Web only: no installed phone parses these.
- No level field is added to `RedesignVersion`, `RedesignExport` or `WorkspaceProject`: installed phones parse them
  strictly. Phone and web screens derive the level with `outputLevel`.

## Unreleased (30 November 2026, Scenario 2 W1.02, benchmark home and Tatva AI release scorecard; version bump at merge)

- `scorecard.ts` (new): `ScorecardCategory` (eight), `SCORECARD_WEIGHTS` (20, 15, 15, 15, 10, 10, 5, 10; the D-RM-05
  proposal), labels, `CODE_SCORED` and `RATER_SCORED`, thresholds 4.2 and 2.5, `ScorecardDecision`, the pure
  `weightedTotal` and `scorecardDecision` (any safety failure rejects), `CreateScorecardRun`,
  `ScorecardRatingRequest`, `ScorecardRun`, `ScorecardRunList`, `BENCHMARK_SET_VERSION`.
- `errors.ts`: `RATERS_MISSING` (409) and `SCORECARD_BLOCKED` (409). Staff routes only.

## Unreleased (30 November 2026, Scenario 2 W1.03, Tatva AI rules policy; version bump at merge)

- `files.ts`: `AdminReviewList` gains `oldest_waiting_at` (ISO instant or null when nothing waits). Staff console
  only; the console and the API deploy together.

## Unreleased (30 November 2026, Scenario 2 W1.09, drawing issues; version bump at merge)

- `drawing-issues.ts` (new): `DrawingIssuePurpose` and labels, `CONSTRUCTION_STATUSES`, the pure `revisionLetter`
  (A to Z without I and O, then AA), `CreateDrawingIssue`, `DrawingIssue`, `DrawingIssueList`.
- `approvals.ts`: `ApprovalSubjectKind` and `ApprovalCreate.subject_kind` gain `drawing_issue` (homeowner only).
- `files.ts`: `FilePurpose` gains `drawing_issue` (server-only).
- `errors.ts`: `ISSUE_PURPOSE_NOT_ALLOWED` (422), `ISSUE_NOT_FAILED` (409); a missing version answers the existing
  `PLAN_VERSION_NOT_FOUND` (409).

## Unreleased (30 November 2026, Scenario 2 W1.08, named checkpoints; version bump at merge)

- `plan.ts`: `PlanVersionKind` gains `checkpoint`; `PlanVersionSummary` gains `label` (string or null);
  `PlanCheckpointLabel` and `CreatePlanCheckpoint` for `POST /plans/{id}/checkpoints`. Web only (no phone screen
  parses plan versions).

## Unreleased (30 November 2026, Scenario 2 W1.07, plan locks kept by the server; version bump at merge)

- `plan-locks.ts` (new): `PlanLockView`, `PlanLockList`, `PlanLockBreach`, `PlanVersionDetailWithLocks` (the
  version detail plus the locks stored with it; web only).
- `errors.ts`: `PLAN_LOCKED` (409, `details.breaches`), `PLAN_LOCK_NOT_ALLOWED` (403), `PLAN_LOCK_EXISTS` (409).
- `plan-site.ts`: `SiteVisitSubmitted.lock_notices` optional. The server does not send it yet: installed phones
  parse this response strictly; it is sent once an app build that reads it has shipped.

## Unreleased (30 November 2026, Scenario 2 W2.01, reliable canvas; version bump at merge)

- `canvas-documents.ts`: `CanvasDocumentPatch` takes `title` and `home_project_id`, both optional (at least one).
  The phone sends only `title`, which stays valid.
- `canvas-collab.ts`: `CanvasExportCreate.paper` optional (`A4-portrait`, `A4-landscape`, `A3-portrait`,
  `A3-landscape`); PDFs write words as selectable text.

## 0.166.0 (30 November 2026, Scenario 2 W0.01 to W0.07, W1.04 to W1.06 and W2.08 merged to main)

One version for the Scenario 2 merge. Additive only. Besides the entries below: `approvals` (W0.04), the home project
fields (W0.03), the design asset and rights shapes (W0.06) and the finish schedule and quantity shapes in `plan-boq.ts` (W2.08) are new exports.

### W0.02, five latent defects

- `errors.ts`: new `QUOTE_STALE` (409) with `details.quote_version` and `details.current_version`, answered by
  `POST /plans/:id/quotes/:linkId/accept` when the quote was linked to a plan version that is no longer
  current; nothing is accepted. Additive: older clients see an unknown 409 and show their generic message.

### W0.05, merge of ai3/foundation: AI3-01 to AI3-04

- Follows 0.165.0. One entry for the merge of the Tatva AI 3 foundation branch. The branch numbered these
  changes 0.164.0 to 0.166.0, which collide with main's 0.164.0 and 0.165.0, so they are recorded here as one
  entry. The package version is not changed by W0.05; the version bump (0.166.0, or the next free number at merge
  time) is taken when this branch lands on main. Additive only; no existing schema changed.

### W0.05 Part B, the one Tatva AI call path

- `ai.ts`: `AdminAiRunDetail.run` gains `answered_model` (string or null): the model that answered
  when a fallback route answered (`ai_runs.answered_model`, migration 0092). Staff route only; the
  console and the API deploy together.

### AI3-04, the Tatva knowledge engine (built 27 November 2026 as branch 0.166.0)

- Additive only; no existing schema changed. No member route and no OpenAPI entry:
  retrieval is internal to AI workflows and staff.
- `knowledge.ts` (new): `KnowledgeKind` (eight kinds), `KnowledgeBasis`, `KnowledgeStatus` and
  `KnowledgeSourceKind` (the rulebook enums reused), `KnowledgeBudgetBand`, `KnowledgeKey`, `KnowledgeRegion`;
  the pure `knowledgeContentProblem` (no standard text, money or em dash in Tatva wording) and
  `knowledgeTransitionProblem` (the rulebook order, one step at a time; a named reviewer to reach `approved`).
- Retrieval: `KnowledgeSearchQuery`, `KnowledgeItem`, `KnowledgeSearchHit`, `KnowledgeSearchResult`.
- Staff: `AdminKnowledgeRow`, `AdminKnowledgeList`, `AdminKnowledgeQuery`, `CreateKnowledgeDraft`,
  `UpdateKnowledgeDraft`, `KnowledgeTransitionRequest` for `/admin/ai/knowledge`.

### AI3-03, the Tatva AI rulebook (built 27 November 2026 as branch 0.165.0)

- Additive only; no existing schema changed.
- `ai-rules.ts` (new): `AiRuleDomain` (twelve domains), `AiRuleKind`, `AiRuleBasis`, `AiRuleConfidence`,
  `AiRuleStatus`, `AiRuleSourceKind`, `AiRuleId`, `AiRuleConstraintValue`, `AiRuleInstructionValue`; the pure
  promotion state machine `AI_RULE_NEXT_STATUS`, `aiRuleTransitionProblem` (no skipping; passing tests to reach
  `tested`; a named approver to reach `approved`; an approver note for engineering rules) and
  `aiRuleInsertStatusAllowed` (AI suggestions and staff create drafts only).
- `DesignRuleValue` and `DesignRulesResponse` for the new member route `GET /design/rules` (the active clearance
  values with a version, also the ETag; equal to the compiled defaults while the table matches seed 093).
- Staff: `AdminAiRuleRow`, `AdminAiRuleTest`, `AdminAiRuleList`, `AdminAiRulesQuery`, `CreateAiRuleDraft`,
  `AiRuleTransitionRequest`, `AiRuleTestRun`, `CreateAiRuleTest` for `/admin/ai/rules`.

### AI3-02, design status labels and the certification guard (built 27 November 2026 as branch 0.164.0)

- Additive only; `WorkspaceProject`, `WorkspaceRun`, `WorkspaceConcept`,
  `ConceptDesignReport`, `ApproximateSceneResult` and `ApproximateSceneCheck` are unchanged (installed phones parse
  them strictly, so the status rides on a new route instead of a new key).
- `design-status.ts` (new): `DesignOutputStatus` (`visual_concept`, `preliminary_design`, `dimensioned_design`,
  `auto_checked`, `professionally_reviewed`, `approved_for_production`; named so because `DesignStatus` already
  names the room designer's `{ enabled }` answer), `DESIGN_OUTPUT_STATUS_LABELS` and `DESIGN_OUTPUT_STATUS_HINTS`
  (member words), `DesignApprovalScope`, `DesignApprovalDecision`, `DesignApproverRole` (the `design_approvals`
  values for AI3-10), the pure `deriveDesignStatus` (cumulative ladder; the top two only from an approval input,
  which nothing passes before AI3-10), `WorkspaceDesignStatuses` for the new route
  `GET /workspace/projects/{id}/design-status`.
- `design-status.ts`: the certification guard shared by the `@tatva/ai` hook and the chat reply guard:
  `CERTIFICATION_CLAIM_PHRASES`, `certificationClaims` (negations and advice wording pass), the citation form
  `[VR-<uuid>]` (`VALIDATION_RECORD_CITATION_RE`, `citedValidationRecords`), which counts only for an id the caller
  passes as known.

## 0.165.0 (29 November 2026, Collections home tiles)

- Follows 0.164.0. `collections.ts`: `HomeSectionKey` gains `collections` (tiles for live editorial collections,
  path `c/{slug}`). Installed phones parse `CollectionsHome` strictly, so the app's EAS update ships first.
- `HomeMinimumsSetting` becomes a partial record, so a stored value that lists fewer sections stays valid.

## 0.164.0 (28 November 2026, D-AIC-01, Tatva AI catalogue)

- Follows 0.163.0. `studio.ts`: `LibraryDesignLabel` gains `ai_concept`, the tile label of a library design
  that Tatva generated with AI under its own licence ("Made with Tatva AI"). Installed phones parse this enum
  strictly, so the app's EAS update that knows the new value ships before any such design is published.
- `library.ts`: comment only; `ai_concept` is accepted under a Tatva licence and refused otherwise.

## 0.163.0 (27 November 2026, T2-7a to T2-7d, plan this room in 3D)

- Follows 0.162.0 (lock elements). Additive only;
  `ApproximateSceneResult` and `WorkspaceProject` are unchanged (installed phones parse them strictly).
- `workspace.ts` (additive): an optional, request-only `ApproximateSceneRequest.source_output_id` (the AI concept
  whose furniture goes into the room). A body without it is read exactly as before.
- `workspace-spatial.ts` (new): `WorkspaceSceneSizes` for `GET /workspace/projects/{id}/scene-sizes`;
  `SceneConceptPiece`, `SceneClearanceLine` and `ApproximateSceneCheck` for
  `GET /workspace/projects/{id}/scenes/{designId}/check` (no rule figure is sent, only the measured gap and a verdict);
  `FromThisDesignQuery` and `FromThisDesign` for `GET /workspace/from-design`.

## 0.162.0 (27 November 2026, Tatva 2.0 lock elements, server and compiler half)

- Follows 0.161.0 (T2-3b). T2-4 landed with no contracts change, so this takes 0.162.0. Additive only;
  `WorkspaceProject`, `WorkspaceRun`, `WorkspaceConcept`, `WorkspaceSettings` and the versions payload are unchanged
  (installed phones parse them strictly).
- `workspace-rr.ts` (additive): `LOCK_ELEMENTS` (sofa, bed, flooring, walls, ceiling, curtains, lighting, rug, storage,
  table, chairs, decor), `ELEMENT_LOCKS_MAX` (8), `LOCK_ELEMENT_TEXT_MAX` (40), `LockElement` (a named element or free
  text), `ElementLock`, `WorkspaceLocks` and `UpdateWorkspaceLocks` for the new routes `GET` and
  `PUT /workspace/projects/{id}/locks`, and `POST /workspace/projects/{id}/locks/generations` (body
  `GenerateConceptsRequest`, answer `WorkspaceRun`, as `.../generations`).

## 0.160.0 (27 November 2026, RR-6 to RR-8, Room Redesign v2)

- Follows 0.159.0 (Track G gaps). Additive only; `WorkspaceProject`,
  `WorkspaceRun`, `WorkspaceConcept`, `WorkspaceSettings` and the versions payload are unchanged (installed phones parse
  them strictly).
- `workspace.ts` (additive): `WorkspaceBudgetBand` (`simple`, `mid`, `premium`; words only, no amounts) and an optional,
  request-only `GenerateConceptsRequest.budget_band` (nullable). A request without it is accepted unchanged.
- `workspace-rr.ts` (new): `VastuWallFacing` (eight directions or `unsure`), `VASTU_INTERPRETATIONS_NOTE`,
  `WorkspaceVastuGuidance`, `WorkspaceRoomOptions`, `UpdateWorkspaceRoomOptions` for the new routes
  `GET` and `PATCH /workspace/projects/{id}/room-options`; `ConceptSimilarReason`, `ConceptSimilarProduct`,
  `ConceptSimilarProducts`, `CONCEPT_SIMILAR_PRODUCTS_MAX` for the new route
  `GET /workspace/projects/{id}/concepts/{outputId}/products` (always "similar", no price).

## 0.152.0 (26 November 2026, AIA-4 and AIA-5, AI Interior Architect)

- `ai.ts` (additive): `AiWorkspaceSettings.output_long_edge` (optional, 512 to 4096; absent keeps 1024).
- `workspace.ts` (additive): `DesignReportStatus`, `DesignReportColour`, `DesignReportLine`, `ConceptDesignReport` for the new
  route `GET /workspace/projects/{id}/concepts/{outputId}/report`. `WorkspaceConcept` and `WorkspaceRun` are unchanged, so
  installed builds keep parsing them.

## 0.150.0 (26 November 2026, integration of GitHub main with Track G G-01 to G-16)

- No new schemas. The Track G versions 0.138.0 to 0.149.0 below and the ARD versions up to 0.141.0 were cut in parallel;
  the combined package is 0.150.0. `ai_workspace_edits` keeps the ARD 09 definition (built, no `follows`), so the
  live change-one-part feature is not tied to `image_edit`.

## 0.146.0 (25 November 2026, Track G prompt G-13 Creative Canvas engine)

- `canvas-documents.ts` (new): `CanvasElementType`, `CanvasColour`, `CANVAS_PROPS` (per type), `CanvasElement`, `CanvasDocument`,
  `CanvasDocumentFull`, `CanvasDocumentList`, `CanvasDocumentCreate`, `CanvasDocumentPatch`, `CanvasOp`, `CanvasOpBatch`,
  `CanvasOpResult`, `CanvasImport`, `CanvasLimitsSetting`.
- `files.ts` (additive): purpose `canvas_asset`.
- `feature-flags.ts` (additive): `canvas_web` (seeded off, on in local and staging).
- `errors.ts` (additive): `CANVAS_VERSION_CONFLICT` (409), `CANVAS_LIMIT_REACHED` (422).

## 0.145.0 (25 November 2026, Track G prompt G-12 Studio workspace)

- `feature-flags.ts` (additive): `studio_workspace_v2` (requires `ai_workspace`; seeded off, on in local and staging).
- `events.ts` (additive): client event `studio_mask_edit_started` (`kind` edit or remove).

## 0.144.0 (25 November 2026, Track G prompt G-11 image engine)

- `ai.ts` (additive): `AiCapability` gains `image_generate`, `image_outpaint`, `image_enhance`, `image_upscale`, `image_to_video`;
  `ImageEditRequest.negative`; `ImageGenerateRequest`; `UpscaleRequest`; `ProviderFeatures.ops` may list `generateImage`, `upscale`;
  `AiProvider.generateImage?`, `upscale?`; `AiOperation` gains both; `AiReaperSetting.per_capability`; `AiEditSetting`;
  `AiCapabilitiesSetting` gains the five values.
- `image-engine.ts` (new): `WorkspaceEditCreate`, `WorkspaceEditView`, `VariationsCreate`, `ImageGenerateBody`, `OutpaintBody`,
  `EnhanceBody`, `UpscaleBody`, `ImageResultLabel`, `AiImageOutput`, `AiImageRun`, `ImageRunParams`.
- `files.ts`: `ai_mask` leaves `SERVER_ONLY_PURPOSES` (member upload for masked edits).
- `feature-flags.ts`: `image_edit`, `image_generate`, `image_outpaint`, `image_enhance`, `image_upscale` (built, stored off,
  testingDefault false); `ai_workspace_edits` built, follows `image_edit`.
- `errors.ts` (additive): `MASK_EMPTY`, `MASK_FULL`, `MASK_SIZE` (422).

## 0.143.0 (25 November 2026, Track G prompt G-10 project spine)

- `project-spine.ts` (new, additive): `ProjectRole`, `ProjectMemberRole`, `ProjectAssetKind`, `ProjectAssetSource`, `ProjectRightsSnapshot`,
  `ProjectProvenance` (server-written), `ProjectAsset`, `ProjectAssetList`, `ProjectAssetListQuery`, `LibraryQuery`, `ProjectAssetCreate`,
  `ProjectAssetPatch`, `ProjectMember`, `ProjectMemberList`, `ProjectMemberInvite`, `ProjectMemberPatch`, `SpineProject`, `SpineProjectList`,
  `SaveToProjectRequest`, `SaveToProjectResult`, `ProjectMembersSetting`.
- `feature-flags.ts` (additive): `project_spine` (seeded off, on in local and staging).
- `errors.ts` (additive): `PROJECT_NOT_FOUND` (404), `ASSET_KIND_MISMATCH` (422), `MEMBER_LIMIT_REACHED` (422).
- `events.ts` (additive): server events `project_asset_added`, `project_member_invited` (never forwarded); `ScreenId` accepts the `HP` prefix (phone project spine screens HP-01 to HP-03).

## 0.142.0 (25 November 2026, Track G prompt G-08 collections phone)

- `feature-flags.ts` (additive): `design_collections_app` (requires `design_collections`; seeded off, on in local and staging).
- `collections.ts` (additive): `CollectionItemCard.portfolio_image_id` (what a board saves for a professional's design).
- `events.ts` (additive): `ScreenId` accepts the `COL` prefix (phone collections screens COL-01 to COL-05).

## 0.141.0 (25 November 2026, Track G prompt G-07 collections web)

- `collections.ts` (additive): `CollectionItemsQuery.page`; `CollectionItemCard.slug`, `.chips`; `CollectionItemsResponse.page_count`;
  `HomeSectionKey`, `NodeTile`, `CollectionsHome`, `DesignViewRequest`, `SaveToBoardRequest`, `SaveToBoardResult`,
  `TrendingSetting`, `HomeMinimumsSetting`, `designSlug`.
- `discovery.ts` (additive): `SitemapKind` gains `collections` and `designs`.
- `events.ts` (additive): `site_nav_clicked.item` gains `collections`; `collection_viewed`, `design_viewed`, `design_saved`, `collection_filter_applied` (`filter_applied` is the discovery event), `share_link_copied`.

## 0.140.0 (25 November 2026, Track G prompt G-06 collections admin)

- `admin-collections.ts` (new): `NodeStatus`, `CollectionStatus`, `AdminTaxonomyNode`, `AdminTaxonomyNodeList`,
  `TaxonomyNodeCreate`, `TaxonomyNodePatch`, `SpecFieldType`, `SpecField`, `SpecFieldList`, `AdminCollection`,
  `AdminCollectionListQuery`, `AdminCollectionList`, `CollectionCreate`, `CollectionPatch` (scheduling and
  `expected_updated_at`), `SpecValueInput`, `SpecInput`, `CollectionItemAdd`, `CollectionItemPatch`, `ReorderRequest`,
  `AdminCollectionItem`, `AdminCollectionDetail`, `TagSuggestion`, `TaggingQueueItem`, `TaggingQueue`, `ExpiryRow`,
  `ExpiryList`, `IngestionSource`, `IngestionOverview`, `ExpiryWarningDaysSetting`.
- `feature-flags.ts` (additive): `design_collections_admin` (seeded off, on in local and staging).
- `errors.ts` (additive): `COLLECTION_ITEM_EXISTS` (409), `COLLECTION_STALE` (409), `COLLECTION_THIN` (422).

## 0.139.0 (25 November 2026, Track G prompt G-05 collections data model)

- `collections.ts` (new): `TaxonomyKind`, `TaxonomyLeaf`, `TaxonomyNode`, `TaxonomyNodeTree`, `TaxonomyNodesQuery`,
  `CollectionKind`, `COLLECTION_PAGE`, `CollectionListQuery`, `CollectionSummary`, `CollectionListResponse`,
  `RoomSizeBand`, `CollectionSort` (recommended, newest, most saved; never price), `CollectionItemsQuery`,
  `SpecValueState`, `CollectionItemCard`, `FacetOption`, `CollectionFacets`, `CollectionItemsResponse`,
  `CollectionDetailResponse`, `SpecValue`, `CollectionItemDetail`, `CollectionsSettings`.
- `feature-flags.ts` (additive): `design_collections` (built, backed by `features.design_collections`;
  seeded off, on in local and staging). `collections` still means Boards.
- `errors.ts` (additive): `FEATURE_OFF`, `COLLECTION_NOT_FOUND`, `COLLECTION_ITEM_NOT_FOUND`,
  `TAXONOMY_NODE_NOT_FOUND` (404); `LICENCE_NOT_DISPLAYABLE`, `COLLECTION_ITEM_NOT_PUBLISHED`,
  `COLLECTION_ITEM_NOT_ALLOWED`, `COLLECTION_ITEM_AI_LABEL` (422); `TAXONOMY_IN_USE` (409).
- OpenAPI: the five public collections reads.

## 0.138.0 (24 November 2026, Track G prompt G-04 website)

- `site.ts` (new): `SITE_PAGE_KEYS`, `SITE_SECTION_KEYS`, `SITE_CTA_IDS` (fixed keys for the editorial
  website events), `SITE_PAGES` and `sitePageEntries` (the static pages the `pages` and `guides`
  sitemaps name, with the date their words last changed), `AppLimit`, `AppLimits` (`GET /app/limits`).
- `feature-flags.ts` (additive): `FeatureFlagId` gains `site_editorial`; `FEATURE_FLAGS` gains its
  entry (built, backed by `features.site_editorial`; seeded off, on in local and staging).
- `events.ts` (additive): client events `site_section_viewed`, `site_cta_clicked`, `site_toggle_used`,
  `site_compare_dragged` (fixed keys only, never an address or typed text).
- `events.ts` (additive): `site_nav_clicked.item` gains `studio_page`, `product`, `ai`, `pricing`, `search`.
- `discovery.ts` (additive): `SitemapKind` gains `pages` and `guides`.
- `auth.ts` (additive): `WebRoleAddResult`, the cookie caller's answer to `PATCH /me/roles` (new session
  as cookies, no token in the body).

## 0.137.0 (24 November 2026, Track G prompt G-03 front door)

- `feature-flags.ts` (additive): `FeatureFlagId` gains `web_member_shell`; `FEATURE_FLAGS` gains the
  `web_member_shell` entry (built, backed by `features.web_member_shell`, `testingDefault: false`)
  so the signed-in web shell stays off in every environment until the founder turns it on (seed 066).
- `events.ts` (additive): client events `site_nav_clicked` (which public navigation link, by fixed
  key, and where it sat) and `share_link_opened` (share kind and whether it showed or was private
  or expired; never the token).

## 0.136.0 (24 November 2026, Track G prompt G-01 design system foundation)

- `feature-flags.ts` (additive): `FeatureFlagId` gains `dark_theme`; `FEATURE_FLAGS` gains the
  `dark_theme` entry (built, backed by `features.dark_theme`, `testingDefault: false`) so the web
  dark token set stays off in every environment until the founder records D-G-09 as on (seed 065).

## 0.141.0 (25 November 2026, ARD 13 hardening and staging release)

- `ai.ts`: `AdminAiSettings` gains optional `routes` (`AdminAiRouteChange` per capability, merged into
  `ai.routes`), `allow_not_set_up`, `providers`, `capabilities` and `prompt_activation`;
  `AI_MODEL_ID_PATTERN`, `AI_PROVIDER_NAME_PATTERN`; new staff read types `AdminAiSettingsView`,
  `AdminAiAdapterState`, `AdminAiPromptsQuery`, `AdminAiPromptRow`, `AdminAiPromptList`,
  `AdminAiRunDetail` (with `AdminAiRunEvent`, `AdminAiRunDetailOutput`, `AdminAiRunDetailQuery`),
  `AdminAiMetricsQuery`, `AdminAiMetrics`, and `ACCEPTED_IMAGE_DEFINITION`.
- `files.ts`: `AdminReviewItem.purpose` adds `ai_output` (AI images wait in the staff image queue).
- `errors.ts`: `AI_OUTPUT_UNDER_REVIEW` (409, `details.state` `checking` or `held`).
- `workspace.ts`: `WorkspaceConcept.review` (optional `checking` or `held`; payload shape changed:
  phones need the matching EAS update).

## 0.139.0 (25 November 2026, ARD 11 approximate room)

- `workspace.ts`: `ApproximateSceneRequest` replaces the 03C placeholder (strict; required
  `dimensions` in integer millimetres with the input sanity bounds `APPROXIMATE_ROOM_BOUNDS`,
  `entered_unit`, `camera_wall`, `openings` max 12, `furniture` max 30, `on_site_confirmed` default
  false); `EnteredUnit`, `AnalysisRef`, `ApproximateSceneFailure`, `ApproximateSceneResult`,
  `WorkspaceSceneProject`, `readingRefs`, `toMillimetres`; `WorkspaceProject` gains optional
  `scene_state` and `scene_projects` (payload shape changed: phones need the matching EAS update).
- `design.ts`: `SceneOrigin.kind` gains `from_photo` (shared by v1 and v2 scenes).
- `errors.ts`: `WORKSPACE_SCENE_INVALID` (422, `details.reason`).
- `feature-flags.ts`: `ai_workspace_scene` is built.

## 0.135.0 (24 November 2026, ARD 07 design intelligence)

- `style-specs.ts` (new): `StyleSlug`, `StyleSpec`, `STYLE_SPECS` (fifteen Tatva-written specs in the
  fixed order), `AUTO_STYLE`, `styleSpec`, `STYLE_SORT_ORDER`, `WorkspaceStyleItem`,
  `WorkspaceStyleList` (moved from `workspace.ts`; new shape with `auto`), `AUTO_STYLE_CARD`.
- `colour-names.ts` (new): `COLOUR_NAMES`, `hexToLab`, `deltaE76`, `colourName`, `swatchLabel`.
- `room-types.ts` (additive, values unchanged): `ROOM_LOGIC_FRAGMENTS`, `ROOM_FRAGMENTS`,
  `RoomLogicKey`, `ROOM_LOGIC_KEYS`, `roomLogicKeys`.
- `workspace.ts`: `CitePath`, `ExplanationLine`, `toExplanationLines`; `ConceptDirection.why` accepts
  cited lines and 06 strings; `ConceptDesign.why` is `ExplanationLine[]` (breaking for model output;
  `DESIGN_SPEC_OUTPUT_JSON_SCHEMA` stays the p1 schema, `DESIGN_SPEC_OUTPUT_JSON_SCHEMA_P2` is new);
  `WorkspacePreferences`, `SpecPreferences`, `EMPTY_PREFERENCES`, `preferencesEmpty`, `VastuSetting`,
  `WorkspaceVastu`; `WorkspaceSettings.preferences` and `.vastu`; `GenerationSpec.style_slug` and
  `.preferences`; `WorkspaceConcept.why` is `ExplanationLine[]` and gains `style_slug`;
  `WorkspaceProject.vastu`. The project payload shape changed: phones need the matching EAS update.

## 0.134.0 (24 November 2026, ARD 06 image-to-image engine)

- `ai.ts` (additive): `AiRunErrorCode` gains `CHECK_FAILED` (a concept failed the inline output
  checks; R-08) with `CHECK_FAILED_TEXT`; `AiStage` gains `preparing_brief`, `checking`, `saving`;
  `AiOutputChecksSetting` and the optional `AiWorkspaceSettings.output_checks` (seed 063).
- `workspace.ts` (additive): `ConceptDirection` gains the optional design fields (`style_slug`,
  `palette`, `materials`, `furniture_language`, `lighting`, `why`); `ConceptDesign`,
  `directionsDiffer`, `conceptsDistinct`, `DesignSpecOutput` (distinctness refine) and
  `DESIGN_SPEC_OUTPUT_JSON_SCHEMA`; `GenerationSpec` gains optional `reading_run_id`, `source`,
  `explanation_summary`; `ConceptChecks`; `WorkspaceConcept` gains `version_id`, `why`, `palette`,
  `preservation`, `checks`; `WorkspaceRun` gains `brief_source`, `description_dropped`;
  `WorkspaceProject.prompt_assist`; `PromptAssistRequest`, `PromptAssistResponse`,
  `PromptAssistOutput`, `PROMPT_ASSIST_OUTPUT_JSON_SCHEMA`; `workspaceRunStage` maps the new stages.
  The project payload shape changed: phones need the matching EAS update (strict parsing).
- Routes: `POST /workspace/projects/{id}/prompt-assist` (task 21b).

## 0.133.0 (24 November 2026, ARD 05 room reading v3)

- `room-photos.ts` (additive): `ReadingConfidence` (word plus an internal 0 to 1 score; band refine:
  high 0.7 and up, medium 0.4 to under 0.7, low under 0.4; screens show the word only), `NormBox`
  (four numbers 0 to 1, `x1 < x2`, `y1 < y2`), `RoomReadingV3` and its parts (`WallV3`, `OpeningV3`,
  `CeilingV3`, `FloorV3`, `FeatureV3`, `FurnitureV3`, `MaterialV3`, `LightingV3`, `CameraV3`,
  `OcclusionV3`, `RelationV3`, `FieldConfidence`, `ReadingExtensions` with `segmentation` and
  `depth` reserved as null), `RoomAnalysisV3`, `ROOM_ANALYSIS_V3_JSON_SCHEMA`, `deriveRoomFindings`,
  `RoomReadingV3Edits`, `PatchWorkspaceReading`, `mergeReadingEdits`, `applyReadingEdits`,
  `summariseRoomReading`, `readingChips`, `readingPartlyRead`, word maps (`READING_*`,
  `readingWord`, `countWord`). `RoomFindingEdits` gains optional `v3` (left out of
  `GET /rooms/readings/{runId}` so installed builds keep parsing it).
- `workspace.ts` (additive): `WorkspaceReading`, `StartWorkspaceReading`, `workspaceReadingState`,
  `READING_CONFIDENCE_KEYS`; `WorkspaceProject.reading` (nullable).
- Routes: `POST` and `PATCH /workspace/projects/{id}/reading`.

## 0.132.0 (24 November 2026, SI-008 spatial_explain wired)

- `ai.ts` (additive): `AiCapability` gains `spatial_explain` (migration 0070 adds the enum value);
  `AiCapabilitiesSetting` gains the optional `spatial_explain` switch (seed 061 leaves it false).
- `plan-ai.ts`: `PlanAiInlineCapability` gains `spatial_explain` (it runs through the inline gateway).
- `spatial-index.ts` (additive): `SpatialExplanationOutput` and `SPATIAL_EXPLANATION_JSON_SCHEMA`
  (the model's prose rewording per finding id); `SpatialExplainFallback` gains `consent_required`
  and `limit_reached`.
- `feature-flags.ts`: `spatial_ai` is built, backed by `ai.capabilities.spatial_explain`, requires
  `ai` and `spatial_findings`, needs an AI key.
- No change to any existing shape.

## 0.131.0 (23 November 2026, SI-003 server upload and capture record)

- `files.ts` (additive): `FilePurpose` gains `plan_input` (a member's uploaded plan image; private,
  not moderated, only while `spatial_capture` is on). Migration 0069 adds the enum value.
- `spatial-index.ts` (additive): `SpatialCaptureState`, `PutSpatialCapture`, `SpatialCaptureRecord`
  for `GET`/`PUT /plans/:id/spatial-capture` (table `spatial_captures`, migration 0069).
- No change to any existing shape.

## 0.130.0 (23 November 2026, SI-006 server Snapshot export)

- `plan-export.ts` (additive): `PlanExportKind` gains `spatial_snapshot`; `CreateSpatialSnapshot`
  for `POST /plans/:id/exports/spatial-snapshot`. Read and removed with the existing export routes.
  Migration 0068 widens `plan_exports_kind_ck`. No other shape change.

## 0.129.0 (23 November 2026, SI-008 explain endpoint and calibration admin)

- `spatial-index.ts` (additive): `SPATIAL_EXPLAIN_CAVEAT`, `SpatialExplainRequest`,
  `SpatialExplainReader`, `SpatialExplainFallback`, `SpatialExplainResult` for
  `POST /plans/:id/spatial-explain` (the engine's template answers; a model may only reword it as
  prose, and `finding` is always the engine's). The calibration admin reads and writes the existing
  `SpatialCalibrationSetting` at `GET`/`PUT /admin/spatial/calibration` (Super admin, C1, audited).
- No change to any existing shape.

## 0.128.0 (23 November 2026, SI-003 UI confirm-geometry gate)

- `feature-flags.ts`: `spatial_capture` flipped to built with backing `features.spatial_capture`
  (seed 060). An uploaded plan is confirmed (scale, boundaries, room types, entrance) before the
  Spatial section scores it. No contract shape change (the engine gate already existed).

## 0.127.0 (23 November 2026, SI-007 UI simulation overlays)

- `feature-flags.ts`: `spatial_simulation` flipped to built with backing `features.spatial_simulation`
  (seed 059). The sun-path shading, circulation heatmap and cross-ventilation overlays are drawn on
  the Plan Studio canvas from the deterministic engine. No contract shape change.

## 0.126.0 (23 November 2026, SI-UI Spatial surfaces mounted)

- `feature-flags.ts`: `spatial_findings`, `spatial_recommendations`, `spatial_report` flipped to
  built with backing features; the read-only index, findings, recommendations and Snapshot report
  panels are mounted in the live Plan Studio (web). On in local and staging, off in production
  (seed 058). No contract shape change.

## 0.125.0 (23 November 2026, SI-008 assistive AI and calibration)

- `spatial-index.ts` (additive): `SpatialCalibrationSetting`, `SPATIAL_CALIBRATION_DEFAULT`,
  `calibrationAllowsAssessment` (true only when calibrated AND founder-approved). The AI guardrails
  (the model never sets a number, candidate-suggestion gate, India region guard) are in
  `@tatva/design`.
- `feature-flags.ts`: `spatial_ai` flag (not built, off; needs an AI key).
- No change to any existing shape; the index stays uncalibrated and not an assessment.

## 0.124.0 (23 November 2026, SI-007 environmental simulation)

- `feature-flags.ts`: `spatial_simulation` flag (not built, off). The engine cores (sun-path series,
  per-room sun by hour, geometric cross-ventilation, circulation heatmap) ship in `@tatva/design`;
  the interactive overlays are not built yet.
- No contract shape change.

## 0.123.0 (23 November 2026, SI-006 Snapshot report)

- `spatial-index.ts` (additive): `SpatialSnapshotReport`, `SPATIAL_LIMITATIONS_NOTE`. The report
  data assembly (`assembleSnapshotReport`) is in `@tatva/design`.
- `feature-flags.ts`: `spatial_report` flag (not built, off; PDF render/export UI not built yet).
- No change to any existing shape.

## 0.122.0 (23 November 2026, SI-005 recommendations and rescore)

- `spatial-index.ts` (additive): `SpatialRecommendation`, `SpatialRecommendationKind`,
  `SpatialFeasibility`, `SpatialRescore`, `SpatialPillarDelta`. The ranking and rescore engine
  (`recommendationsForIndex`, `rescore`) is in `@tatva/design`.
- `feature-flags.ts`: `spatial_recommendations` flag (not built, off; Canvas loop UI not built yet).
- No change to any existing shape.

## 0.121.0 (23 November 2026, SI-004 findings)

- `spatial-index.ts` (additive): `SpatialFinding`, `SpatialSeverity`, `SpatialFindingColour`,
  `SpatialFindingScope`, `SPATIAL_SEVERITY_COLOUR`. The finding selector (`selectFindings`) is in
  `@tatva/design`.
- `feature-flags.ts`: `spatial_findings` flag (not built, off; overlay UI not built yet).
- No change to any existing shape.

## 0.120.0 (23 November 2026, SI-003 plan capture)

- `feature-flags.ts`: `spatial_capture` flag added (not built, off everywhere). The SI-003 engine
  core (scale maths and the confirm-geometry gate) ships in `@tatva/design`; the upload and confirm
  UI are not built yet. No other change.

## 0.119.0 (23 November 2026, SI-002 Spatial Intelligence index)

- `spatial-index.ts` (additive): `SpatialIndex` `spatial-index-1`, the ten `SpatialPillarKey`
  dimensions, `SpatialMethod`, `SpatialConfidence`, `SpatialBand` and thresholds, `SpatialPillar`,
  `SpatialRoomRollup`, `SpatialFloorRollup`, `SpatialWeightsSetting` (settings `spatial.weights`),
  default weights and labels. The index is read-only and uncalibrated: `uncalibrated` is always
  true and `assessmentWordingAllowed` always false until SI-008 architect calibration.
- `feature-flags.ts`: `spatial_index` flag added (not built, off everywhere).
- No change to any existing shape.

## 0.1.0 (1 October 2026, P1 Foundation)

- Error envelope and the complete ErrorCode catalogue (08 §1.8, §1.9).
- `GET /health`, `GET /health/ready` (operational, not in the member contract).
- `GET /app/status` with `maintenance` and `server_time` (08 §2.3). The native version fields
  (`min_supported_version`, `latest_version`, MVP-D-118) are added in P3 with force update.
- `settings.maintenance` value schema (08 §1.15).

## 0.2.0 (1 October 2026, P3 identity, slice 1)

- `POST /auth/otp/request`, `POST /auth/otp/verify`, `POST /auth/logout`, `POST /auth/logout-all`, `GET /me`,
  `GET /legal/notices/current`, `POST /me/consents` (`given`, `declined`).
- Native amendment (MVP-D-114): `OtpVerify.client.platform` accepts `android` and `ios`; `OtpVerifyResult`
  carries `session { token, expires_at }` for the device keychain, and every authenticated call sends
  `Authorization: Bearer <token>`. No session cookie in the member realm.
- `purpose = step_up` and consent `withdrawn` are not accepted yet; they arrive with account deletion (A-20)
  and the account screen (A-09).

## 0.3.0 (1 October 2026, P3 identity, slice 2)

- `PATCH /me` (`name`, `locale` en-IN, `contact_warning_seen`), `PATCH /me/roles` (`add`), `PATCH /me/active-role` (`role`).
- Native amendment (MVP-D-114): `PATCH /me/roles` returns `{ user: Me, session: { token, expires_at } }`
  because adding a role rotates the session and the app has no cookie.

## 0.4.0 (1 October 2026, P3 identity, slice 3)

- Staff realm under `/admin`: `POST /admin/auth/login`, `POST /admin/auth/2fa`, `POST /admin/auth/2fa/enrol`,
  `POST /admin/auth/2fa/enrol/confirm`, `POST /admin/auth/password/set`, `POST /admin/auth/logout`, `GET /admin/me`.
- Schemas `StaffRole`, `AdminLogin`, `AdminChallenge`, `AdminCode`, `AdminEnrolStart`, `AdminEnrolment`, `StaffPassword`
  (at least 12 characters), `AdminPasswordSet`, `AdminMe`; constant `ADMIN_SESSION_COOKIE = "__Host-tatva_admin"`.
- `AdminMe.active_grants` is always empty until break-glass grants are built (MVP-D-119).

## 0.5.0 (1 October 2026, P3 identity, slice 4: account deletion)

- `POST /auth/otp/request` accepts `{ purpose: "step_up", step_up_action: "deletion_request" }` with a session and
  no phone (08 §1.4). `data_export_download` is not accepted yet (SC-25).
- `GET /me/deletion-preview` (`DeletionPreview`), `POST /me/deletion-request` (`DeletionRequestCreate` →
  201 `DeletionRequest`, `Idempotency-Key` required), `DELETE /me/deletion-request`.
- Native amendment (MVP-D-114): `DELETE /me/deletion-request` answers 200 `DeletionRestoreResult { user, session }`
  because restoring rotates the session and the app has no cookie.
- `Me.deletion` is filled while a deletion request is pending; `DELETION_PENDING` errors carry `execute_after`.

## 0.6.0 (1 October 2026, P3 identity, slice 5: consent withdrawal, A-17, A-16)

- `POST /me/consents` accepts `action = withdrawn` (purposes still held only); `next = "delete_account"` when an
  essential purpose is withdrawn (REQ-CNS-006).
- `GET /me/consents` (`ConsentHistoryQuery` → `ConsentHistory { data, next_cursor, current }`). Contract addition:
  `current` lists the purposes held per notice (`HeldConsent`).
- `GET /app/status` adds `min_supported_version` and `latest_version` (`{ android, ios }`, `x.y.z` or null)
  (MVP-D-118); schema `AppVersionsSetting` for `settings.app.versions`.

## 0.7.0 (3 October 2026, P3 identity, slice 6: notification core and events)

- `GET /notifications` (`NotificationsQuery` → `NotificationList { data, next_cursor, unread_count }`) and
  `POST /notifications/read` (`MarkNotificationsRead`: exactly one of `ids` or `all`).
- `POST /events` (`EventsBatch` → `EventsResult` with a status per event). Client catalogue `CLIENT_EVENT_PROPS` with a
  strict property schema per event (13 §2.2). Native amendments: `platform` android, ios or web; permission prompt stage
  `system` instead of `browser` (D-P3-34).

## 0.8.0 (3 October 2026, P4 slice 1: taxonomy and professional self-service)

- `GET /taxonomy/categories` (`CategoryList`), `GET /taxonomy/categories/{id}/services` (`ServiceList`), `GET /locations`
  (`LocationsQuery` → `LocalityList`).
- `GET /professionals/me` (`ProfessionalSelf`), `POST /professionals/me` (`CreateProfessional`), `PATCH /professionals/me`
  (`UpdateProfessional` → `ProfessionalUpdateResult`), `POST /professionals/me/categories` (`SetCategories`),
  `PUT /professionals/me/localities` (`SetLocalities` → `LocalitiesResult`), `PUT /professionals/me/services`
  (`SetServices` → `ServicesResult`). `cover_file_id` is not accepted until uploads exist (P5).
- `Me.professional` and `Me.onboarding.professional_step` / `professional_done` are filled.

## 0.9.0 (3 October 2026, P4 slice 3: admin taxonomy)

- `GET`, `POST /admin/taxonomy/categories` (`AdminCategoriesQuery`, `CreateCategory` → `AdminCategory`),
  `PATCH /admin/taxonomy/categories/{id}` (`UpdateCategory`), `POST /admin/taxonomy/categories/{id}/publish`.
- `GET`, `POST`, `PATCH /admin/taxonomy/services` (`AdminServicesQuery`, `CreateService`, `UpdateService` → `AdminService`).
- `GET`, `POST`, `PATCH /admin/locations` (`AdminLocationsQuery`, `CreateLocality`, `UpdateLocality` → `AdminLocality`).
- Every staff write takes `X-Action-Reason` (D-P4-06).

## 0.10.0 (3 October 2026, P4 slice 5: homeowner preferences)

- `GET /me/homeowner-profile` and `PATCH /me/homeowner-profile` (`HomeownerProfile`, `UpdateHomeownerProfile`, `HomeStage`,
  `HomeType`). No address field exists; `budget_band` is refused until `homeowner.budget_bands` has values (MVP-D-043).

## 0.11.0 (3 October 2026, P5 slice 1: files)

- `POST /files` (`CreateFile` → `CreateFileResult`), `POST /files/{id}/complete` and `GET /files/{id}/status` (`FileStatus`),
  `GET /files/{id}` (`FileVariantQuery`, 302), `DELETE /files/{id}`. `MAX_UPLOAD_BYTES`, `UPLOAD_MIME` (JPEG, PNG, WebP;
  D-P5-02), `FilePurpose`.

## 0.12.0 (3 October 2026, P5 slice 2: profile image)

- `UpdateProfessional.cover_file_id` (uuid or null; own, `cover`, clean and approved).
- `ProfessionalSelf.cover_file_id`; `cover_image_url` is now filled for the owner with a 5-minute signed link.
- `AdminFileLink` for `GET /admin/files/{id}` (staff, `X-Access-Reason`).

## 0.12.1 (16 October 2026, design alignment: account and system)

- No shape change. `Me.suspension` is also reported while a deletion is pending for a suspended account, and
  `OtpVerifyResult.next` is then `suspended` instead of `restore`, so A-17 shows the hold with the "Deletion
  scheduled" banner. `suspension.since` is the date A-17 prints ("This started on ...").
- The app no longer calls `DELETE /me/deletion-request` (restore is by support only, MVP-D-119); the route stays.

## 0.13.0 (16 October 2026, design alignment of the admin console)

- `UpdateCategory.if_updated_at` and `PublishCategory { if_updated_at }` (optional): when the category changed after the
  editor loaded it, the write answers 409 `INVALID_STATE` with `ChangedSince` details
  (`{ reason: "changed", changed_by, changed_at }`), so ADM-14 can name who saved first (conflict on save).
- `GET /admin/taxonomy/services` is readable by Support (the ADM-14 editor shows Support the services, read only).
- 401 `SESSION_EXPIRED` in the staff realm carries `details.reason`: `idle` (30 minutes without activity),
  `absolute` (8 hours) or `revoked` (signed out elsewhere, account disabled or two-step verification reset), so ADM-01
  can say why the person was signed out.

## 0.14.0 (16 October 2026, P6 portfolio, phase 1.1: data and contracts)

- New `portfolio.ts` (08 §2.8, P6-PLAN §5 as amended by the addendum): `RoomType`, `PortfolioStatus`,
  `CannotPublishReason`, `ProjectPublicReason`, `ImageCrop` (0 to 1, inside the photo, `4:3` or `1:1`), `ImageStage`,
  `PortfolioImage` (with `file_state.stage`, the derived per-photo stage, and owner-only 5-minute `thumb_url` and
  `display_url`), `PortfolioProjectOwn`, `PortfolioProjectList`, `PortfolioProjectDetail` (`publishable`,
  `unmet_reasons`, effective `cover_image_id`), `CreatePortfolioProject`, `UpdatePortfolioProject`, `AddPortfolioImage`,
  `UpdatePortfolioImage`, `UpdatePortfolioImageResult`, `PortfolioImageOrder`, `DeleteImageQuery`,
  `CannotPublishDetails`, and the settings schemas `PortfolioLimitsSetting`, `PortfolioFeaturesSetting`.
- `CATEGORY_NOT_HELD` (422): a project's category must be one the professional holds (D-P6-15).
- `ProfessionalSelf.projects` (publicly visible projects) and `own_projects` (all non-deleted projects) are typed as
  `PortfolioProjectOwn[]` instead of `unknown[]`. Both are still empty until the owner API ships (phase 1.2).
- Server event props `SERVER_EVENT_PROPS` for `portfolio_created`, `portfolio_image_added`, `portfolio_published`,
  `portfolio_hidden`, `portfolio_deleted`: ids, counts, booleans and a screen id only (D-P6-06).
- OpenAPI: the nine owner portfolio operations under `/professionals/me/portfolio-projects` (D-P6-14). The routes
  themselves are built in phase 1.2; until then they answer 404.

## 0.15.0 (16 October 2026, P6 portfolio, phase 1.3: worker, moderation and staff review)

- `AdminReviewItem.project` `{ id, title, status } | null` (D-P6-26): Image review names the project a portfolio photo
  belongs to; null for a profile image. `GET /admin/files/review` lists portfolio photos only while attached to a
  non-deleted project (uploads never attached are purged by J-15 after 24 hours).
- `POST /admin/files/{id}/moderation` keeps its shape; deciding a portfolio photo now applies the portfolio effects in
  the same transaction (approve: completeness; remove: the hold rule, the cover move, one NTF-33 row; D-P6-24, D-P6-25).

## 0.16.0 (17 October 2026, P7 verification, phase 2.1: data, settings, field encryption, contracts)

- New `verification.ts` (08 §2.9 and §4.4, SRS §14, P7-PLAN §5): enums `ProfessionalVerificationStatus`,
  `VerificationCaseKind`, `VerificationCaseStatus`, `VerificationDocStatus`, `VerificationReasonCode` (the ten 07 codes,
  MVP-D-073), `VerificationEventKind`, `CoaCheckResult`, `ReferenceOutcome`, `RevocationReasonCode`, `VerificationDocType`
  (SRS codes `gov_photo_id`, `gst_certificate`, `trade_licence`, `udyam_registration`), `IdNumberRule`.
- ID number helpers shared by the app and the API: `normaliseIdNumber`, `looksLikeAadhaar` (12 digits are refused in
  every number field, rule `aadhaar_not_accepted`, MVP-D-083), `checkIdNumber` (GSTIN, Udyam, trade licence),
  `idNumberLast4`, `ID_NUMBER_RULE_BY_DOC_TYPE` (the photo ID takes no number, D-P7-03).
- Settings: `VerificationRequirementsSetting` (version `fd1-default-1` with `slots[]`, D-P7-08),
  `LegacyVerificationRequirementsSetting` (the `placeholder-1` shape, still readable), `VerificationSlaHoursSetting`.
- Owner requests and responses: `VerificationRequirementsDetail` (route 1; `VerificationRequirements` stays the P-01 shape
  of `GET /professionals/requirements`), `SubmitVerification`, `ResubmitVerification`, `ReferenceInput`,
  `VerificationStatusView` (P-11), `ProfessionalDashboard` (P-10), `VerificationFacts` (H-33 payload for P8). No response
  carries an ID number, a reference phone or a staff name except `RevealResult`.
- Staff requests and responses: `AdminVerificationQuery`, `AdminVerificationList`, `AdminVerificationCase`,
  `AdminVerificationDocument`, `AdminVerificationReference`, `AdminVerificationCoa`, `RevealRequest`, `RevealResult`,
  `DocumentDecision`, `ReferenceOutcomeUpdate`, `CoaCheck`, `VerificationDecision`, `VerificationDecisionResult`, and
  error details `DecidedFirstDetails` (409 `INVALID_STATE`), `DecisionIncompleteDetails`, `MissingDocumentsDetails`.
- No new error code: the fifteen codes P7 uses were already in the catalogue.
- Server events `verification_submitted` (user), `verification_decided` (staff, never forwarded) and
  `professional_verified` (system), with `SERVER_EVENT_ACTOR` and `SERVER_EVENTS_NEVER_FORWARDED` (D-P7-35).
- OpenAPI: the five owner operations and seven staff operations, with a `staffSession` cookie scheme. The routes are
  built in phases 2.2 and 2.3; until then they answer 404.

## 0.18.0 (17 October 2026, P7 verification, phase 2.7: console ADM-03 and ADM-24)

- `AdminVerificationDocument.uploaded_at`: when the front photo was uploaded, for the ADM-24 facts row.
- `AdminVerificationCase.decision_reason`: the staff reason recorded with the last decision (its audit row), shown on
  the read-only case.
- Route 6 `kind`: `re_review` also lists a pending initial case whose new copy has arrived, and `initial` leaves it
  out, as ADM-03 labels such a case "Re-review" (D-P7-115).

## 0.17.0 (17 October 2026, P7 verification, phase 2.3: staff API, CLI and effects)

- `DocumentDecision.aadhaar_unmasked` (optional `true`, only with `needs_more` and `document_type_not_accepted`): the
  unmasked Aadhaar path of route 9 (MVP-D-083, D-P7-04). The API uses the fixed note `AADHAAR_UNMASKED_NOTE` and deletes
  the document's photos at once.
- The staff routes 6 to 12 now answer (they were 404 since 0.16.0). `ProfessionalUpdateResult.review_required` is true
  when a verified professional's business name, GSTIN, COA number, primary category or a new COA category waits for
  re-review, and `ProfessionalSelf.pending_changes` carries `{ field: { from, to } }` for it (D-P7-17).

## 0.19.0 (21 October 2026, P8 discovery and public web, phase 3.1: data, contracts and rules)

- New `discovery.ts` (08 §2.5 and §2.16, SRS DISCOVERY-001 to 021 and SEO-001 to 011, P8-PLAN §5):
  - Requests: `ListProfessionalsQuery` (structured filters only; `q`, `availability` and other keys refused, MVP-D-077;
    `locality` repeats up to 5; `years_min` 3, 5 or 10, MVP-D-042), `SearchProfessionalsBody` (`.strict()`, `q` 2 to
    100 characters after `normaliseSearchText`, six or more consecutive digits refused with rule `digits_not_allowed`),
    `PublicSlug`, `RESERVED_SLUGS` and `isReservedSlug` (`me`, `search`, `former-*`).
  - Responses: `ProfessionalCard`, `DiscoveryMeta` (`ordering_explained`, `result_count`, `match`, `suggestions`),
    `ProfessionalList`, `ProfessionalCount`, `ProfessionalProfile` with `ProfileViewer`, `PublicVerification` and
    `PublicCheck`, `PublicProjectSummary`, `CanonicalSlug`, `PortfolioProjectPublic` with `PublicProjectImage`,
    `HomeFeed`, `SitemapKind`, `SitemapEntries`, `CreateLead`, `LeadCreated`.
  - Settings: `DiscoverySearchSetting`, `DiscoveryLaunchSetting` (D-P8-07), `DiscoveryTimeoutsSetting` (D-P8-13).
- Changes against 08 (P8-PLAN, recorded as decisions):
  - Images are `cover: { url, width, height, alt } | null` instead of `cover_image_url`, so pages reserve space and
    share previews state their size (SEO-004, D-P8-20, D-P8-23). Project images carry `alt` as well.
  - `verification` adds `references_confirmed` and `checks[]` (one row per check with its own date) to the
    `{ verified_at, checked_doc_types, coa_checked_at }` of 08, for the H-33 rows the sheet draws (D-P8-50).
  - `HomeFeed.conversations`, `upcoming_consultations` and `updates` are empty lists in P8 (P9; consultations and
    follow cut, MVP-D-119; D-P8-40).
  - `CreateLead` drops `utm` values that are not plain tokens to null (13 §2.2) and accepts any existing notice id
    (08: "a current or earlier legal_notices row").
- Server events `search_performed`, `search_no_results` (actor `viewer`: a member or a guest; `query_length` only,
  never the text, 13 §1.3) and `lead_submitted` (actor `guest`, never forwarded). `SERVER_EVENT_ENTITY` values may be
  null (no entity), and `SERVER_EVENT_ACTOR` gains `guest` and `viewer`.
- No new error code: `digits_not_allowed` is a `VALIDATION_FAILED` rule; `INVALID_CURSOR` and `CSRF_REJECTED` exist.
- OpenAPI: the seven P8 operations (`GET /professionals`, `POST /professionals/search`, `GET /professionals/{slug}`,
  `GET /portfolio-projects/{id}`, `GET /home`, `GET /seo/sitemap/{kind}`, `POST /leads`). The routes are built in
  phases 3.2 to 3.4; until then they answer 404.

## 0.20.0 (22 October 2026, P8 discovery and public web, phase 3.3: profile, project, home)

- `GET /taxonomy/categories` takes `?listed=true` (`CategoriesQuery`): only the categories listed publicly (D-P8-07).
  The response shape is unchanged, so installed apps that parse `CategoryList` strictly keep working (D-P8-62,
  superseding the additive `publicly_listed` field of D-P8-47).
- `RESERVED_SLUGS` adds `requirements`, a route of its own under `/professionals` (D-P8-63).
- `room_type` is nullable in `PublicProjectSummary` and `PortfolioProjectPublic`, as the column is.
- OpenAPI: `GET /public/images/{fileId}/{variant}` (PROPOSED, D-P8-21), a 302 to a 5-minute signed link.
- The routes `GET /professionals/{slug}`, `GET /portfolio-projects/{id}` and `GET /home` now answer.

## 0.26.0 (26 October 2026, MB-2 visual foundation)

- Renumbered at the 27 October 2026 merge into `main`: P11 had taken 0.25.0, so the MB entries moved up by one (built as 0.25.0 to 0.31.0, now 0.26.0 to 0.32.0).

- `FilePurpose` gains `board_photo`, `ai_input`, `ai_output`. `ai_input` and `ai_output` are server-only like
  `data_export`; `board_photo` is refused with 403 `FILE_PURPOSE_NOT_ALLOWED` until the own-photo policy exists
  (OD-12). `SERVER_ONLY_PURPOSES` lists the server-only values.
- `FileVariant` (`original`, `display`, `thumb`, `w400`, `w800`) and `FileVariantQuery` accept the two WebP rungs.
- `FileSourceKind` (`user_upload`, `ai_output`, `licensed`, `tatva_owned`).
- `GET /taxonomy/tags` with `TagList` and `TagKind` (MB-2 vocabulary v1).
- `GET /app/flags` with `AppFlags { canvas, boards }`. Deliberately not new keys on `AppStatus` or `FileStatus`:
  installed builds parse both strictly and would reject unknown keys (D-MB2-03).
- `GET /public/images/{fileId}/{variant}/{v}`: approved public derivative as bytes with
  `Cache-Control: public, max-age=31536000, immutable` and an `ETag`; the versionless route redirects to it
  for `w400` and `w800`, and keeps the P8 302 for `display` and `thumb` (D-MB2-08).
- Settings schemas: `FeatureSwitchSetting`, `MediaFeaturesSetting`, `PublicDeliverySetting`, `PhashHammingSetting`.

## 0.27.0 (26 October 2026, MB-3 boards)

- New `boards.ts`: `BoardItemKind`, `WritableBoardItemKind`, `BoardItemState`, `BoardShareKind`, `Swatch`,
  `BoardSnapshot`, `BoardIdea`, `BoardItem`, `BoardCard`, `BoardDetail`, `SharedBoardDetail`, `BoardList`,
  `BoardsQuery`, `CreateBoard`, `UpdateBoard`, `AddBoardItem`, `AddBoardItemResult`, `UpdateBoardItem`,
  `CreateShare`, `Share`, `ShareList`, `SaveSuggestion`, `SavedIn`, `BoardCardPayload`, the error details and
  the `BoardsLimitsSetting` schema (seed 009).
- Routes (Batch A19 MVP subset): `GET/POST /boards`, `GET /boards/suggestion`, `GET /boards/saved-in`,
  `GET/PATCH/DELETE /boards/{id}`, `POST /boards/{id}/items`, `PATCH/DELETE /boards/{id}/items/{itemId}`,
  `GET/POST /boards/{id}/shares`, `DELETE /boards/{id}/shares/{shareId}`,
  `GET /shared-boards/by-conversation/{conversationId}/{boardId}`. All answer 404 while `features.boards` is off.
  `GET /shared-boards/{token}` is reserved and not registered (OD-12).
- `MessageKind` gains `board`; `Message.card` (`BoardCardPayload`) is present only on `board` messages, so
  builds that parse `Message` strictly keep reading every other kind (D-MB3-03). `SendMessage` is unchanged:
  only the share route posts a board message.
- Error codes: `BOARD_NOT_FOUND`, `BOARD_LIMIT_REACHED`, `BOARD_ITEM_LIMIT_REACHED`, `BOARD_NOTE_LIMIT_REACHED`,
  `BOARD_ITEM_EXISTS`, `BOARD_ITEM_KIND_UNAVAILABLE`, `BOARD_SHARE_KIND_UNAVAILABLE`, `BOARD_SHARE_TARGET_INVALID`,
  `BOARD_SHARE_NOT_FOUND`, `BOARD_ITEM_SOURCE_UNAVAILABLE`.
- Server events `board_created`, `board_item_added` (kind only), `board_shared`, `shared_board_opened`: ids and
  kinds only, never a board name, note or swatch name.

## 0.28.0 (26 October 2026, MB-4 Ideas feed)

- `ideas.ts`: `IdeasQuery` (room up to 13, style slugs up to 2, category, locality up to 5,
  `pairs_only`, signed cursor, limit 20 to 50), `Idea`, `IdeaImage` (versioned addresses on the
  immutable public route for `display`, `thumb`, `w400`, `w800`, plus size, `placeholder_hash`,
  alt), `IdeaList` with `meta.thin_supply` and `meta.styles_active`, `IdeaDetail` (colours with
  colour-family names, position in the project, category, locality), `Style`, `StyleList`,
  `IdeasFeedSetting`.
- Routes: `GET /ideas`, `GET /ideas/{id}`, `GET /taxonomy/styles`,
  `GET /professionals/me/portfolio-projects/{id}/ideas-tags`.
- `UpdatePortfolioProject` gains `style_ids` (at most 2) and `show_in_ideas`;
  `UpdatePortfolioImage` gains `room_type`. Project responses are unchanged (D-MB4-06).
- Errors `IDEA_NOT_FOUND` 404, `STYLE_LIMIT` 422, `STYLE_NOT_ACTIVE` 422.

## 0.29.0 (26 October 2026, MB-5 search and related ideas)

- `ideas.ts`: `IdeasSearchFilters`, `IdeasSearchBody` (text in the body only, 2 to 100 characters,
  never six digits in a row; optional cursor for later pages), `Chip`, `IdeasSearchResult` with
  `meta.interpreted`, `meta.residual`, `meta.result_count`, `meta.truncated`, `RelatedIdeas`,
  `IdeasSearchSetting`, `IdeasRelatedSetting`.
- Routes: `POST /ideas/search`, `GET /ideas/{id}/related`. `GET /ideas` also accepts a cursor from a
  search answer and continues that search (the cursor carries the interpreted filters and text).
- `IdeasQuery.cursor` accepts up to 2048 characters (a search cursor carries its filters and text).
- No new error code: the text rules answer `VALIDATION_FAILED` (rule `digits_not_allowed`, as P8),
  a statement timeout answers `SERVICE_UNAVAILABLE`, an ineligible seed `IDEA_NOT_FOUND`.

## 0.30.0 (27 October 2026, MB-6 content operations)

- `content.ts` (admin realm, not in the member OpenAPI): `LicenceId`, `RightsRecord` (the single
  definition of `files.rights`, 21/07 section 9.1), `UpdateFileRights`, `FileRightsResult`;
  `AdminStyle`, `AdminStyleList`, `AdminStylesQuery`, `CreateStyle`, `UpdateStyle`, `RetireStyle`;
  `IdeasExclusionResult`, `AdminIdeasQuery`, `AdminIdeaRow`, `AdminIdeaList`; `DuplicateHint`;
  `RemovalTargetKind`, `RemovalKind`, `RemovalStatus`, `RemovalResolution`, `CreateRemovalRequest`,
  `ResolveRemovalRequest`, `RemovalRequest` (with the derived `overdue`), `AdminRemovalQuery`,
  `RemovalRequestList`; `FileTagRemoveResult`; `RightsClockSetting`.
- `AdminReviewItem.duplicate_of` (exact and near hints) and `AdminReviewQuery` (`filter=duplicates`).
- `ReportTarget` gains `board` (member route `POST /reports`): a board shared into a conversation the
  reporter belongs to; no auto-hide.
- Errors `STYLE_IN_USE` 409, `RIGHTS_INCOMPLETE` 422, `REMOVAL_REQUEST_EXISTS` 409, `TAG_NOT_FOUND` 404.

## 0.31.0 (26 October 2026, MB-7 preferences and measuring)

- `homeowner.ts`: `CanvasPreferences` and `PutCanvasPreferences` for the new
  `GET` and `PUT /me/canvas-preferences` (up to 3 styles and 3 rooms). A separate route, not new keys
  on `HomeownerProfile`, because installed builds parse that response strictly (D-MB7-05).
- `ideas.ts`: `IdeasQuery.prefs` (`0` or `1`); `FeedScope`; `IdeaList.meta.scope` and
  `IdeaList.meta.widened`. The published order is unchanged; preferences only narrow the candidates.
- `platform.ts`: `AppFlags.canvas_prefs`.
- `events.ts`: `ScreenId` accepts `C-nn` and `B-nn`; client events `canvas_feed_viewed`,
  `idea_opened`, `idea_saved`, `ideas_search_submitted`, `board_opened`, `prefs_set`,
  `prefs_cleared`; server events `idea_impression` (one per feed page) and `ideas_search_results`.
- Error `PREFS_TOO_MANY` 422.

## 0.32.0 (27 October 2026, MB-8 AI platform, fake adapter only)

- `ai.ts`: `AiCapability` (7 values, never `measurement`), `AiCapabilityLive` (4), `AiRunStatus`,
  `AiFeedback`, `AiStage`, `AiRunErrorCode`; member shapes `AiRun`, `AiRunSummary`, `AiRunList`,
  `AiRunsQuery`, `AiRunOutput`, `AiProvenance`, `AiProgress`, `AiStatus`, `UpdateAiRunOutput`,
  `ReportAiOutput` (six fixed reasons), `SaveAiOutputToBoard`, `ShareAiOutput`; admin
  `AdminAiRunsQuery`, `AdminAiRunRow`, `AdminAiRunList`, `AdminAiSettings`; the provider port
  (`AiFileRef`, `StructuredRequest`, `StructuredResult`, `ImageEditRequest`, `ImageResult`,
  `CostEstimate`, `AiProvider`, `ProviderSafety`, `AiProviderError`); settings schemas for every
  `ai.*` key; `BoardContext`; `AI_COMPLETION_NOTICE` (NTF-67 text, delivery is P11).
- `platform.ts`: `AppFlags.ai`.
- `consent.ts`: `NoticeKind` adds `ai_processing` on consent rows (never in
  `GET /legal/notices/current`); the purpose is accepted only while `features.ai` is on.
- `safety.ts`: `ReportTarget` gains `ai_output`.
- Errors `AI_LIMIT_REACHED` 429, `AI_POLICY_BLOCKED` 422, `AI_CONSENT_REQUIRED` 403,
  `AI_PHOTO_UNCLEAR` 422, `AI_PHOTO_REFUSED` 422, `AI_DISABLED` 503, `AI_RUN_IN_PROGRESS` 409,
  `AI_RUN_NOT_CANCELLABLE` 409, `AI_RUN_NOT_FOUND` 404.

## 0.33.0 (27 October 2026, first-open release: labelled sample content on staging)

- `is_sample: boolean` (required) at the top level of `ProfessionalCard` (so also `ProfessionalList`
  and `HomeFeed.near_you`), `ProfessionalProfile`, `PortfolioProjectPublic`, `Idea` (so also
  `IdeaList`, `IdeaDetail`, `IdeasSearchResult` and `RelatedIdeas`) and `BoardItem` (true when the
  item is an idea whose professional is a sample; false for every other kind). Backed by
  `professionals.is_sample` (migration 0021). True only for the sample professionals the
  staging-only seed writes (D-FO-01); the app and the web label those "Sample".
- Installed builds that parse these shapes strictly reject the new key: ship the new app build with
  the API that sends it (D-FO-06).
- Numbering: an unmerged P14 branch also planned 0.33.0 and migration 0021; it renumbers at its
  merge, as MB did in D-MB-M01.

## 0.34.0 (29 October 2026, Part 7: P14 admin operations and P15 analytics)

- Numbering: planned as 0.33.0 with migrations 0021 and 0022; the first-open release took 0.33.0 and
  0021 first, so at the merge these became 0.34.0 and migrations 0022 and 0023 (D-P14-76).
- `admin-ops.ts` (08 §4.3, §4.5, §4.6, §4.12): `AdminDashboard`; `AdminUsersQuery` (filters only, no
  free text: 10 C-5), `AdminUserSearch` (exactly one of phone, name, user_id), `AdminUserList`,
  `AdminPersonRecord` (full and Support scope; masked phone "+91 XXXXX X3210"), `AdminRevealRequest` and
  `AdminRevealResult`; `SuspendUser`, `SuspendResult`, `ReinstateUser`, `ReinstateResult`,
  `RevokeSessionsResult`, `PublishingAction`, `PublishingResult`; `AdminReportsQuery`,
  `AdminModerationQueueItem` (report and held image), `AdminReportList`, `AdminReportCase` (user, message
  excerpt, project, photo, board, AI output), `AdminReportPatch`, `AdminReportDecision` (reason code paired
  with the action), `AdminReportDecisionResult`, `AdminHide`, `AdminRestore`; `ModerationReasonCode`,
  `SuspensionReasonCode`, `ModerationSlaHoursSetting`.
- OpenAPI: 17 staff operations under `staffSession` (`registerAdminOps`). The held-image decision stays at
  `POST /admin/files/{id}/moderation` (D-P14-09).
- Server events `admin_login`, `user_suspended`, `user_reinstated`, `report_decided`,
  `data_request_resolved` (13 §2.3.10), never forwarded; actor kind `staff_or_system` for data requests.
- Phase 7.6 (28 October 2026): `AdminPersonRecord` gains `projects` (id, title, status, photos,
  `moderation_hidden`) and `activity` (open and closed conversations) for the ADM-25 Professional and
  Activity tabs (D-P14-59). Same release.
- Phase 7.7 (28 October 2026): `AdminReportCase.subject` (user id, name, role, status) for the ADM-26
  header and "Open subject" (D-P14-67). Same release.
- Phase 7.8 (29 October 2026, P15): `EVENT_SCHEMA_VERSION` for every event; eleven server events
  (`otp_verified`, `signup_completed`, `login_completed`, `logout`, `consent_recorded`, `role_selected`,
  `role_switched`, `deletion_requested`, `deletion_cancelled`, `profile_completed`, `pro_profile_edited`);
  removed `consultation_join_clicked`, `updates_viewed`, `ho_onboarding_completed`; tightened
  `trigger_event`, `stage`, `error_code` and `utm_*` (those events at version 2); `ScreenId` accepts
  `AI-NN`; `CLIENT_ERROR_CODES`. Same release.
- Phase 7.9 (29 October 2026, P15): `OtpVerify.anonymous_id` (optional) for guest linking (D-P15-13).
  Same release.

## 0.35.0 (29 October 2026, A1 Home hub and navigation, Part 8)

- `GET /home/continue` (homeowner): `HomeContinue` with `conversations` (ok or failed, at most 2),
  `boards` (ok, failed or off, at most 4; own boards with at least one item), `ai_designs` (ok, failed
  or off, at most 4; own runs generating, failed, or finished with a kept concept) and `has_continuable`
  (D-70-3 over the sources that answered). `HOME_CONTINUE_LIMITS`.
- A new route, not new keys: `HomeFeed`, `AppFlags` and `Badges` are unchanged because installed builds
  parse them strictly (D-FO-06, D-A1-01). The generated document adds one path and one schema only.

## 0.36.0 (29 October 2026, A2 Canvas and Ideas close-out, Part 9)

- `CreateConversation.origin` (optional, `'idea'` only): set by M-03 when it was opened from C-02, copied
  to the `enquiry_created` event (schema version 2). Request only; no response shape changes (D-A2-05,
  D-FO-06).
- Client events `ideas_filter_applied` (counts per filter group, `pairs_only`, `with_text`) and
  `ideas_end_reached` (`scope` feed or search, `pages`), under the Ideas study's names (D-A2-04).

## 0.38.0 (1 November 2026, A4 board editor and present, Part 11)

- New routes only; no existing schema changes (installed builds parse strictly, D-FO-06):
  - `GET /boards/{id}/canvas` and `PUT /boards/{id}/canvas` (`BoardCanvasView`, `PutBoardCanvas`):
    one canvas per board with a version; a save against an old version answers 409
    `BOARD_CANVAS_CONFLICT` with the server copy (D-A4-04, D-A4-17);
  - `POST /boards/{id}/copy` (`CopyBoard`, `CopyBoardResult`) for "Keep both";
  - `GET /shared-boards/by-conversation/{conversationId}/{boardId}/canvas` (`SharedBoardCanvas`) for
    "View arrangement" (D-A4-15);
  - `POST /boards/{id}/exports`, `GET` and `DELETE /boards/{id}/exports/{exportId}` (`BoardExport`):
    the B-07 PDF, made by J-25 and never kept (D-A4-13).
- Placements: `ItemPlacement` and canvas-only `LabelPlacement` (D-A4-02), client ids `p_` plus 10
  characters (D-A4-24), crop insets in fractions (D-A4-22), layer order by array position (D-A4-23).
- Settings: `limits.boards` gains `placements_per_canvas`, `canvas_large_at`, `undo_steps` (seed 017,
  PROPOSED, D-A4-06); new `features.board_export` (`BoardExportSetting`, D-A4-14), not part of
  `GET /app/flags`.
- `FilePurpose` gains `board_export`, server-only like `data_export` (a client upload with it answers
  403 `FILE_PURPOSE_NOT_ALLOWED`); installed builds never read these files (D-A4-36).
- Error codes `BOARD_CANVAS_CONFLICT` (409), `BOARD_CANVAS_LIMIT_REACHED` (422),
  `BOARD_CANVAS_INVALID` (422), `BOARD_EXPORT_NOT_FOUND` (404).
- Events, version 1: client `board_canvas_opened`, `board_presented`; server `board_canvas_saved`,
  `board_export_requested`, `board_export_delivered` (D-A4-19, D-A4-31). Counts and booleans only.

## 0.37.0 (31 October 2026, A3 Moodboards close-out, Part 10)

- `GET /boards/limits` (member, readable while suspended, 404 while `features.boards` is off):
  `BoardLimits` with the caller's live board count against `boards_per_user`, and `items_per_board`,
  `notes_per_board`, `note_length` from `limits.boards`. B-01 and C-04 show "full" before a refusal
  (D-A3-01; closes the API side of D-A2-20).
- A new route, not new keys: `BoardCard`, `BoardDetail`, `SharedBoardDetail` and `BoardCardPayload` are
  unchanged because installed builds parse them strictly (D-FO-06). The generated document adds one
  path and one schema only.
- Server events `board_share_revoked` (`board_id`, `conversation_id`) and `board_item_removed`
  (`board_id`, `kind`), version 1, user actor (D-A3-19). No board name, note text or swatch name.

## 0.39.0 (2 November 2026, Design Studio Phase 1 Discovery, Track C TC-1; written 31 October 2026 on branch design-studio as 0.38.0, D-TC-03)

- New `studio.ts`: `StudioStatus`, `StudioCategory(List)`, `StudioDesignsQuery` (category slug, up to 13
  rooms, up to 2 style slugs, cursor, limit), `StudioDesign` (title, summary, category, `is_seed`,
  `published_at`, and the source photo in the unchanged `Idea` shape), `StudioDesignList`,
  `StudioDesignDetail` (colours and up to 12 related designs), `StudioFeedSetting`.
- Routes: `GET /studio/status`, `GET /studio/categories`, `GET /studio/designs`, `GET /studio/designs/{id}`.
  `GET /studio/status` is separate from `GET /app/flags`, because installed builds parse `AppFlags`
  strictly (D-MB2-03, DS-05).
- Error code `STUDIO_DESIGN_NOT_FOUND` 404.
- `ScreenId` accepts `ST-nn` (ST-01 Studio feed, ST-02 design detail). The generated document's two
  `source_screen_id` patterns widen to match.
- Client events `studio_opened` (`from`), `studio_design_opened` (`design_id`, `from`) and
  `studio_filter_applied` (`category_set`, `room_count`, `style_count`). Server event `studio_feed_served`
  (`page_size`, `cursor_depth`, `filtered`), viewer actor. All are version 1.
- Settings (seed 018): `features.studio` (off), `studio.feed`, and the `limits.rate` buckets
  `studio_guest_per_ip_min`, `studio_member_per_min` and `studio_detail_per_min`.
- Numbering: `0.37.0` on the unmerged `ai-design-slice` branch clashes with main's `0.37.0`. That branch
  renumbers when it merges after this one.

## 0.40.0 (2 November 2026, AI design slice, Track B TB-1; written 30 October 2026 on branch ai-design-slice as 0.37.0, D-TB-02)

- New `design.ts`: canonical `DesignScene` (one rectangular room in integer mm, openings, objects with
  stable ids), `Measurement` with `estimated` / `calibrated` / `site_verified` states and provenance,
  `ValidationReport` (rule id, basis, measured and required mm, source, measurement state), `DesignDna`,
  library items and materials, projects, versions, adapt candidates with per-item signals, link shares.
- Routes: `GET /design/status`, `GET /design/library`, `GET|POST /design/projects`, `GET|DELETE
/design/projects/{id}`, `PUT /design/projects/{id}/scene`, `GET /design/projects/{id}/versions`,
  `POST /design/projects/{id}/adapt`, `PUT /design/projects/{id}/share`, `GET /design/shared/{token}`.
- `GET /design/status` is separate from `GET /app/flags` so installed builds that parse `AppFlags`
  strictly never meet a new key (D-MB2-03).
- Error codes: `DESIGN_PROJECT_NOT_FOUND` 404, `DESIGN_SHARE_NOT_FOUND` 404, `DESIGN_LIMIT_REACHED` 422,
  `DESIGN_ROOM_REQUIRED` 422, `DESIGN_VERSION_CONFLICT` 409.
- Settings: `features.design_studio` (off), `limits.design`, `limits.rate.design_write_per_min` (seed 019).
- `ScreenId` accepts the `DS` prefix for the design studio screens DS-01 to DS-05.
- `Measurement.on_site_confirmed` (optional): tape, laser and scan measurements are `site_verified` only
  with it; the API recomputes `state` on save (D-TB-03).

## 0.41.0 (5 November 2026, room analysis on the fake adapter, Track B TB-2; version set at merge, D-TB-20)

- `AiCapabilitiesSetting`: setting `ai.capabilities` with `room_analysis`, `design_brief`, `room_redesign`
  and `moodboard`, all false (seed 020, D-TB-10).
- Batch A25 schemas (routes arrive in TB2.2 and TB2.3): `RoomPhotoCheckRequest`, `RoomPhotoCheck`
  (`ok` or `warn` with reasons), `CreateRoomAnalysis`, `PatchRoomAnalysis`, `RoomAnalysisEdits`.
- `RoomAnalysis` output: no measurement field; `refusal` is `person`, `document` or `not_a_room`; soft
  warnings in `warnings` (D-TB-13, differs from the MB-9 draft at `22/10:146`).
- One reason list: `RoomPhotoRefusal` and `RoomPhotoWarning` (D-TB-12). Error details for the existing
  `AI_PHOTO_REFUSED` (`RoomPhotoRefusedDetails`) and `AI_PHOTO_UNCLEAR` (`RoomPhotoUnclearDetails`:
  `still_checking`, `warnings_not_accepted`); no new error code.
- `AiRoute` type exported (TB2.2).
- `POST /ai/room-photos` (TB2.2): body `RoomPhotoCheckRequest`, 200 `RoomPhotoCheck`; homeowner only; `ai_input` uploads
  through `POST /files` while `features.ai` and `ai.capabilities.room_analysis` are on.
- `POST /ai/room-analysis` (TB2.3): body `CreateRoomAnalysis` (`file_id`, `accept_warnings`), needs a passed
  intake check; `PATCH /ai/room-analysis/{runId}`: body `PatchRoomAnalysis`, corrections kept in
  `output.user_edits`.
- New schemas only; no existing response shape changes (D-FO-06). The AI routes (A24 and A25) are not in
  the OpenAPI document yet: MB-8 never registered A24, and TB-2 did not register A25. Registering both is
  a Track B follow-up (B-BL-03).

## 0.42.0 (5 November 2026, one Canvas feed, Studio search and curation, Track C TC-2; version set at merge, D-TC-20)

- `GET /canvas/feed` (D-TC-09 to D-TC-11): `CanvasFeedQuery` (the `IdeasQuery` fields plus
  `studio_category`), `CanvasFeedItem` (`{ kind: 'idea', idea }` or `{ kind: 'design', design }`) and
  `CanvasFeedList` (`data`, `next_cursor`, and the Ideas `meta`). New route and shapes only; `GET /ideas`,
  `Idea`, `IdeaList` and the Studio shapes are unchanged (D-FO-06).
- `CreateConversation.origin` and the `enquiry_created` event accept `studio_design` beside `idea`
  (D-TC-16). A request and event enum widening; no response shape changes.
- `POST /studio/search` (ST-03, D-TC-13): `StudioSearchFilters`, `StudioSearchBody` (text in the body only,
  as Ideas search) and `StudioSearchResult` (`StudioDesign` items, the interpreted chips, the residual
  text, the count). Server event `studio_search_results` (`result_count`, `chip_count`; never the text).
- Studio curation, admin realm (D-TC-14, D-TC-22 to D-TC-25): `StudioDesignStatus`,
  `StudioCategoryStatus`, `AdminStudioDesign`, `AdminStudioDesignsQuery`, `AdminStudioDesignList`
  (with counts per status), `AdminStudioCandidate`, `AdminStudioCandidatesQuery`,
  `AdminStudioCandidateList`, `CreateStudioDesign`, `UpdateStudioDesign`, `AdminStudioCategory`,
  `AdminStudioCategoryList`, `CreateStudioCategory`, `UpdateStudioCategory`; eleven paths under
  `/admin/studio/` in the OpenAPI document. Error codes `STUDIO_IDEA_NOT_ELIGIBLE` (422),
  `STUDIO_DESIGN_EXISTS` (409), `STUDIO_CATEGORY_NOT_FOUND` (404), `STUDIO_CATEGORY_EXISTS` (409),
  `STUDIO_CATEGORY_NOT_ACTIVE` (409), `STUDIO_CATEGORY_IN_USE` (409). New shapes only.
- App events (TC2.5): client event `studio_search_submitted` (`chip_count`, `text_length`; never the
  text) for ST-03, and `studio_design_opened.from` accepts `canvas` (a design tile in the one Canvas
  feed) and `search` (ST-03). Request enum widening only.

## 0.43.0 (6 November 2026, design brief, AI moodboard and sharing a brief on the fake adapter, Track B TB-3; version set at merge, D-TB-36)

- Design brief (TB3.1, D-TB-24, D-TB-25): `DesignBrief` (MB-9 `Brief` without `budget_band` while
  MVP-D-043 is open) and `DESIGN_BRIEF_JSON_SCHEMA`; `DesignBriefSections`, `DesignBriefVersion`
  (`ai_runs.output.versions[]`); `BriefTimeline` with `BRIEF_TIMELINE_LABEL` and "Not stated";
  requests `CreateDesignBrief` (a `budget_band` key is refused) and `PatchDesignBrief` (the
  timeline is never edited). New error `AI_BRIEF_LOCKED` (409). New shapes only.
- AI moodboard (TB3.1, D-TB-26 to D-TB-28): `Moodboard` (4 to 6 colours, 2 to 5 materials, 2 to 4
  furniture directions, one line, no image field) and `MOODBOARD_JSON_SCHEMA`; `CreateMoodboard`
  (from one brief or one room reading), `SwapMoodboardItem`, `SaveMoodboardAsBoard`,
  `SavedMoodboardBoard`. New shapes only.
- Brief messages (TB3.1, D-TB-29 to D-TB-31): `MessageKind` gains `brief` and `ai_image` (the
  second reserved for TB-5); `Message` gains an optional `brief` (`BriefCardPayload`, marked
  `type: 'brief'`; `card` is unchanged); header `x-tatva-message-kinds` (`HEADER.messageKinds`,
  `EXTRA_MESSAGE_KINDS`) and `BRIEF_FALLBACK_TEXT`. A client that does not send the header never
  receives the new kind or the `brief` key: it reads a brief as a `text` message, so every installed app
  keeps parsing message lists.
- Routes (TB3.2 to TB3.4): `POST /ai/briefs`, `PATCH /ai/briefs/{runId}`, `POST /ai/moodboards`,
  `POST /ai/moodboards/{runId}/swap`, `POST /ai/moodboards/{runId}/save-as-board`, and
  `POST /ai/runs/{id}/share` live for done briefs (201 `Message`). Like the other AI routes they are
  not yet in the OpenAPI document (B-BL-03).

## 0.44.0 (6 November 2026, Design Studio community Phase 1 skeleton, Track C; version set at merge, D-TC-36)

- `community.ts` (new): `StudioPostKind`, `StudioPostStatus`, `StudioVisibility`, `CreditState`,
  `StudioLikeTarget`, `StudioCommentStatus`, `InterestAxis`, `InterestSource`, `StudioContentLabel`,
  `MemberHandle` (D-TC-35), `CommunityStatus` and `COMMUNITY_SCREENS` (ST-03, ST-10 to ST-14, ST-20,
  ADM-30 to ADM-36).
- `library.ts` (new): `LibraryAssetStatus` (the thirteen statuses in order), `ContentChannel`,
  `LibraryStatus`.
- `GET /community/status` and `GET /admin/studio/library/status` in the OpenAPI document (D-TC-31).
- Error codes `COMMUNITY_DISABLED` (404), `STUDIO_POST_NOT_FOUND` (404), `STUDIO_COMMENT_NOT_FOUND`
  (404), `MEMBER_PROFILE_NOT_FOUND` (404), `HANDLE_TAKEN` (409), `POST_NOT_EDITABLE` (409),
  `POST_LIMIT_REACHED` (429), `CREDIT_NOT_PENDING` (409), `LIBRARY_ASSET_NOT_FOUND` (404),
  `LICENCE_EXPIRED` (409), `BLOCKED_TEXT` (422).
- Client events `studio_feed_viewed`, `studio_post_opened`, `studio_post_created`,
  `studio_post_published`, `studio_like_toggled`, `studio_comment_posted`, `studio_follow_toggled`,
  `studio_shared`, `studio_hidden_item`, `studio_profile_viewed`, `studio_foryou_opted_in`; server
  events `studio_post_moderated`, `library_asset_transitioned` (both never forwarded),
  `studio_notification_batched`. New names and shapes only; nothing existing changes (D-FO-06).

## 0.45.0 (6 November 2026, connect boards and AI on the fake adapter, Track B TB-6; version set at merge, D-TB-45)

- AI moodboard from a board (TB6.1, D-TB-39, D-TB-40): `CreateMoodboard.from` also accepts
  `{board_id, include_notes?}`, the person's own board only; a board shared with them answers 404.
  A new request variant.
- Shared boards (TB6.1, D-TB-41): for the person a board is shared with, `tag` is `made_with_ai` when
  the board was made by the AI (it was always `shared` there). A value inside the existing enum; the
  owner's views are unchanged.

## 0.46.0 (6 November 2026, content library, licence records and the rights-first Studio reader, Track C TC-3; version set at merge, D-TC-37)

Content library, licence records and the rights-first reader (TC-3). The version is set at merge (0.45.0
or later, D-TC-37).

- TC3.1 (6 November 2026): `FilePurpose` gains `library_asset` (migration 0030), and it joins
  `SERVER_ONLY_PURPOSES`, so a member can never create one (D-TC-37).
- `LicenceId` gains the four agreement names `written-licence`, `contributor-agreement`,
  `manufacturer-agreement`, `creator-agreement` (D-TC-39). Admin shapes only; no app parses it. NC and
  ND licences are still never admitted.
- `RightsRecord` gains optional `allowed_ai_features`, `allowed_ai_training`, `hotlink_only` (booleans)
  and `licence_record_id` (the `content_licences` row id) (D-TC-40). Still strict; every existing record
  stays valid.
- `library.ts`: row shapes `LibrarySource`, `LibraryLicence`, `LibraryAsset`, `LibraryAssetEvent` and
  enums `ContentSourceStatus`, `LibraryContentKind`, `LibraryActorType` for the 0031 tables (admin realm,
  routes in TC3.2). The `LibraryStatus.licensed_content` comment is reworded to say the switch covers
  external files only (X-14, D-TC-47); the shape is unchanged.
- No member route, response shape or OpenAPI path changes (D-FO-06); the generated OpenAPI document
  is unchanged.
- TC3.2 (6 November 2026): admin routes under `/admin/studio/library/` for sources (`GET`, `POST`,
  `PATCH sources/{id}`), licences (`GET`, `POST`, `PATCH licences/{id}`) and assets (`GET`, `POST`,
  `GET` and `PATCH assets/{id}`, `POST assets/{id}/relink`, `assets/{id}/upload`,
  `assets/{id}/upload/complete`, `assets/{id}/transition`), in the OpenAPI document. Schemas
  `CreateLibrarySource`, `UpdateLibrarySource`, `LibrarySourceList`, `CreateLibraryLicence`,
  `UpdateLibraryLicence`, `LibraryLicencesQuery`, `LibraryLicenceList`, `CreateLibraryAsset`,
  `UpdateLibraryAsset`, `LibraryAssetsQuery`, `LibraryAssetList`, `LibraryAssetFile`,
  `LibraryAssetDetail`, `LibraryChecklist`, `LibraryTransitionRequest`, `LibraryRelinkRequest`,
  `LibraryUploadRequest`; settings schemas `LibraryMinLongEdgeSetting`, `LibraryImportSetting`.
- Error codes `LIBRARY_TRANSITION_REFUSED` (409, `details.missing`), `LIBRARY_SOURCE_NOT_FOUND`
  (404), `LIBRARY_LICENCE_NOT_FOUND` (404), `LIBRARY_CHANNEL_REFUSED` (422, `details.reason`),
  `LICENCE_IMMUTABLE` (409). `LIBRARY_IMPORT_REFUSED` waits for the import job (TC3.4).
- The server event `library_asset_transitioned` now has its emitter (every library status move).
- TC3.3 (6 November 2026): the rights-first reader on new member routes only (D-TC-46).
  `GET /studio/feed` (query `StudioDesignsQuery`; answer `StudioFeedList`, items
  `{ kind: 'idea_design', design: StudioDesign }` or `{ kind: 'library_design', design: LibraryDesign }`;
  cursor scope `studio_feed`) and `GET /studio/library-designs/{id}` (`LibraryDesignDetail`, 404
  `STUDIO_DESIGN_NOT_FOUND`), both in the OpenAPI document. New schemas `LibraryDesignLabel`
  (`licensed`, `product_photo`, `tatva_editorial`), `LibraryDesign`, `StudioFeedItem`, `StudioFeedList`,
  `LibraryDesignDetail`. `StudioContentLabel` gains `tatva_editorial` (D-TC-48).
- Unchanged (D-FO-06): `StudioDesign`, `StudioDesignList`, `StudioDesignDetail`, `StudioSearchResult`,
  `CanvasFeedItem`, `CanvasFeedList` and `Idea`, and the routes that return them.
- TC3.4 (6 November 2026): `POST /admin/studio/library/import` (super admin, reason R, 202
  `LibraryImportStarted { run_id }`), in the OpenAPI document. Schemas `LibraryImportRequest`
  (`source_id`, `licence_id`, `queries` 1 to 10 of up to 60 characters, optional `cap` 1 to 200),
  `LibraryImportStarted`, `LibraryImportRefusal` (the reasons J-36 and the route give), constant
  `LIBRARY_IMPORT_LICENCES` (the dry-run allowlist without the Tatva licences). Error code
  `LIBRARY_IMPORT_REFUSED` (409, `details.reason`) (D-TC-51).
- TC3.5 (6 November 2026): `POST /admin/studio/library/assets/bulk` (Operations, reason C1;
  `LibraryBulkRequest` with 1 to 200 distinct `ids` and a `category_slug` or a `to_status`; answer
  `LibraryBulkResult` with one `LibraryBulkItem` per id), `POST /admin/studio/library/assets/{id}/clear-duplicate`
  (Operations, reason C1; answer `LibraryAsset`) and `GET /admin/studio/library/duplicates`
  (`LibraryDuplicatesQuery`; answer `LibraryDuplicateList` of `LibraryDuplicate` pairs, other kind
  `LibraryDuplicateOther`), all in the OpenAPI document (D-TC-54, D-TC-55). `LibraryAssetList` gains
  `counts`, one count per status under the other filters, for the console tabs (admin shape added in
  TC3.2 on this branch, not yet released). No member shape changes.

## 0.47.0 (6 November 2026, living room and bench in the app, Track B TB-7; version set at merge, D-TB-54)

- Bench sizing (TB7.2, D-TB-46, D-TB-47): `BenchRequest` (a wall, optional people, storage, material
  and a segment of the wall), `BenchSpanCheck`, `BenchOption` (with `shortfall_mm`; `object` null
  when it does not fit) and `BenchProposal` for `POST /design/projects/{id}/bench-options`. New
  shapes only.
- `POST /design/projects/{id}/adapt` now answers living-room candidates (D-TB-48); the response
  shape is unchanged.

## 0.48.0 (6 November 2026, Studio find, suggestions, popular and related chips, facets and the category page, Track C TC-4b; version set at merge, D-TC-59)

Search, categories and discovery across the Studio (TC-4b; D-TC-59 to D-TC-74). Version set at merge
(0.48.0 or later).

- TC4.1 (6 November 2026): new shapes only, no route yet. `ChipKind`, `ChipKey` (`kind:slug`, at most
  60 characters; refuses numbers, emails, URLs and free text), `ChipRef`, `StudioFindScope`,
  `StudioFindBody` (optional `q`, `chips` up to 12, `category`, `scope` default `designs`, `cursor`,
  `limit`; at least one of text, chips or category, rule `empty`), `StudioFindResult` (discriminated by
  `scope`: `StudioFindDesigns` with `StudioFeedItem` data and `meta.dropped_count`, or
  `StudioFindPeople` with `ProfessionalCard` data), `StudioSuggestQuery` (1 to 40 letters, combining
  marks, spaces and hyphens; rule `letters_spaces_hyphens_only`), `StudioSuggestion`,
  `StudioSuggestList`, `StudioChipList`, `StudioRelatedQuery`, `StudioCategoryPage`,
  `StudioFacetsQuery`, `FacetBasis`, `StudioFacets`, and the settings `StudioSearchSetting`,
  `StudioSearchPopularSetting`, `StudioFacetsSetting` (seed 024).
- Events (D-TC-66, D-TC-71): server `search_chips_used { surface, chip_keys }` (viewer, never
  forwarded); client `studio_suggest_used`, `studio_popular_used`, `studio_related_used`,
  `studio_people_opened`, `studio_category_opened { category_id, from }` (entity `category_id`),
  `studio_facet_applied { kind }`; `studio_search_submitted` gains optional `scope` (schema version 2;
  earlier builds' events still pass).
- `COMMUNITY_SCREENS` gains `ST-04` (Category page).
- TC4.2 (6 November 2026): `POST /studio/find` (body `StudioFindBody`, answer `StudioFindResult`;
  cursor scope `studio_find`, bound to scope, filters and text; 400 `VALIDATION_FAILED` rule `empty`,
  `INVALID_CURSOR` for a cursor from another route or scope) and `GET /studio/categories/{slug}`
  (`StudioCategoryPage`; 404 `NOT_FOUND` for an unknown, malformed, draft or inactive slug), both in
  the OpenAPI document. `POST /studio/search` keeps its shape; its results widen for a room word to
  designs filed in the one-room Studio category for that room (D-TC-62, C-BL-03).
- TC4.3 (6 November 2026): `GET /studio/search/suggest` (`StudioSuggestQuery`, answer
  `StudioSuggestList`), `GET /studio/search/popular` and `GET /studio/search/related`
  (`StudioRelatedQuery`; both answer `StudioChipList`), all in the OpenAPI document. Related answers
  400 `VALIDATION_FAILED` (rule `unknown`) for a well-formed key the dictionary does not know.
- TC4.4 (6 November 2026): `GET /studio/facets` (`StudioFacetsQuery`, answer `StudioFacets`; 404
  while `features.studio_facets` is off, 400 for an unknown category), in the OpenAPI document. With
  the switch on, material and colour family chips sent to `POST /studio/find` filter instead of
  joining the text; the request and answer shapes are unchanged.
- Unchanged (D-FO-06): every existing response shape, including `StudioSearchResult` and `Chip`.

## 0.49.0 (6 November 2026, design detail page and content kinds, Track C TC-5b; version set at merge, D-TC-75)

The detail page, content kinds, attribution and today's actions (TC-5b; D-TC-75 to D-TC-90). Version
set at merge (0.49.0 or later).

- TC5.1 (6 November 2026): new shapes only, no route yet. `StudioContentKind` (six kinds),
  `StudioKindTag`, `StudioCredit` (discriminated by `kind`: `professional` with `role: photo`, `name`
  and `slug`; `source` with `source_name`, the licence text verbatim and a nullable `url`; `ai`, never
  a person), `StudioDesignAttribution` (`design_id`, `content_kind`, `tag`, `credit`, nullable
  `rights_line` of 1 to 120 characters, `badges { reviewed, site_verified_sizes }`),
  `StudioDesignCommunity` (`likes_count`, `liked`, `comments_count`, `saved`),
  `StudioSameMakerList` (at most 12 `StudioDesign`), and the setting `StudioRightsLineSetting`
  (seed 025). `StudioFeedSetting` gains optional `same_maker_limit` (0 to 12).
- `StudioContentLabel` gains `concept_by` (D-TC-77).
- Events: client `studio_carousel_swiped { index }` (0 to 49, D-TC-85); `studio_category_opened.from`
  gains `detail` (schema version 2; earlier builds' events still pass, D-TC-87).
- Unchanged (D-FO-06): every existing response shape.
- TC5.2 (6 November 2026): `GET /studio/designs/{id}/attribution` (`StudioDesignAttribution`),
  `GET /studio/designs/{id}/community` (`StudioDesignCommunity`) and
  `GET /studio/designs/{id}/same-maker` (`StudioSameMakerList`), in the OpenAPI document. Each answers
  for idea and library designs, 404 `STUDIO_DESIGN_NOT_FOUND` exactly as the design's detail route
  does, and 429 `RATE_LIMITED` with `Retry-After`. The frozen routes keep their shapes.

## 0.50.0 (6 November 2026, member controls: board description, Not for me and interests, Track C TC-6a; version set at merge, D-TC-91)

Member controls (TC-6a, community run order step 15; D-TC-91 to D-TC-97). Version set at merge. Link
sharing and own photos on boards are not in this Part (their founder gates are not recorded).

- Boards: `BoardItemKind` gains `post` (migration 0033, schema only; `AddBoardItem` accepts the kind and the
  API answers 422 `BOARD_ITEM_KIND_UNAVAILABLE`). `UpdateBoard` gains optional `description` (at most 280,
  trimmed, null or empty clears; phones and links are 422 `BLOCKED_TEXT`). New `BoardDetails`
  `{ board_id, description }` on new routes `GET /boards/{id}/details` (owner) and
  `GET /shared-boards/by-conversation/{conversationId}/{boardId}/details` (recipient, the B-06 rule).
- Community: `HiddenItemKind`, `HideResult` for `POST` and `DELETE /studio/designs/{id}/hide` and
  `/ideas/{id}/hide`; `Interests`, `PutInterests`, `InterestOption`, `InterestsLimitsSetting`
  (`limits.interests`, seed 026), `InterestAxisKey` and the details of the two new errors for
  `GET` and `PUT /me/interests`. `COMMUNITY_SCREENS` gains `ST-05` Interests.
- Errors: `INTERESTS_TOO_MANY` (422), `INTERESTS_UNKNOWN` (422).
- Ideas and the one feed: `IdeasQuery.prefs` accepts `2` (chosen interests too, while
  `features.community` is on); `IdeaList.meta` gains optional `interests`, sent only for `prefs=2`.
- Events: client `studio_hidden_item` now `{ item_kind, item_id, from }` (schema version 2; the Phase 1
  placeholder was never sent), new client `studio_hidden_undo { item_kind, item_id }` and
  `interests_saved` (counts per axis). No names, tag ids or text.
- Unchanged (D-FO-06): `BoardDetail`, `SharedBoardDetail`, `BoardCard`, `FeedScope`,
  `CanvasPreferences` and every other existing response shape.

## 0.51.0 (6 November 2026, scene v2 and editor P1, Track B TB-8; version set at merge, D-TB-67)

Scene v2 and editor P1 (TB-8; D-TB-55 to D-TB-67). Version set at merge (next free after 0.50.0).

- TB8.1 (6 November 2026): new shapes only, no route yet. `DesignSceneV2` (`schema_version: 2`,
  constant `DESIGN_SCENE_V2_SCHEMA_VERSION`): every v1 field plus `DesignRoomV2` (`shape`
  `rectangle` or `l_shape`, `notches` of `RoomNotch` at most one per `RoomCorner`, an `l_shape`
  needs one and a `rectangle` none; `wall_thickness_mm` nullable), `structure` (`StructureElement`:
  `StructureColumn` with a centre and measured width and depth, or `StructureBeam` with an axis, an
  offset, a width and a measured `depth_below`), `services` (`ServicePoint`: `ServiceKind`, wall,
  measured `position` along the wall, height) and `rule_overrides` (`RuleOverride`: rule id, values,
  a reason of 10 to 300 characters, nullable `by_user_id` and `at`). Ids stay unique across
  openings, objects, structure and services. `DesignSceneAny` (v1 or v2 by `schema_version`) and
  the request `SaveDesignSceneAny`. Responses for clients that ask for v2: `DesignProjectV2`,
  `AdaptCandidateV2`, `AdaptResultV2`, `SharedDesignV2` (the v1 shapes with the scene typed v2).
- Errors: `DESIGN_SCENE_NEWER` (409, D-TB-57), `DESIGN_OVERRIDE_NOT_ALLOWED` (422, D-TB-61).
- Header: `HEADER.sceneVersions` = `x-tatva-scene-versions` (D-TB-56).
- Unchanged (D-TB-56): `DesignScene`, `DesignRoom`, `DesignProject`, `SaveDesignScene`,
  `AdaptCandidate`, `AdaptResult`, `SharedDesign`, `BenchOption` and every other existing shape.

## 0.52.0 (6 November 2026, design assistant on the fake adapter, Track B TB-9; version set at merge, D-TB-83)

Design assistant on the fake adapter (TB-9; D-TB-68 to D-TB-83). Version set at merge (D-TB-83).

- TB9.1 (6 November 2026): new shapes only, no route yet. New module `assistant.ts`:
  `BriefWeights` (storage, seating, circulation, light, privacy, work; whole numbers 0 to 3;
  `BRIEF_WEIGHT_KEYS`, `DEFAULT_BRIEF_WEIGHTS` all 1), `BedSize`, `BriefWants`, `ToldLengthAbout`,
  `LengthArg` (`{ quote, from: "member" }`, no number field), `ToldLength` (a `Measurement` that
  must be `typed_by_user` and `estimated`), `AssistantBrief`, `ToldLengthPatch`, `BriefPatch`,
  `AssistantIntent`, `AssistantAsk`, `AssistantStep` (the model's typed answer: reply, optional
  ask, brief patch, intent; no coordinate or size field at any depth, AC-05), `AssistantNumber`,
  `BriefConflictKind`, `BriefConflict` (rule id and the numbers the engine computed),
  `AssistantToolName` and `AssistantToolCall` (eight tools; no approve, save or move tool),
  `AssistantState`, `AssistantBlockReason`, `AssistantTurn`, `ASSISTANT_MAX_TURNS` (40),
  `AssistantSession`, `AssistantTurnRequest` (`text` 1 to 1,000, `client_turn_id` uuid),
  `AssistantTurnResult`, `AssistantLayoutsRequest` (`anyway?`) and `AssistantLayoutsResult`
  (`AdaptResultV2` plus `weights`, `conflicts`, `anyway`). Every shape is strict.
- AI: `AiCapability` gains `design_assistant` (D-TB-68); `AiCapabilitiesSetting` gains an optional
  `design_assistant` key (missing reads as off, so stored settings stay valid);
  `AdminAiSettings.paused_capabilities` allows 8 entries (was 7).
- TB9.2 (6 November 2026): errors `DESIGN_BRIEF_CONFLICT` (409: layouts asked while brief
  conflicts are open; `details.conflicts`) and `DESIGN_ASSISTANT_STALE` (409: the session was
  written by another request). OpenAPI paths `GET` and `DELETE /design/projects/{id}/assistant`,
  `POST /design/projects/{id}/assistant/turns` (`AssistantTurnRequest` to `AssistantTurnResult`)
  and `POST /design/projects/{id}/assistant/layouts` (`AssistantLayoutsRequest` to
  `AssistantLayoutsResult`); components `AssistantSession`, `AssistantTurnResult`,
  `AssistantLayoutsResult`. No shape changed.
- Unchanged (D-FO-06): `AiCapabilityLive`, `AiStatus` (`GET /ai/status`), `AdaptResult`,
  `AdaptResultV2` and every other existing response shape.

## 0.53.0 (6 November 2026, design exports, Track B TB-10; version set at merge, D-TB-96)

- Design: `DesignExportFormat` (`dxf`, `glb`), `DesignExportQuery` and the strict `DesignExport`
  {format, filename, content_type, bytes, data_base64, units, estimated_count, engine,
  generated_at} (D-TB-92). OpenAPI path `GET /design/projects/{id}/export?format=dxf|glb`.
- Unchanged (D-FO-06): every existing response shape. No new error code (400
  `VALIDATION_FAILED`, 404 `DESIGN_PROJECT_NOT_FOUND`, 422 `DESIGN_ROOM_REQUIRED` are existing).

## 0.54.0 (7 November 2026, trust and organisation fixes, Track C TC-15; version set at merge)

Trust and organisation fixes (TC-15; D-EV-01 to D-EV-07, decision log D-TC-122 onward). Version set
at merge. No existing response shape changes (D-FO-06).

- TC15.1 (6 November 2026, D-EV-01, D-TC-123): `ReportTarget` gains `library_design` (a library
  design by its design id; no subject, never auto-held). `AdminReportTarget` gains the
  `library_design` case (`design_id`, `asset_id`, `title`, `source_name`, `licence_id`, `file_id`,
  `status`). Server event `report_created` version 2 (`target_type` gains `library_design`); the
  same enum value lands in `board_item_added` and `board_item_removed` (both version 2) for TC15.2.
- TC15.2 (7 November 2026, D-EV-02, D-EV-04, D-TC-124, D-TC-125): `BoardItemKind` and
  `WritableBoardItemKind` gain `library_design`; `AddBoardItem` gains
  `{ kind: "library_design", design_id }`; `UpdateBoardItem.item_note` (trimmed, at most 280, null
  or empty clears); `SavedInQuery` takes exactly one of `portfolio_image_id` or
  `library_design_id`. New module `board-extras.ts`: `BoardLibraryItem`, `BoardItemNote`,
  `BoardExtras`, served by `GET /boards/{id}/extras` and
  `GET /shared-boards/by-conversation/{conversationId}/{boardId}/extras`. `BoardDetail`,
  `SharedBoardDetail` and `BoardItem` are unchanged; a library item never appears in their item
  lists. New server event `board_item_noted` (`board_id`, `kind`, `has_note`). OpenAPI regenerated.
- TC15.3 (7 November 2026, D-EV-03, D-TC-126): `StudioDesignsQuery.real_projects_only` (`true` or
  `false` as text), `StudioSearchBody.real_projects_only` and `StudioFindBody.real_projects_only`
  (booleans), all optional; new `StudioPreferences` for `GET` and `PUT /studio/preferences`. Client
  event `studio_real_projects_toggled` (`on`, `from` feed or search). OpenAPI regenerated.
- TC15.4 (7 November 2026, D-EV-05 to D-EV-07, D-TC-127 to D-TC-129): error code
  `AI_INPUT_NOT_ALLOWED` (422, `details.reason` `licence` or `training`); `BoardContext.items[].kind`
  gains `library_design`. `BLOCKED_TEXT` now also answers board names, note items and canvas labels
  (no shape change). OpenAPI regenerated.

## 0.55.0 (7 November 2026, professional AI on the fake adapter, Track B TB-11; version set at merge, D-TB-113)

- New `pro-tools.ts`: `ProTool` (`client_brief`, `quotation`, `client_update`) and
  `PRO_TOOL_CAPABILITY`; model outputs `ProBriefDraft`, `QuotationDraft` (descriptions and units
  only, no figure field) and `ClientUpdateDraft` with their JSON schemas for the `p1` prompts;
  document bodies `ClientBriefBody`, `QuotationBody`, `ClientUpdateBody`; `quotationTotals` and
  `quotationGaps` (paise, from the professional's figures only); `ProDocument`, `ProDocumentList`,
  `StartProDraft`, `CreateProDocument`, `PatchProDocument`, `SendProDocument`, `ProToolsStatus`,
  `DocumentCardPayload`, `DOCUMENT_FALLBACK_TEXT`.
- Routes `GET /conversations/{id}/pro-tools`, `POST /conversations/{id}/pro-tools/{tool}/drafts`,
  `POST` and `GET /conversations/{id}/pro-documents`, `GET`, `PATCH`, `DELETE /pro-documents/{id}`,
  `POST /pro-documents/{id}/new-version`, `POST /pro-documents/{id}/send`. OpenAPI regenerated.
- `MessageKind` gains `document`; `Message` gains an optional `document` key, present only for a
  client that lists `document` in `x-tatva-message-kinds` (as `brief`); every other client reads a
  plain text line. `EXTRA_MESSAGE_KINDS` is `['brief', 'document']`.
- `AiCapabilitiesSetting` gains optional `pro_brief`, `boq_draft`, `client_update`. `GET /ai/status`
  is unchanged.
- Error codes `PRO_TOOLS_UNAVAILABLE` (422, `details.reason`), `PRO_DOCUMENT_NOT_FOUND` (404),
  `PRO_DOCUMENT_LOCKED` (409), `PRO_DOCUMENT_INCOMPLETE` (422, `details.gaps`).

## 0.56.0 (7 November 2026, Plan Studio Part 1, PS-1 via DS-002; version set at merge)

- New `plan.ts`: the whole-home plan model `PlanScene` (`plan-1`) with `PlanId`, `PlanSource`,
  `Provenance`, `PlanLength`, `PlanNode`, `WallKind`, `PlanWall`, `PlanOpeningKind`, `PlanSwing`,
  `PlanOpening`, `PlanRoom`, `Facing`, `HomeKind`, `BudgetBand`, `PlanPriority`, `PlanBrief`,
  `PlanUnderlay`, `PlanReview` and `PlanLimits` (400 walls, 800 nodes, 200 openings, 100 rooms);
  checks `PlanFindingSeverity`, `PlanRuleBasis`, `PlanFinding`, `PlanStatusStep`; API shapes
  `PlanSummary`, `PlanList`, `PlanDetail`, `CreatePlan`, `SavePlan`, `GeneratePlanRequest`,
  `PlanVariant`, `GeneratePlanResult`, `PlanStatus`, `PlanLimitsSetting`.
- Routes `GET /plans/status` (optional session), `GET` and `POST /plans`, `POST /plans/generate`,
  `GET`, `PUT` and `DELETE /plans/{id}`, behind `features.plan_studio` (off). They are not yet
  registered in the OpenAPI document; the regenerated document is unchanged.
- No change to any existing shape.
- Merge choices (DS-002, for DS-004 to record as D-DS rows): PS-1's `M18_HOME_PLAN_TABLES` in
  `packages/db/src/schema.ts` is renamed `M20_HOME_PLAN_TABLES` (main already uses M18 and M19);
  the settings count after the merge is 77, measured by the migrator test (seeds 029 and 030 add no
  keys; seed 031 adds `features.plan_studio` and `limits.plans`); the version is 0.56.0, the next
  free minor in `RESERVATIONS.md`.

## 0.57.0 (7 November 2026, plan-2, DS-006; version set at merge)

- `PlanScene` is now the `plan-2` document (`PLAN_SCHEMA = 'plan-2'`): new fields `display_units`
  (`PlanDisplayUnits`), `north` (`PlanNorth`, `PlanNorthSource`), `levels` (`PlanLevel`,
  `PlanSignedLength`; the underlay moves from the top level onto a level), `columns`
  (`PlanColumn`), `stairs` (`PlanStair`, `PlanStairKind`), `voids` (`PlanVoid`, `PlanVoidKind`),
  `furniture` (`PlanFurniture`, `PlanFurnitureSize`, `PlanFurnitureSizeSource`,
  `PlanFurnitureCategory`, `PLAN_KNOWN_FURNITURE_CATEGORIES`), `annotations` (`PlanAnnotation`),
  `dimensions` (`PlanDimension`, `PlanDimAnchor`) and `layers` (`PlanLayer`,
  `PlanLayerSystemKey`). Nodes and rooms gain `level_id`; rooms gain `finishes`
  (`PlanRoomFinishes`); `WallKind` adds `partition` and `glass`; the plot is `PlanPlot` with
  `outline`, `road_sides` (`PlanSheetSide`) and `rule_set_id`; `PlanUnderlay` gains optional
  `source_id` and `page`. The refine checks ids across every array, levels, stairs, voids, layers,
  dimension anchors, annotation targets and per-level limits.
- Renamed and kept for reading: `PlanSceneV1` (`PLAN_SCHEMA_V1 = 'plan-1'`, accepting exactly what
  0.56.0's `PlanScene` accepted), `PlanNodeV1`, `PlanWallV1`, `WallKindV1`, `PlanRoomV1`,
  `PlanUnderlayV1`, `PlanLimitsV1`. New `PlanSceneAny` (discriminated on `schema`).
- `PlanLimits` is now per plan (levels 6, nodes 2,400, walls 1,200, openings 600, rooms 300,
  columns 300, stairs 12, voids 24, furniture 600, annotations 300, dimensions 600, layers 32);
  `PlanLevelLimits` keeps the 0.56.0 values per level.
- Request bodies: `CreatePlan.scene` and `SavePlan.scene` are `PlanSceneAny` (either version).
  Responses `PlanDetail.scene` and `PlanVariant.scene` are `plan-2`.
- `package.json` stays 0.56.0 on the branch; 0.57.0 is reserved in `RESERVATIONS.md` for the merge.

## 0.58.0 (8 November 2026, plan room to room designer link, DS-007; version set at merge)

- New `PlanRoomLinkBase` in `plan.ts` (strict), with `PlanRoomLinkNotch`, `PlanRoomLinkOpening`
  and `PlanRoomLinkStateKey`: what a projection of one plan room into a room-designer scene held
  (`room_id`, `level_id`, `plan_version`, `engine`, `shape`, inner `width_mm`, `depth_mm`,
  `ceiling_height_mm`, `wall_thickness_mm`, `notches`, `openings` and the measurement state of
  each length), so the engine's `reconcilePlanRoom` can report which side changed. DS-037 stores
  it with the link. No existing shape changes; `DesignScene`, `DesignSceneV2` and `SceneOrigin`
  are untouched (ADR 0004).
- `package.json` is 0.58.0, reserved in `RESERVATIONS.md` for DS-007.

## 0.59.0 (8 November 2026, project record and the estimate, PR-1; version set at merge)

- New `project-record.ts` (PR1.1, D-PR1-04 to D-PR1-12): `ProjectStatus`, `OPEN_PROJECT_STATUSES`,
  `EstimateStatus`, `LineKind`, `ProjectEventKind`, `ProjectCancelCode`, `ProjectSide`, `ProjectNeed`,
  limits (`PROJECT_TITLE_MAX`, `ESTIMATE_LINES_MAX` 300, `ESTIMATE_TERMS_MAX`, `REASON_MIN`/`REASON_MAX`
  and others), `LineQuantity`, `LineRatePaise`, `GstRatePercent`, `LineSpec`, `LineSource`,
  `EstimateLineInput`, `EstimateLine`, `EstimateTotals`, `EstimateLineField`, `EstimateDiff`,
  `EstimateDraftBody`, `SendEstimateBody`, `Estimate`, `EstimateSummary`, `EstimateList`,
  `AcceptEstimateBody`, `DeclineEstimateBody`, `FillFromDesignBody`, `FillFromQuotationBody`,
  `ProjectDesignLink`, `Project`, `ProjectSummary`, `ProjectListQuery`, `ProjectList`,
  `CreateProjectBody`, `PatchProjectBody`, `LinkProjectDesignBody`, `CancelProjectBody`,
  `ProjectEventCardPayload`, `FORMER_PROFESSIONAL_NAME`; pure helpers `estimateLineAmount`,
  `computeTotals`, `diffEstimates`, `projectEventFallbackText`. Units and GST reuse `QuotationUnit`
  and `GstMode` from `pro-tools.ts`.
- Error codes `PROJECT_STATE` (409) and `ESTIMATE_STALE` (409).
- `MessageKind` gains `project_event`; `EXTRA_MESSAGE_KINDS` gains `project_event`; `Message` gains an
  optional `project_event` key, present only on that kind and only for a client that lists it.
- Server events `project_created`, `estimate_sent`, `estimate_accepted`, `estimate_declined`,
  `estimate_change_sent`, `project_cancelled` (anchor `project_id`; no amounts, no free text).
- OpenAPI: the PR-1 routes under `/conversations/{id}/projects` and `/projects` registered (built in
  PR1.2, behind `features.project_record`, off); document regenerated. No existing shape changes
  except the additive enum values and the optional `project_event` key.
- PR1.2 (D-PR1-26 to D-PR1-29): `CreateProjectBody` gains optional `board_id`; `ProjectEventCardPayload`
  gains optional `reason` and `cancel_code`; `ESTIMATE_INCOMPLETE` (422, `details.reason` `empty`,
  `unpriced` with `details.line_nos`, or `change_reason`). OpenAPI: `POST /projects/{id}/nudge` (204),
  `against` optional on the diff route, and the send route lists ESTIMATE_INCOMPLETE; document regenerated.
- PR1.3 (D-PR1-37): `ScreenId` accepts the `PR` prefix (PR-01 to PR-14, the project record screens);
  additive, every id valid before stays valid. OpenAPI document regenerated.
- PR1.4 (D-PR1-52 to D-PR1-58): staff read-only shapes `AdminProjectPerson`, `AdminProjectEvent`,
  `AdminProjectRecord`, `AdminProjectListQuery`, `AdminProjectListItem`, `AdminProjectList` and
  `ADMIN_PROJECT_EVENTS_MAX` (500). OpenAPI: `GET /admin/projects` and `GET /admin/projects/{id}` (staff
  session, `X-Access-Reason`); document regenerated. All new; no existing shape changes.
- `package.json` is 0.59.0, the next free minor in `RESERVATIONS.md` at the merge (main took 0.57.0
  and 0.58.0 for DS-006 and DS-007).

## 0.60.0 (8 November 2026, wall faces, joins, columns and true areas, DS-014; version set at merge)

- `PlanColumn.rotation_deg`: optional, 0 to under 360 degrees, anticlockwise on screen (the
  D-DS-105 angle convention); the engine reads a missing value as 0. `plan-2` documents written
  before 0.60.0 parse and save unchanged (no field is added); `plan-1` documents are untouched.
- No other shape changes. `WallKind` already held `exterior`, `interior`, `partition` and
  `glass` (0.57.0, D-DS-022); column ids were already in the duplicate-id check and
  `PlanLimits.columns` (300) already existed. Column sizes stay 100 to 3,000 mm.
- `package.json` is 0.60.0: PR-1 merged first with 0.59.0, so DS-014 took the next free minor at merge (`RESERVATIONS.md`).

## 0.61.0 (8 November 2026, floors and stairs, DS-015; version set at merge)

- `PlanStair.landing_mm` (optional `PlanLength` or null: the landing depth along the first flight
  of a turning stair; absent or null reads as the stair width) and `PlanStair.turn` (optional
  `left`, `right` or null; absent or null reads as right). `plan-2` documents written before
  0.61.0 parse and save unchanged.
- `PlanFinding.level_id` (optional string): the engine sets it on findings of plans with more than
  one level; single-level findings are unchanged, so stored and golden outputs stay identical.
- `PlanScene` refine: a void linked to a stair must lie on the level the stair reaches ("Void v1
  must be on the level its stair reaches"). No editor wrote stairs before DS-015.
- No other shape changes: levels, stairs, voids and their limits came with 0.57.0 (DS-006).
- `package.json` is 0.61.0, reserved in `RESERVATIONS.md`; if another Part merges first the next
  free minor is used at merge.

## 0.62.0 (8 November 2026, plot and site model, DS-018; version set at merge)

- `PlanSite` (new): the plot as a closed simple polygon of 3 to 12 corners in integer mm with a
  positive shoelace area in plan numbers; `edges[i]` (one per corner) holds the edge length's
  provenance and an optional class override (`front`, `rear`, `side`); `road_edges` (edge index
  and road width with provenance; zero allowed, no repeats); `entrance_edge` (index or null);
  `rule_set` (`city` by id and version, `national` guidance with typed setbacks, or `custom` typed
  numbers; null: none). The refine rejects self-crossing outlines, edges under 100 mm, a negative
  area, and road or entrance indices past the last edge. Bounds (`PlanSiteBounds`) are Tatva
  bounds, labelled: setbacks 0 to 50 m, coverage 0 to 100 per cent, FAR 0 to 10, height 1 to
  100 m, floors 1 to 20, road width 1 to 100 m.
- `PlanScene.site` (optional `PlanSite` or null): `plan-2` documents written before 0.62.0 parse
  and save unchanged. True north stays the plan's `north`.
- `GeneratePlanRequest.site` (optional `PlanSite`): the server checks the brief against the
  buildable area and places plans inside a rectangular one; refusals stay in `refused`.
- Helpers `isSimpleRing` and `ringArea2` (pure, used by the refine).
- `package.json` is 0.62.0, reserved in `RESERVATIONS.md`; if another Part merges first the next
  free minor is used at merge.

## 0.63.0 (8 November 2026, generator v2, DS-019; version set at merge)

- `PlanGeneratorEngine` (new): `v1` (PS-1's band generator) or `v2` (the rule-based layout search;
  no AI provider, no learned model).
- `GeneratePlanRequest.engine` (optional): absent means the server's setting
  `features.plan_generator_v2` decides (off: `v1`, so existing callers get unchanged output).
- `PlanVariant.engine`, `score` (whole number 0 to 100), `components` (up to six
  `PlanScoreComponent`: key, label, value 0 to 100, weight), `reasons` (up to eight
  `PlanScoreReason`: tone `good` or `bad`, text) and `vastu` (`PlanVastuScore` or null: met and of
  out of the three existing preferences, the items, and the note "a preference, not a building
  rule"), all optional. v1 variants carry none of them; a client never sends a score.
- `GeneratePlanResult.problems` (optional, up to three plain sentences): why a layout is missing
  when fewer than three are returned.
- No other shape changes. `package.json` is 0.63.0, reserved in `RESERVATIONS.md`; if another
  Part merges first the next free minor is used at merge.

## 0.64.0 (8 November 2026, multi-floor generation, DS-021; version set at merge)

- `PlanBrief.floors` (optional): one to three `PlanFloorBrief` (ground floor first), each with
  `bedrooms` and `bathrooms` (0 to 4), `kitchen` (`closed`, `open` or `none`), `extras` (as
  `PlanBrief.extras`), optional `living` (a living room on a floor without a kitchen) and optional
  `label`. More than three floors is refused with "Tatva lays out up to three floors."
- `PlanBrief.stair` (optional): `internal`, `external` or `either`. `PlanBrief.kind` (optional):
  `single`, `g_plus` or `duplex`; absent means `single` for one floor and `g_plus` for more.
- Brief rules (refinements): a duplex has exactly two floors, exactly one kitchen ("A duplex needs
  one kitchen.") and no external stair; a G+1 or G+2 has a kitchen on the ground floor; the home
  has at least one bedroom and one bathroom; a floor with a kitchen keeps its living room; `stair`
  needs two or more floors. A brief without `floors` parses and means exactly what it did.
- `PlanExtra` (new, the existing extras enum, now shared), `PlanFloorBrief`, `PlanFloorKitchen`,
  `PlanStairChoice`, `PlanHomeLayout`, `PLAN_MAX_FLOORS`, `PLAN_FLOOR_LIMIT_MESSAGE` and
  `PLAN_DUPLEX_KITCHEN_MESSAGE` exported.
- `PlanScoreComponent.key` adds `wet_stacking`, `stair_position` and `floor_circulation`;
  `PlanScoreReason.tone` adds `info`; `PlanVariant.components` up to nine and `reasons` up to ten.
- No other shape changes. `package.json` is 0.64.0, reserved in `RESERVATIONS.md`; if another
  Part merges first the next free minor is used at merge.

## 0.65.0 (8 November 2026, Studio AI capabilities on the fake adapter, DS-042; version set at merge)

- `AiCapability` gains `plan_brief`, `plan_edit`, `plan_explain` and `plan_render`;
  `AiCapabilitiesSetting` gains them as optional switches (missing reads as off). They are not in
  `AiCapabilityLive`, so `GET /ai/status` is unchanged. Every switch is false in seed 034.
- New Studio AI shapes: `PlanAiCapability`, `PlanAiInlineCapability`, `PlanBriefDraftOutput`,
  `PlanEditToolCall`, `PlanEditStepOutput`, `PlanExplanationOutput`, `PlanAiStatusReason`,
  `PlanAiStatus` (route `GET /api/v1/plans/ai/status`; 404 while `features.plan_studio` is off).
- `AdminAiSettings.paused_capabilities` may hold every capability (its cap of 8 is lifted).
- No real provider, key or route: OD-02, OD-03, OD-08 and MVP-D-003 stand (D-DS-200 to D-DS-209).

## 0.66.0 (8 November 2026, bill of quantities without rates, DS-056; version set at merge)

- `plan-boq.ts` (new): `PlanBoq` (`schema` `boq-1`, `plan_id` and `version` or null on the device,
  `title`, `generated_at` passed in, `unit_preference` `metric` or `imperial`, `rooms`,
  `home_lines`, `notes`, the fixed `disclaimer`), `BoqRoom` (room and floor ids and names, `status`
  `measured`, `not_closed` or `failed` with a `reason`, `lines`), `BoqLine` (`id`, `category`,
  `item`, `quantity`, `unit` from `QuotationUnit`, `formula`, `depends_on_state`, `source_counts`
  per `PlanSource`, `caution`), `BoqCategory` with labels, `BoqSourceCounts`, `PlanBoqQuery`
  (`version`, `units`), and the constants `BOQ_DISCLAIMER` and `BOQ_CAUTION_TEXT`.
- Every shape is strict and has no price, rate, amount, currency or wastage field (D-AID-09;
  SD-12 is RECOMMENDED, not decided). A contract test checks that such keys are refused.
- No change to existing shapes. `package.json` is 0.66.0, reserved in `RESERVATIONS.md` (DS-021
  holds 0.64.0 and DS-042 0.65.0); if another Part merges first the next free minor is used at
  merge.

## 0.67.0 (8 November 2026, brief understanding on the fake adapter, DS-044; version set at merge)

- `plan-ai.ts` brief section (new, additive): `PlanBriefField`, `PlanBriefQuote` (1 to 120
  characters), `PlanBriefDraftPlot` (`width`, `depth`, `unit` `ft`, `m` or `yd`, `quote`),
  `PlanBriefQuestion` (`field`, `text` up to 140), `PlanBriefLanguage`, `PlanBriefDraft` (every
  brief field as `{ value, quote }`, extras and priorities one quote per item, up to five
  questions, `language`, `flags`), `PlanBriefReadRequest` (`text` 1 to 2,000 characters after
  trim), `PlanBriefFallbackReason` and `PlanBriefReadResult` (route `POST /api/v1/plans/brief/read`),
  and `PLAN_BRIEF_DRAFT_P2_JSON_SCHEMA` (seed 035's inactive `p2` prompt row).
- `PlanBriefDraftOutput` (DS-042 `p1`) stays for seed 034's stored schema only; no code parses a
  model output with it. Every shape is strict and holds no coordinate key (D-DS-230 to D-DS-233).
- `package.json` is 0.67.0, reserved in `RESERVATIONS.md`; if another Part merges first the next
  free minor is used at merge.

## 0.68.0 (8 November 2026, Indian home data, DS-051; version set at merge)

- `HomeKind` gains `row_house` and `villa` (D-DS-240). Older briefs with `apartment` or
  `independent_house` read unchanged. An unknown kind is refused with `HOME_KIND_MESSAGE`
  ("Choose an apartment, an independent house, a row house or a villa.").
- `PlanBrief.vastu_preferences` (optional, additive, D-DS-241): the Vastu preference ids switched
  on (`PL-VASTU-nn`, at most 20). Absent means every preference in the default set. `vastu`
  stays a boolean, so old and new briefs share one shape and the generate route accepts both.
- No other change. `package.json` is 0.68.0, reserved in `RESERVATIONS.md` (DS-044 holds 0.67.0,
  not merged at reservation time); if the order of merges changes, the next free minor is used at
  merge.

## 0.69.0 (12 November 2026, drawing sheets as a server PDF, DS-063; version set at merge)

- `plan-export.ts` (new): `PlanSheetsSetting` (`features.plan_sheets`: `enabled`, `url_ttl_seconds`
  60 to 3600, `sweep_after_minutes` 5 to 1440), `PlanSheetPaper` (`A4`, `A3`), `PlanSheetSchedules`,
  `CreatePlanSheets` (`version` optional, `paper`, `levels` optional, 1 to 10 distinct level ids,
  `schedules`), `PlanExportKind` (`sheets`), `PlanExportStatus`, `PlanExportStage` (`queued`,
  `reading_plan`, `drawing_sheets`, `writing_file`, `ready`, `failed`, `cancelled`),
  `PlanExportFailure` (`render`, `plan_gone`, `cancelled`), `PlanExport` and `PlanSheetsJob`.
- `FilePurpose` and `SERVER_ONLY_PURPOSES` gain `plan_export` (migration 0043).
- Server events `plan_sheets_requested { plan_id, paper, level_count }` and
  `plan_sheets_delivered { plan_id, page_count }` (D-DS-256).
- Error codes `PLAN_VERSION_NOT_FOUND` (409) and `PLAN_LEVEL_NOT_FOUND` (422).
- Additive only. Reserved in `RESERVATIONS.md` (DS-044 holds 0.67.0 and DS-051 0.68.0); if the
  merge order changes, the next free minor is used at merge.

## 0.70.0 (12 November 2026, tool-calling plan assistant on the fake adapter, DS-045; version set at merge)

- `plan-ai.ts` edit section (new, additive): `PlanToolName` (twelve tools, a closed list),
  `PlanToolQuote`, `PlanLengthUnit`, `PlanSide`, `PlanStatedLength` (`value`, `unit`, optional
  `inches`, `quote`), `PlanToolCall` (a strict argument shape per tool; no coordinate key),
  `PLAN_EDIT_MAX_TOOL_CALLS` (8), `PlanAssistantAsk`, `PlanEditStep` (`reply`, optional `ask`,
  `tool_calls`, `flags`), `PlanAssistantTurnRequest` (`text` 1 to 600, `selection` up to 20 ids,
  `version`), `PlanAssistantBlockKind`, `PlanAssistantFallbackReason`, `PlanAssistantCommand`,
  `PlanAreaChange`, `PlanAssistantProposal`, `PlanAssistantTurnResult` (route
  `POST /api/v1/plans/:id/assistant/turn`), and `PLAN_EDIT_STEP_P2_JSON_SCHEMA` (seed 037's
  inactive `p2` prompt row).
- `PlanEditStepOutput` and `PlanEditToolCall` (DS-042 `p1`) stay for seed 034's stored schema only
  (D-DS-260 to D-DS-264).
- `package.json` is 0.70.0, reserved in `RESERVATIONS.md` (0.68.0 DS-051 and 0.69.0 DS-063 are
  reserved ahead of it); if the order of merges changes the next free minor is used at merge.

## 0.71.0 (12 November 2026, explanations grounded in rules, DS-046; version set at merge)

- `plan-ai.ts` explain section (new, additive): `PLAN_EXPLANATION_MAX_TEXT` (600),
  `PLAN_EXPLANATION_MAX_CITATIONS` (6), `PlanRuleId`, `PlanExplanationCitation`,
  `PlanExplanationReader` (`rules`, `model`), `PlanExplanation` (`text`, `citations`, `reader`),
  `PlanRuleSourceFrom`, `PlanRuleEntry` (a rule catalogue entry), `PlanExplainTarget` (a finding
  by rule id and element ids, or a generated layout by index), `PlanExplainRequest`,
  `PlanExplainFallbackReason`, `PlanExplainResult` (route `POST /api/v1/plans/:id/explain`),
  `PLAN_ADVICE_PHRASES` and `PLAN_SOURCE_WORDS_PATTERN` (shared by the `plan_explain` hook and the
  engine's explanation guard).
- `PlanExplanationOutput` (DS-042 `p1`) is unchanged and is the model's output shape; no seed
  changes (D-DS-270 to D-DS-274).
- `package.json` is 0.71.0, reserved in `RESERVATIONS.md`; if the order of merges changes the next
  free minor is used at merge.

## 0.88.0 (16 November 2026, BF-121 rule provenance and jurisdiction; took 0.88.0 at merge because EC-007 used 0.86.0 and EC-008 holds 0.87.0)

- `plan-requirement-patch.ts`: `RequirementCity` (free text, trimmed, 1 to 60 characters, no
  markup or control characters); optional nullable `city` in the requirement values (so in
  `HomeRequirements` and `RequirementPatch`); `RequirementField` gains `city`.
- `plan-requirements.ts`: optional nullable `HomeRequirements.city_rule_set_id`, set only by the
  engine through its fixed alias table (not in `RequirementPatch`). Additive: requirements saved
  before 0.88.0 still parse. Reserved in `RESERVATIONS.md`; if the order of merges changes, the
  next free minor is used at merge.

## 0.89.0 (16 November 2026, BF-090 generic furniture; reserved as 0.88.0, took 0.89.0 at merge because BF-121 used 0.88.0)

- `plan.ts`: `PlanFurniture.item.kind` gains `generic` (a generic piece, not a real product) and
  `PlanFurnitureSizeSource` gains `generic_standard` (a standard size, cited or labelled an
  estimate) (D-BF-0900). Additive: plan files saved before 0.89.0 parse unchanged, and an unknown
  kind is still refused.

## 0.90.0 (16 November 2026, EC-008 room photos; reserved as 0.87.0, took 0.90.0 at merge because BF merged 0.88.0 and 0.89.0 first and the package was already past 0.87.0)

- `room-photos.ts`: `RoomPhotoSet` (up to `ROOM_PHOTOS_MAX` = 5 photos, one main view, a
  `low_resolution` warning), its request bodies, `RoomFindingDetails` (walls in view, openings,
  surface materials, furniture, lighting, each with a confidence word), `RoomAnalysisV2` and
  `ROOM_ANALYSIS_V2_JSON_SCHEMA`, `RoomProvenance` (photos, not calibrated, no measurements),
  `PatchRoomFindings` and `RoomReadingFindings` (D-EC-0801 to D-EC-0806).
- OpenAPI: 10 paths under `/rooms/photo-sets` and `/rooms/readings/{runId}`. Additive:
  `RoomAnalysis` is unchanged, so installed app builds still parse stored readings.

## 0.91.0 (16 November 2026, BF-194 Vastu edits by words; reserved as 0.90.0, took 0.91.0 at merge because EC-008 used 0.90.0)

- `plan-ai.ts`: `PlanToolName` gains `improve_vastu`; `PlanToolCall` gains its strict shape
  (`scope`: `plan` or a `RoomRef`; optional `keep` lock ids, at most 20; `quote`; optional
  `choice` 1 to 3, set by the screen) and `IMPROVE_VASTU_CHOICES_MAX` (D-BF-1940). The tool is
  left out of the stored `plan_edit` `p2` schema until BF-110 adds its prompt row. Additive.
  Reserved in `RESERVATIONS.md`; if another Part merges first with 0.90.0, the next free minor is
  used at merge.

## 0.92.0 (16 November 2026, BF-091 furniture by words; reserved as 0.91.0, took 0.92.0 at merge because BF-194 took 0.91.0)

- `plan-ai.ts`: `PlanToolName` gains six furniture tools, `place_furniture`, `move_furniture`,
  `rotate_furniture`, `remove_furniture`, `replace_furniture` and `furnish_room`, each with a
  strict `PlanToolCall` shape and no coordinate key (D-BF-0911). New `PlanGenericFurnitureKey`
  (the 30 generic keys, kept equal to `GENERIC_FURNITURE` in `@tatva/design` by a test),
  `FurnitureRef` (id, the selected piece, an exact key or a category, optionally in a room),
  `PlanFurnitureTarget` and `FURNITURE_COUNT_MAX` (4). The six tools are left out of the stored
  `plan_edit` `p2` schema until BF-110 adds their prompt row. Additive. Merged together with
  BF-194 (0.91.0) at int-11, so the closed tool list has 32 names.

## 0.93.0 (16 November 2026, EC-009 AI room redesign; built as 0.91.0, took 0.93.0 at merge because BF-194 and BF-091 took 0.91.0 and 0.92.0)

- `room-redesign.ts`: `CreateRoomRedesign` (a saved room, words, a style, how much change as
  `refresh`, `moderate` or `makeover`, things to keep, 1 to 4 variations, an optional design
  project), `ReviseRoomRedesign` (one variation, the whole picture or one of nine parts),
  `SaveRoomRedesign`, `RoomRedesign` (the run, project and version, request, kept variation) and
  its list, plus `redesignInstruction` and `REDESIGN_RULES`, the fixed words sent to the model
  (D-EC-0901 to D-EC-0907). No price, size or brand field anywhere.
- OpenAPI: 5 paths under `/rooms/redesigns`.
- `feature-flags.ts`: `ai_redesign` and `redesign_variations` are built (the first needs a provider
  key, the second follows it). Additive.

## 0.94.0 (16 November 2026, EC-011 redesign versions; built as 0.95.0, took 0.94.0 at merge because it merged before BF-110, which held 0.94.0 on its branch)

- `redesign-versions.ts`: `RedesignVersionKind` (`original`, `ai_redesign`, `copy`), `RedesignVersion`,
  `RedesignVersionList`, `RestoreRedesignVersion` (`expected_current_version_id`, 409
  `DESIGN_VERSION_CONFLICT` when another device moved it), `UpdateRedesignVersion` (note, 500
  characters), `DuplicateRedesignVersion`, `REDESIGN_NOTE_MAX`.
- Paths: `GET /rooms/projects/{projectId}/versions`, `POST /rooms/versions/{versionId}/restore`,
  `PATCH /rooms/versions/{versionId}`, `POST /rooms/versions/{versionId}/duplicate`. Additive.
- Keeping a variation (`POST /rooms/redesigns/{runId}/save`) now also adds it to the timeline; the
  response shape is unchanged.

## 0.95.0 (16 November 2026, BF-081 account saving: DS-008 to DS-011; reserved as 0.93.0, took 0.95.0 at merge because EC-009 and EC-011 took 0.93.0 and 0.94.0)

- `auth.ts` (DS-008, SD-01 option B): `MEMBER_SESSION_COOKIE` (`__Host-tatva_member`),
  `CSRF_COOKIE` (`__Host-tatva_csrf`), `CSRF_HEADER` (`x-tatva-csrf`); `WebVerify` (the phone
  app's `OtpVerify` without `client`), `WebSignInResult` (no token in the body; the session is
  only in `Set-Cookie`), `WebSignInStatus`, `MemberSession` (no IP, no token) and
  `MemberSessionList`. The phone app's `OtpVerify` and `OtpVerifyResult` are unchanged.
- `home-projects.ts` (DS-009, new): `HomeProjectSummary`, `HomeProjectDetail` (with `brief`, the
  beginner's `requirements` as BF-030 `HomeRequirements`, and `design` turns and locks,
  D-BF-0812), `HomeProjectPlan`, `HomeProjectList`, `HomeProjectListQuery`, `CreateHomeProject`,
  `UpdateHomeProject`, `DuplicateHomeProject`, `HomeProjectDesign`, `HomeProjectLimitsSetting`.
- `plan.ts`: `PlanSummary.project_id` (optional, nullable), `CreatePlan.project_id` (optional),
  `PlanListQuery` (DS-009); `SavePlan.note` and `SavePlan.kind` (`save` or `autosave`),
  `PlanVersionKind`, `PlanVersionSummary`, `PlanVersionList`, `PlanVersionDetail`,
  `PlanVersionListQuery`, `RestorePlanVersion`, `CreateAlternative`, `PlanCompareQuery`,
  `PlanPairCompareQuery`, `PlanComparison` (DS-011).
- `errors.ts`: `PROJECT_ARCHIVED` (409).
- All additive: installed phone builds and earlier web builds still parse every response. The web
  sign-in, home project and version routes are not in the OpenAPI document, as no `/plans` route
  is today.

## 0.96.0 (16 November 2026, BF-110 model path wiring on the fake adapter; reserved as 0.94.0, took 0.96.0 at merge because EC-009 took 0.93.0, EC-011 0.94.0 and BF-081 0.95.0)

- `plan-requirements.ts`: `PlanInterpretRequest` (`text` up to `PLAN_INTERPRET_TEXT_MAX` 1,000
  characters, `purpose` `brief` | `edit` | `explain`, the `DesignContext`, optional `rule_ids` for
  `explain`) and `PlanInterpretResponse` (`result: InterpretResult`, `reader`, which must equal
  `result.reader`, and `fallback` only when the rule-based reader answered), with
  `PlanInterpretPurpose` and `PlanInterpretFallback` (`switch_off`, `consent_required`,
  `limit_reached`, `timeout`, `error`). For the stateless route `POST /api/v1/plans/interpret`
  (D-BF-1100). Additive. The plans routes are not in the OpenAPI document, so it is unchanged.
  Reserved as 0.94.0 (EC-009 holds 0.91.0 and BF-081 holds 0.93.0 on branches); if another Part
  merges first with 0.94.0, the next free minor is used at merge.

## 0.97.0 (16 November 2026, BF-092 running DS-032 to DS-036)

- `catalogue.ts` (DS-032, DS-033): catalogue products, variants with size provenance, finishes,
  prices (staff only), availability, the staff CSV import request and result, the finish shapes
  and map attach. Member shapes carry no price, currency or rupee figure until SD-12 is decided
  (D-BF-0920). `GET /catalogue/products`, `GET /catalogue/products/{id}`, `GET /catalogue/finishes`
  and the `/admin/studio/catalogue/*` staff routes.
- Errors `CATALOGUE_IMPORT_INVALID` (422), `FINISH_SLUG_TAKEN` (409), `FINISH_MAP_LICENCE_REFUSED` (409).
- `plan-ai.ts` (DS-035, DS-036): `place_furniture.item` takes a generic key or `{ catalogue_id }`
  (`PlanFurnitureItemRef`; old calls parse unchanged); `furnish_room.products` (`real` or `generic`).
- `plan.ts`: furniture `item.kind` adds `own` (the person's own item, a typed size).

## 0.98.0 (16 November 2026, EC-012 stage 1 = DS-037 plan room in the room designer; built as 0.95.0, took 0.98.0 at merge because BF-081, BF-110 and BF-092 took 0.95.0 to 0.97.0)

- `plan-room-links.ts`: `PlanRoomLink`, `PlanRoomLinkList`, `PlanRoomLinkNote`, `CreateRoomLinkResult`,
  `RoomLinkDifference`, `RoomLinkDifferences`, `ReviewRoomLink`, `PlanLinkForDesign`.
- Error codes `ROOM_NOT_PROJECTABLE` (422) and `ROOM_ALREADY_LINKED` (409).
- Path `GET /design/projects/{id}/plan-link` (the phone's read, so the strict project responses do
  not change). The plan routes (`POST /plans/{id}/rooms/{roomId}/design-project`, `GET
/plans/{id}/room-links`, differences, reviewed, unlink) are not in the OpenAPI document, as no
  `/plans` route is. Additive.

## 0.99.0 (16 November 2026, BF-160 architect pack; reserved as 0.98.0, took 0.99.0 at merge because EC-012 took 0.98.0)

- `events.ts`: client event `plan_pack_downloaded` (`level_count`, `has_sheets`, `file_count`;
  counts and a flag only) for the "Download the pack for my architect" ZIP made in the browser
  (D-BF-1606). Additive. No route changes, so the OpenAPI document is unchanged. Set at merge
  (rule 3): if another Part merges first with 0.98.0, the next free minor is used.

## 0.100.0 (16 November 2026, BF-140 sharing: DS-059 to DS-061; reserved as 0.99.0, took 0.100.0 at merge because EC-012 took 0.98.0 and BF-160 0.99.0)

- `plan-share.ts` (new): `PlanRole`, `PlanMemberRole`, `PlanMemberStatus`, `PlanShareToken` (43
  characters), `PlanShareExpiry` (`7_days`, `30_days`, `never`) with `PLAN_SHARE_EXPIRY_DAYS`,
  `CreatePlanShare`, `PlanShareCreated` (the token once), `PlanShareLink`, `PlanMember`,
  `PlanConversationShare`, `PlanShareList`, `InvitePlanMember`, `UpdatePlanMember`,
  `SharedPlanSummary`, `SharedPlanList`, `SharedPlan` (current version only, no owner identity),
  `PlanShareLimitsSetting`, `SendPlanToConversation`, `ConversationPlan`.
- `plan-comment.ts` (new): `PlanCommentAnchor` (element, point, plan), `CreatePlanThread`,
  `CreatePlanReply`, `EditPlanComment`, `MarkPlanCommentsRead`, `PlanThreadsQuery`, `PlanComment`,
  `PlanThread`, `PlanThreadList`, `PlanCommentLimitsSetting`, `PLAN_COMMENT_MAX`,
  `PLAN_COMMENT_EDIT_WINDOW_MS`.
- `plan.ts`: `PlanDetail.my_role` (optional).
- `conversations.ts`: `MessageKind` gains `plan`; `PlanCardPayload`; `Message.plan` (only for clients
  that list `plan`); `EXTRA_MESSAGE_KINDS` gains `plan`; `CreateConversation.origin` accepts
  `studio_plan`.
- `safety.ts`: `ReportTarget` gains `plan_comment`. `admin-ops.ts`: `AdminReportTarget` gains a
  `plan_comment` variant.
- `errors.ts`: `PLAN_SHARE_NOT_FOUND` 404, `PLAN_MEMBER_EXISTS` 409, `PLAN_INVITE_OWN_NUMBER` 422,
  `PLAN_SHARE_LIMIT_REACHED` 429, `PLAN_COMMENT_LIMIT_REACHED` 429, `PLAN_COMMENT_EDIT_CLOSED` 409,
  `PLAN_MENTION_NOT_ALLOWED` 422, `PLAN_SEND_TARGET_INVALID` 422.
- `events.ts`: server events `plan_share_link_created`, `plan_share_link_revoked`,
  `plan_member_invited`, `plan_comment_created`, `plan_sent_to_professional` (ids and enums only);
  `report_created.target_type` and `report_decided.target_type` gain `plan_comment`
  (`report_created` schema version 3); `enquiry_created.origin` gains `studio_plan`.
- Additive. The plans routes are not in the OpenAPI document.

## 0.101.0 (16 November 2026, BF-131 running DS-058; reserved as 0.100.0, took 0.101.0 at merge because BF-140 took 0.100.0)

- `plan-estimate.ts` (DS-058): rate cards (`RateCard`, `RateCardItem`, `RateCardSummary`, staff
  `AdminRateCard`, `AdminRateCardList`, `CreateRateCard` with the items as CSV text,
  `RATE_CARD_CSV_COLUMNS`, row errors), `RateSourceKind` (`public_works_schedule` only, SD-12 B),
  `RateCategory` (every BOQ trade, never a fact), `RateBudgetBand`; estimates (`PlanEstimate`,
  lines and not-covered gaps, always `label: 'estimate'` with `PLAN_ESTIMATE_DISCLAIMER`, no total
  of any kind); vendor quote links (`PlanQuoteLink`, `LinkPlanQuote`, `QuoteCompare`,
  `AcceptPlanQuote` with wording version `qa-1`, `QuoteAcceptance`); `PlanQuoteLimitsSetting`.
- Routes: `GET /rate-cards` (member, sign-in optional; 404 unless `features.plan_estimates` and
  `features.plan_estimates_display` are on) and `/admin/studio/rate-cards` (list, enter, get,
  publish, withdraw) in the OpenAPI document. The plan routes (`/plans/{id}/estimate`,
  `/plans/{id}/quotes...`) sit with the other plans routes, outside the document.
- Errors `RATE_CARD_INVALID` (422), `RATE_CARD_STATE` (409), `PLAN_ESTIMATE_NO_CARD` (422),
  `PLAN_QUOTE_STATE` (409), `PLAN_QUOTE_LINKED` (409). Additive.

## 0.102.0 (19 November 2026, EC-012 stage 3 editor polish; built as 0.99.0, took 0.102.0 at merge because BF-160, BF-140 and BF-131 took 0.99.0 to 0.101.0)

- `feature-flags.ts`: `editor_2d` has its own switch, `features.editor_2d` (seed 048), and
  `requires: ['design_canvas']` instead of following it. By the EC-003 rules it is on in `local`
  and `staging`; in `production` and `test` the stored value decides (seeded off). Off, the phone
  opens a room to look at, with no editing tools. No shape changes.

## 0.103.0 (16 November 2026, BF-141 running DS-053 to DS-055: checks report, professional review, site visit and approval; reserved as 0.102.0, took 0.103.0 at merge because EC-012 stage 3 took 0.102.0; entry written at the int-17 merge)

- `plan-review.ts` (new): review requests, reviewer comments and decisions (DS-054), with the eligibility setting (SD-09 option C).
- `plan-site.ts` (new): site visits, wall measurements and photos, and execution approval by the homeowner and the reviewer (DS-055, SD-10 option A, SD-11 option B).
- `plan.ts`: `PlanValidationReport` and the extended check ids (DS-053, rules version `plan-rules-2026.11-v2`).
- `files.ts`: the `site_photo` file purpose. `events.ts`: four `plan_` events with ids only. `errors.ts`: the review, site visit and approval error codes.
- All additive and behind `features.plan_review`, `features.plan_site_visit` and `features.plan_execution_approval`, all off. Review and approval wording is a draft for counsel.

## 0.104.0 (16 November 2026, BF-151 phone app plan viewer; reserved as 0.103.0, took 0.104.0 at merge because EC-012 stage 3 took 0.102.0 and BF-141 0.103.0)

- `feature-flags.ts`: flag `plan_app_viewer` ("Home plans in the phone app", area House plans),
  backed by `features.plan_app_viewer` (seed 050, stored off), requires `plan_generation`, and
  `testingDefault: false`, so it stays off in staging too until the founder asks for the phone walk
  (SD-27 addendum, D-BF-1512). `GET /app/features` answers it like every other flag.
- `events.ts`: client events `plan_app_viewer_opened` (`plan_id`, `from`, `ask`) and
  `plan_app_question_asked` (`plan_id`, `answer` kind); ids and enums only, never the typed words
  (D-BF-1515). Additive. No route changes, so the OpenAPI document is unchanged. Set at merge
  (rule 3): if another Part merges first with 0.103.0, the next free minor is used.

## 0.105.0 (20 November 2026, EC-012 stage 2)

- `ApplyRoomChanges`, `RoomChangeSkipped`, `RoomChangesApplied` for `POST /plans/{id}/room-links/{linkId}/apply-room-changes`: a preview, then the room designer's changes written to the plan (D-EC-1206).

## 0.106.0 (21 November 2026, EC-004 catalogue database and admin; TATVA-DOCS/36 Prompt 004)

- `catalogue.ts`: `CatalogueReviewState`, `CatalogueDataState` with `catalogueDataState()` and
  `CATALOGUE_DATA_STATE_LABEL` (Part 2 A states, D-EC-0402), `CatalogueMissing`.
  `AdminCatalogueProduct` gains `review_state`, `data_state`, `version`, `supplier`, `source` and
  `image_count`; `AdminCatalogueQuery` gains `q`, `review`, `supplier_id`, `maker_id`, `missing`.
  Member shapes are unchanged.
- New `catalogue-supply.ts`: brands (makers), suppliers (D-EC-06), sources and written-permission
  records (D-EC-05), product create, correct (with `expected_version`), reject, merge, staff price
  and availability entry, image attach, 3D slots, history, duplicates, and
  `AdminCatalogueProductDetail`.
- Errors: `CATALOGUE_PERMISSION_MISSING`, `CATALOGUE_VERSION_STALE`, `CATALOGUE_SLUG_TAKEN`,
  `CATALOGUE_DUPLICATE`, `CATALOGUE_MERGE_REFUSED` (all 409).
- `feature-flags.ts`: `catalogue` is built and backed by `features.plan_catalogue`; `web_sign_in`
  is built (BF DS-008, checked by 003a) and backed by `features.web_member_signin` with
  `testingDefault: false`, so the stored switch decides everywhere.

## 0.107.0 (21 November 2026, EC-005 catalogue ingestion; TATVA-DOCS/36 Prompt 005)

- New `catalogue-ingest.ts`: `CATALOGUE_INGEST_FIELDS` and the field mapping, sheet preview,
  sheet and feed import starts, retry, the job, row and photo report shapes (EC-A-04), the rights
  page (EC-A-05) and the photo removal result.
- `catalogue.ts`: `SizeProvenance` gains `supplier_stated` (a supplier sheet's size, with the
  sheet, import and row as evidence; never "Verified"). Finishes keep two values as the new
  `FinishProvenance`.
- `catalogue-supply.ts`: `CataloguePermission` and `RecordCataloguePermission` gain
  `allow_server_fetch` (default false); `AdminCatalogueSource` gains `fetch_base_url` and
  `fetch_per_hour`, settable through `UpdateCatalogueSource` (`CatalogueFetchBaseUrl`);
  `AdminCatalogueProductDetail` gains `field_sources` (`CatalogueFieldSource`).
- Errors: `CATALOGUE_INGEST_NOT_PERMITTED` (409), `CATALOGUE_INGEST_FILE` (422),
  `CATALOGUE_INGEST_STATE` (409).
- Member shapes are unchanged except that a size may read `supplier_stated` once such a product is
  approved.

## 0.110.0 (21 November 2026, EC-011a export with a "Made with AI" mark; TATVA-DOCS/36 Prompt 011a)

- New `redesign-export.ts`: `CreateRedesignExport` (`image` or `before_after`), `RedesignExport`
  with honest stages (`queued`, `reading_image`, `adding_mark`, `writing_file`, `ready`, `failed`,
  `cancelled`), pixel size and bytes once ready, a safe file name and a short-lived signed PNG link;
  `REDESIGN_EXPORT_URL_TTL_SECONDS` (300), `REDESIGN_EXPORT_SWEEP_AFTER_MINUTES` (30),
  `REDESIGN_EXPORT_MAX_EDGE` (2048) and `REDESIGN_EXPORT_PAIR_MAX_WIDTH` (2560).
- Routes behind `ai_redesign`, homeowners only: `POST /rooms/versions/{versionId}/exports`,
  `GET /rooms/exports/{exportId}`, `DELETE /rooms/exports/{exportId}`.
- `FilePurpose` gains `redesign_export` (server-only). Error `REDESIGN_EXPORT_NOT_AI` (409).

## 0.111.0 (21 November 2026, EC-015 Vastu engine; TATVA-DOCS/36 Prompt 015)

- `feature-flags.ts`: the `vastu` registry note now says Plan Studio checks rooms against the
  SD-13 option A rules and that staff can read them on the Vastu rules page. No shape changes; the
  API now reports the `vastu_source` need as met (SD-13 decided, D-EC-1504), so `vastu` is no
  longer "not set up yet".

## 0.112.0 (21 November 2026, EC-016 cost and BOQ; TATVA-DOCS/36 Prompt 016)

- `feature-flags.ts`: the `cost_estimation` registry note now describes the built estimate (plan
  quantities, rupee ranges only from a published rate card with source, city and date, "No rate
  yet" on other lines, quotations apart). No shape changes. The API now reports the `rate_source`
  need as met only where `features.plan_estimates` and `features.plan_estimates_display` are on and
  a published rate card exists (D-EC-1605).
- `plan-estimate.ts`: doc comment only; uncovered lines read "No rate yet. Ask for quotes."
  (`@tatva/design` `BAND_COPY.not_covered`, D-EC-1602).

## 0.113.0 (21 November 2026, EC-017 supplier marketplace, first stage; TATVA-DOCS/36 Prompt 017)

- New `supplier-portal.ts`: the supplier area (`SupplierMe`, `SupplierHome` with counts from stored
  records and `usage_counts: 'not_counted_yet'`, `SupplierProfile` with the published profile and the
  change waiting for staff, `ProposeSupplierProfile`, `SupplierProductList`, `SupplierSourceList`,
  `SupplierTeam`, `StartSupplierImport` with `rights_confirmed` and `SUPPLIER_RIGHTS_STATEMENT`);
  enquiries (`AskSupplier` with `consent` and `SUPPLIER_ENQUIRY_CONSENT_VERSION`,
  `SupplierEnquirySummary`, `SupplierEnquiryList`, `SupplierEnquiryThread`, `ReplySupplierEnquiry`);
  the public page `CatalogueSupplierPage`; staff `AdminSupplierMember`, `AddSupplierMember`,
  `RemoveSupplierMember`, `AdminSupplierProfile`, `SendBackSupplierProfile`. No review, rating or
  price field anywhere (D-EC-10, D-EC-0601).
- Routes: `/supplier/*` (16, member realm, web session; D-EC-14 web only),
  `POST /catalogue/items/{id}/enquiries`, `GET /me/supplier-enquiries`, `GET` and
  `POST .../{id}/replies`, `GET /catalogue/suppliers/{slug}`, and six staff routes under
  `/admin/studio/catalogue` (members, profile publish and send back).
- `CatalogueItemSupplier` gains `slug`, `public_url` and `takes_enquiries` (shape change; no phone
  screen reads it yet). `AdminCatalogueSupplier` gains `member_count`, `profile_waiting`,
  `public_url`; `UpdateCatalogueSupplier` gains `public_url` (https, never a social site).
- Errors `SUPPLIER_NOT_MEMBER` (403), `SUPPLIER_MEMBER_TAKEN`, `SUPPLIER_ENQUIRY_CLOSED`,
  `SUPPLIER_NOT_ENQUIRABLE` (409).
- `feature-flags.ts`: `supplier_onboarding` is built, requires `catalogue` and `web_sign_in`.

## 0.114.0 (21 November 2026, EC-018 sharing and projects, first stage)

- New `sharing.ts` (TATVA-DOCS/36 Prompt 018; D-EC-1801 to D-EC-1810): `CreateRedesignShare`
  (`expiry` 7 or 30 days, default 30; links always end), `RedesignShareCreated` (token shown once),
  `RedesignSharing`, `RedesignApproval`, `ApproveRedesignVersion` (`confirm: true`),
  `SendRedesignVersion`, `RedesignCardPayload` (stored only; no client draws it yet),
  `SharedRedesign`, `ReceivedRedesign`, `HomeProjectPeople`, `HomeProjectStep(s)`,
  `CreateHomeProjectStep`, `UpdateHomeProjectStep`, `SHARE_LINK_GONE_TEXT`, path helpers.
- Routes: `GET /rooms/projects/{projectId}/sharing`, `POST /rooms/versions/{versionId}/shares`,
  `DELETE /rooms/versions/{versionId}/shares/{shareId}`, `POST /rooms/versions/{versionId}/approve`,
  `POST /rooms/projects/{projectId}/approval/withdraw`, `POST /rooms/versions/{versionId}/send`,
  `GET /rooms/shared/{token}` (no sign-in), `GET /rooms/received/{conversationId}/{shareId}`; all
  accept the web session. `GET /home-projects/{id}/people`, `GET` and `POST /home-projects/{id}/steps`,
  `PATCH` and `DELETE /home-projects/{id}/steps/{stepId}` (not in the OpenAPI document, as the other
  home project routes).
- Errors `REDESIGN_SHARE_LIMIT_REACHED` (429), `REDESIGN_SEND_TARGET_INVALID` (422).
- `MessageKind` is unchanged: `redesign` messages reach every client as `text` with the plain line.
- `feature-flags.ts`: the `sharing` note describes the redesign sharing and approval.

## Unreleased (21 November 2026, EC-022 release readiness; version set at merge)

- Copy only, no shape change: `ECOSYSTEM_HELP.ai.lines` gains "Photos and words you use with AI are
  sent to an outside AI service and may be processed outside India." (spec 12.4.5), shown on the web
  help page and the phone help screen. `feature-flags.ts`: the `editor_3d` note now says the phone 3D
  room editor is not built and that web Plan Studio 3D (EC-013) does not use this switch.

## 0.116.0 (23 November 2026, ARD 03A data retention, runs and the engine schema)

TATVA-DOCS/AI-ROOM-DESIGN-ENGINE prompt 03A (D-ARD-04 to D-ARD-07, D-ARD-23, D-ARD-24; migrations 0066 and
0067, seed 053).

- `AiCapability` gains `reference_analysis`, `design_spec`, `room_edit`, `room_segment`, `design_turn`,
  `room_check` (all off; not in `AiCapabilityLive`). `AiCapabilitiesSetting` accepts them as optional switches.
- `AiRunErrorCode` gains `STALE_RUN` (J-42 stopped a run that stopped moving; its use is returned) and
  `STALE_RUN_TEXT`, the member copy "This took too long, so we stopped it. You can try again."
- Settings schemas `AiMaxActiveRunsSetting` (`ai.max_active_runs_per_user`, 1 to 10), `AiReaperSetting`
  (`ai.reaper.stale_minutes`, 5 to 120), `AiWorkspaceSettings` (`ai.workspace`: `max_concepts`,
  `max_references`, `prompt_max_chars`, `edit_feather_px`), `AiChecksSetting` (`ai.checks.enabled`).
- `FilePurpose` gains `ai_master`, `ai_mask`, `ai_reference`, all server-only; `NEVER_SERVED_PURPOSES`
  (`ai_master`): `GET /files/{id}` answers 404 for it.
- `AiProgress` gains optional `restarted` (J-30 picked a run up again after its worker stalled).
- Behaviour: `AI_RUN_IN_PROGRESS` (409) now carries `details.reason`: `same_capability` (with
  `capability`) when the member already has an active run of that capability, or `max_active` (with
  `limit`) at the cross-capability cap. A reading and a redesign can now be active at the same time.

## 0.117.0 (23 November 2026, ARD 03B provider port v2 and adapters)

TATVA-DOCS/AI-ROOM-DESIGN-ENGINE prompt 03B (D-ARD-08, D-ARD-09, D-ARD-20, D-ARD-24; seed 055; no migration).

- Provider port v2: `ImageRole`, `AiImageInput` (`AiFileRef` plus `role`), `ImageAspect`, `ImageOutput`,
  `ImageOptions`. `ImageEditRequest` takes 1 to 8 role-tagged images (exactly one `room` or `base`, first),
  an optional `mask` (PNG, the first image's size; port convention RGBA, alpha 0 = edit), `seed`
  (0 to 2147483647), `output` (`aspect`, `long_edge` 512 to 4096, `format`) and a closed `options` list
  (`quality`, `input_fidelity`, `moderation`). `ImageResult` gains `notes` and `seed_used`.
- `ProviderFeatures` (`ops`, `mask`, `seed`, `max_refs`, `aspects`, `max_long_edge`, `n_per_call`,
  `trains_on_inputs`, `terms_source`, `terms_read`, optional `options`); `AiProvider.features` and optional
  `segment()`; `AiOperation` adds `segment`; `SegmentRequest`, `SegmentMask`, `SegmentResult`.
- `AiRoute.fallback_model_id` (optional; the fallback adapter's model).
- `AiProviderErrorKind` adds `bad_request`, `input_rejected`; `AiRunErrorCode` adds `PROVIDER_BAD_REQUEST`
  and `INPUT_REJECTED` with member copy `PROVIDER_BAD_REQUEST_TEXT` and `INPUT_REJECTED_TEXT`. Test hooks
  accept `fail: 'bad_request' | 'input_rejected'`.

## 0.118.0 (23 November 2026, ARD 03C workspace API and contracts)

TATVA-DOCS/AI-ROOM-DESIGN-ENGINE prompt 03C (D-ARD-01, D-ARD-02, D-ARD-11, D-ARD-12, D-ARD-14, D-ARD-19; no
migration, no seed).

- New `room-types.ts`: `WorkspaceRoomType` (14 values, Indian rooms first), `WORKSPACE_ROOM_TYPE_LABELS`,
  `toRoomType()`, `fromRoomType()`, `WorkspaceRoomTypeItem`, `WorkspaceRoomTypeList`.
- New `workspace.ts`: `PreservationMode`, `LightingChoice` (`time_of_day`, `fixtures`), `ColourMood`,
  `FurnishingLevel`, `PlantsLevel`, `AccessoriesLevel`, `FloorMaterial`, `WallFinish`, `MaterialsChoice`,
  `CameraChoice`, `ReferenceRole`, `ConceptDirection`, `GenerationSpec` v1 (`GENERATION_SPEC_VERSION`),
  `WorkspaceSettings` (the draft; the describe box is `prompt`) and `resolveWorkspaceSettings()`,
  `WorkspaceRunStage` and `workspaceRunStage()`, `WorkspaceRun`, `WorkspaceConcept`, `WorkspaceProjectSummary`,
  `WorkspaceProjectList`, `WorkspaceProject` (with `uses`, `limits`, `seed_supported`),
  `CreateWorkspaceProject` (exactly one source), `UpdateWorkspaceSettings`, `GenerateConceptsRequest`,
  `WorkspaceStyleList`; placeholders for later prompts `WorkspaceReference`, `ReferenceAnalysis`,
  `EditKind`, `EditScope`, `MaskSelection`, `EditRegionRequest`, `WorkspaceEdit`, `TurnIntent`,
  `WorkspaceTurn`, `ApproximateSceneRequest`.
- `AiProgress` gains optional `use_returned` (a failed run with nothing stored gave its use back).
- Feature flags `ai_workspace` (built) and `ai_workspace_references`, `ai_workspace_edits`,
  `ai_workspace_chat`, `ai_workspace_segmentation`, `ai_workspace_scene` (not built).
- OpenAPI: `/workspace/projects`, `/workspace/projects/{id}`, `/workspace/projects/{id}/generations`,
  `/workspace/projects/{id}/versions/{versionId}/keep`, `/workspace/styles`, `/workspace/room-types`.
