# API plan for Track G

**Proposed.** Written 24 Nov 2026. Planning only: no route exists for anything below. Each G prompt inspects first, may rename, and adds its routes to the exact surface in `apps/api/test/route-coverage.test.ts`. Contract names live in `packages/contracts/src` (version bumped at build time).

## 1. Conventions (existing, binding)

- Prefix `api/v1` (`apps/api/src/app.factory.ts`); staff routes under `/api/v1/admin` with the admin realm.
- Every route has an `@Access({...})` policy (`common/access/access.decorator.ts`); fail closed. Shorthand below:
  - `PUBLIC` = `{realm:'app', auth:'none'}` with `@Public()`
  - `OPTIONAL` = `{realm:'app', auth:'optional'}`
  - `MEMBER` = `{realm:'app', auth:'session', states:['active']}` (either role)
  - `HOMEOWNER` = `MEMBER` with `role:'homeowner'`
  - `STAFF(r)` = `{realm:'admin', auth:'staff', staffRoles: r}`; `super_admin` passes every check
  - `+web` = also `@WebSession()` (cookie with CSRF, only while `features.web_member_signin` is on)
  - `proj(need)` = inside the service, `projectAccess(actor, projectId, need)` with need `view`, `comment`, `edit`, `owner`; missing access answers 404
- Errors: `ApiError(code, details)` rendered as `{error: {code, message, details, request_id}}` (`packages/contracts/src/envelope.ts`); codes from `packages/contracts/src/errors.ts`. New codes listed per section.
- Validation: zod contracts through `common/validation/zod.pipe.ts`; validation details carry rule names, never values.
- Creates that spend or enqueue accept an `idempotency-key` header (`common/idempotency/idempotency.service.ts`).
- Every route carries `@RateLimit({id, ...})`; ids below in brackets. AI and video creates use the strict (fail-closed) bucket.
- Long work returns `202` with a job or run id; clients poll the `GET` (no realtime until D-G-06). `429` and `503` carry `Retry-After`.
- Feature-off answers `404 FEATURE_OFF` or the existing not-available pattern; a feature on but missing a key answers `503 AI_DISABLED` with `details.reason = 'not_set_up'`.

## 2. G-05 to G-08 Collections

| Method | Path | Access | Request / response contracts |
|---|---|---|---|
| GET | `/collections` | OPTIONAL | `CollectionListQuery` (node, style, colour, material, room, sort, cursor) / `CollectionListResponse` [collections.list] |
| GET | `/collections/:slug` | OPTIONAL | `CollectionDetailResponse` (items page, facets) [collections.read] |
| GET | `/collections/:slug/items` | OPTIONAL | `CollectionItemsQuery` / `CollectionItemsResponse` [collections.items] |
| GET | `/collections/items/:id` | OPTIONAL | `CollectionItemDetail` (spec block, licence or AI label, similar by facets) [collections.item] |
| GET | `/taxonomy/nodes` | PUBLIC | `TaxonomyNodeTree` [taxonomy.nodes] |
| POST | `/collections/items/:id/save` | MEMBER +web | `SaveToBoardRequest` (board id or new) / `BoardItem` [collections.save] |
| GET | `/admin/collections` | STAFF(ops) | `AdminCollectionListQuery` / `AdminCollectionList` |
| POST | `/admin/collections` | STAFF(ops) | `CollectionCreate` / `AdminCollection` (audited `collections.create`, reason) |
| PATCH | `/admin/collections/:id` | STAFF(ops) | `CollectionPatch` / `AdminCollection` |
| POST | `/admin/collections/:id/publish` and `/unpublish` | STAFF(ops) | `ReasonBody` / `AdminCollection` |
| POST | `/admin/collections/:id/items` | STAFF(ops) | `CollectionItemAdd` / `CollectionItem` (refuses `LICENCE_NOT_DISPLAYABLE`) |
| PATCH, DELETE | `/admin/collections/:id/items/:itemId` | STAFF(ops) | `CollectionItemPatch` |
| POST | `/admin/collections/:id/items/reorder` | STAFF(ops) | `ReorderRequest` |
| GET, POST, PATCH | `/admin/taxonomy/nodes[/:id]` | STAFF(ops) | `TaxonomyNodeCreate`, `TaxonomyNodePatch` |
| GET, PUT | `/admin/taxonomy/nodes/:id/spec-fields` | STAFF(ops) | `SpecFieldList` |

New error codes: `COLLECTION_NOT_FOUND`, `LICENCE_NOT_DISPLAYABLE`, `TAXONOMY_IN_USE`.

## 3. G-10 Project spine

| Method | Path | Access | Contracts |
|---|---|---|---|
| GET | `/home-projects/:id/assets` | HOMEOWNER +web, proj(view) | `ProjectAssetListQuery` (kind, cursor) / `ProjectAssetList` [projects.assets.list] |
| POST | `/home-projects/:id/assets` | HOMEOWNER +web, proj(edit) | `ProjectAssetCreate` (kind plus typed id) / `ProjectAsset` [projects.assets.write] |
| PATCH, DELETE | `/home-projects/:id/assets/:assetId` | HOMEOWNER +web, proj(edit) | `ProjectAssetPatch` |
| GET | `/home-projects/:id/members` | MEMBER +web, proj(view) | `ProjectMemberList` |
| POST | `/home-projects/:id/members` | HOMEOWNER +web, proj(owner) | `ProjectMemberInvite` (phone or user, role) / `ProjectMember` [projects.members.invite] |
| PATCH, DELETE | `/home-projects/:id/members/:memberId` | HOMEOWNER +web, proj(owner) | `ProjectMemberPatch` |
| POST | `/me/project-invites/:id/accept` and `/decline` | MEMBER | none / `ProjectMember` |

Existing `home-projects` routes (13) stay. Professionals reach projects only as members. Errors: `PROJECT_NOT_FOUND`, `ASSET_KIND_MISMATCH`, `MEMBER_LIMIT_REACHED`.

## 4. G-11 and G-12 Image engine and Studio

Reuse `POST /workspace/projects/:id/generations`, keep version, `GET /ai/runs/:id`, `POST /ai/runs/:id/cancel`, `/rooms/redesigns/*`. Add:

| Method | Path | Access | Contracts |
|---|---|---|---|
| POST | `/workspace/projects/:id/edits` | HOMEOWNER +web | `WorkspaceEditCreate` (base version, kind, scope, mask file, instruction, negative, references) / `WorkspaceEditAccepted` {edit_id, run_id} [ai.edit.create, strict] |
| GET | `/workspace/projects/:id/edits/:editId` | HOMEOWNER +web | `WorkspaceEdit` |
| POST | `/workspace/projects/:id/variations` | HOMEOWNER +web | `VariationCreate` (version, concepts 1 to 4) / `RunAccepted` [ai.variation.create, strict] |
| POST | `/ai/images/generate` | HOMEOWNER +web | `ImageGenerateCreate` (project, instruction, negative, references, aspect) / `RunAccepted` [ai.generate.create, strict] |
| POST | `/ai/images/:outputId/outpaint` | HOMEOWNER +web | `OutpaintCreate` (direction and amount) / `RunAccepted` |
| POST | `/ai/images/:outputId/enhance` | HOMEOWNER +web | `EnhanceCreate` (tier `basic` or `ai`) / `RunAccepted` or `FileResult` for basic |
| POST | `/ai/images/:outputId/upscale` | HOMEOWNER +web | `UpscaleCreate` (factor) / `RunAccepted` |
| GET | `/ai/capabilities/prices` | MEMBER | `CapabilityPriceList` (credits per capability, G-24) |

Mask upload: `POST /files` with purpose `ai_mask` (opened in G-11). Errors: `MASK_EMPTY`, `MASK_FULL`, `MASK_SIZE`, existing `AI_LIMIT_REACHED`, `AI_DISABLED`, `INSUFFICIENT_CREDITS` (G-24).

## 5. G-13 to G-17 Canvas

| Method | Path | Access | Contracts |
|---|---|---|---|
| GET | `/canvas/documents` | MEMBER +web | `CanvasDocumentListQuery` / `CanvasDocumentList` |
| POST | `/canvas/documents` | MEMBER +web | `CanvasDocumentCreate` (project, title, kind) / `CanvasDocument` [canvas.doc.create] |
| GET | `/canvas/documents/:id` | MEMBER +web, proj(view) | `CanvasDocumentFull` (elements page, version) |
| PATCH, DELETE | `/canvas/documents/:id` | MEMBER +web, proj(edit) | `CanvasDocumentPatch` |
| POST | `/canvas/documents/:id/ops` | MEMBER +web, proj(edit) | `CanvasOpBatch` (create, update with `version`, delete, reorder; up to a set limit) / `CanvasOpResult`; 409 `CANVAS_VERSION_CONFLICT` with current rows [canvas.ops] |
| POST | `/canvas/documents/:id/import` | MEMBER +web, proj(edit) | `CanvasImport` (project asset, collection item, catalogue product, plan snapshot, upload file) / `CanvasElement` |
| GET, POST | `/canvas/documents/:id/versions` | MEMBER +web, proj(view/edit) | `CanvasVersionList`, `CanvasVersionCreate` |
| POST | `/canvas/documents/:id/versions/:n/restore` | MEMBER +web, proj(edit) | none / `CanvasDocument` |
| GET, POST | `/canvas/documents/:id/threads` | MEMBER +web, proj(view/comment) | `CanvasThreadList`, `CanvasThreadCreate` |
| POST | `/canvas/threads/:id/comments` | MEMBER +web, proj(comment) | `CanvasCommentCreate` [canvas.comment] |
| POST | `/canvas/threads/:id/resolve` | MEMBER +web, proj(comment) | none |
| POST | `/canvas/documents/:id/exports` | MEMBER +web, proj(view) | `CanvasExportCreate` (format, scope) / `ExportAccepted` [canvas.export] |
| GET | `/canvas/exports/:exportId` | MEMBER +web | `CanvasExport` (signed URL when done) |
| POST | `/realtime/tickets` | MEMBER +web, proj(view) | `RealtimeTicketRequest` / `RealtimeTicket` (only when D-G-06 approved) |

The existing `canvas/feed` route is unrelated and stays. A4 boards keep `/boards/*` until migrated.

## 6. G-18 to G-20 Video

| Method | Path | Access | Contracts |
|---|---|---|---|
| POST | `/video/jobs` | HOMEOWNER +web | `VideoJobCreate` (kind, preset, settings, sources, duration, quality, aspect) / `VideoJobAccepted` [video.job.create, strict] |
| GET | `/video/jobs` | HOMEOWNER +web | `VideoJobListQuery` / `VideoJobList` |
| GET | `/video/jobs/:id` | HOMEOWNER +web | `VideoJob` (stage, progress, label, signed play URL and poster when done) |
| POST | `/video/jobs/:id/cancel` | HOMEOWNER +web | none / `VideoJob` |
| POST | `/video/jobs/:id/regenerate` | HOMEOWNER +web | none / `VideoJobAccepted` |
| GET | `/video/jobs/:id/download` | HOMEOWNER +web | `SignedUrl` (attachment) |
| DELETE | `/video/jobs/:id` | HOMEOWNER +web | none |
| GET | `/video/presets` | OPTIONAL | `VideoPresetList` (per kind, with "not set up" for AI kind without key) |
| GET | `/admin/video/jobs` | STAFF(ops) | `AdminVideoJobList` |

Walkthrough capture upload uses `POST /files` purpose `video_capture`, then `POST /video/jobs` kind `walkthrough_browser` with the file id. Errors: `VIDEO_SOURCE_NOT_ALLOWED`, `VIDEO_TOO_LONG`, `VIDEO_CAPTURE_INVALID`, `VIDEO_ACTIVE_LIMIT`.

## 7. G-21 to G-23 Plans

| Method | Path | Access | Contracts |
|---|---|---|---|
| POST | `/plans/imports` | MEMBER +web | `PlanImportCreate` (source file id of purpose `plan_source`, format) / `PlanImportAccepted` (server reads for PDF vector and AI suggestions only) [plans.import] |
| GET | `/plans/imports/:id` | MEMBER +web | `PlanImport` (proposed scene with confidence and provenance) |
| POST | `/plans/imports/:id/accept` | MEMBER +web | `PlanImportAccept` (corrected scene) / `HomePlan` |
| POST | `/plans/:id/exports/ifc` | MEMBER +web, plan read | none / `PlanExportAccepted` [plans.export] |
| POST | `/plans/:id/exports/boq-xlsx` | MEMBER +web, plan read | `BoqExportOptions` / `PlanExportAccepted` |

Existing `GET /plans/:id/exports/:exportId` returns the new kinds. Existing spatial capture routes stay the correction flow. DWG import answers `501 NOT_SET_UP` until D-AE-07's vendor is chosen.

## 8. G-24 Credits and plans

| Method | Path | Access | Contracts |
|---|---|---|---|
| GET | `/me/credits` | MEMBER | `CreditBalance` |
| GET | `/me/credits/ledger` | MEMBER | `CreditLedgerPage` |
| GET | `/billing/plans` | PUBLIC | `BillingPlanList` (empty with "payments not set up" until MVP-D-002) |
| GET | `/admin/credits/:userId` | STAFF(ops, support) | `AdminCreditView` |
| POST | `/admin/credits/:userId/grants` | STAFF([]) | `CreditGrant` (amount, reason) / `CreditLedgerEntry` (audited `credits.grant`) |
| GET, PUT | `/admin/credits/prices` | STAFF(ops) read, STAFF([]) write | `CreditPriceList` |

Payment webhooks are not planned until a provider is decided. Errors: `INSUFFICIENT_CREDITS` (402 is not used; 409 with details of the price and balance).

## 9. G-25 Admin workspace

| Method | Path | Access | Contracts |
|---|---|---|---|
| GET | `/admin/ai/providers` | STAFF(ops) | `AiProviderStatusList` (key present, health, terms, region) |
| POST | `/admin/ai/providers/:name/health` | STAFF(ops) | none / `AiProviderHealth` [admin.ai.health] |
| GET | `/admin/ai/routes` | STAFF(ops) | `AiRouteTable` |
| PUT | `/admin/ai/routes/:capability` | STAFF([]) | `AiRouteUpdate` with reason (audited) |
| GET | `/admin/ai/spend` | STAFF(ops) | `AiSpendSummary` (month, reservations, by capability and day) |
| GET | `/admin/ai/runs/:id` | STAFF(ops) | `AdminAiRunDetail` (events, outputs, checks; images need `X-Access-Reason`) |
| GET | `/admin/images` | STAFF(ops) | `AdminImageListQuery` / `AdminImageList` |
| GET, POST, PATCH | `/admin/curation/slots[/:id]` | STAFF(ops) | `CurationSlotCreate`, `CurationSlotPatch` |
| POST | `/admin/curation/slots/:id/approve` | STAFF(ops), second person | `ReasonBody` |
| GET | `/curation/slots/:key` | PUBLIC | `CurationSlotPublic` |
| GET | `/admin/analytics/:report` | STAFF(ops, support) | `AnalyticsReport` (named saved queries) |
| GET | `/admin/audit` | STAFF([]) | `AuditLogQuery` / `AuditLogPage` |
| GET | `/admin/staff` and POST `/admin/staff/invites` | STAFF([]) | stop-and-explain before building |

Existing `GET /admin/ai/runs`, `POST /admin/ai/settings`, `GET /admin/features` stay.

## 10. G-26 Hardening

| Method | Path | Access | Contracts |
|---|---|---|---|
| GET | `/admin/ops/queues` | STAFF(ops) | `QueueStats` (waiting, active, delayed, failed, oldest age per queue) |
| GET | `/admin/ops/job-failures` | STAFF(ops) | `JobFailureList` |
| POST | `/admin/ops/job-failures/:id/retry` and `/discard` | STAFF(ops) | `ReasonBody` (audited) |

Worker health is an internal HTTP listener on the worker, not an API route.

## 11. OpenAPI and tests per route

Each new module adds a register file under `packages/contracts/src/openapi/` (today several modules have none). Each route gets: one API e2e for the happy path, one for each access refusal (anonymous, wrong role, non-member, viewer writing), one for validation, and is added to the route-coverage list and the rate-limit coverage test.
