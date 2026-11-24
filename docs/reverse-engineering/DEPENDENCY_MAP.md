# Dependency map

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed. Package facts read from each `package.json` at HEAD `2b77fd8a`; runtime facts from `docs/deploy.md`, `apps/api/src/infra/infra.module.ts` and `apps/worker/src/main.ts`; feature facts from `EXISTING_SYSTEM_AUDIT.md` and `CURRENT_FEATURE_INVENTORY.md` in this folder.

## (a) Package dependency graph

### Diagram (arrows mean "imports")

```
                         @tatva/tokens (no deps)
                           ^      ^      ^
                           |      |      |
   @tatva/web -------------+      |      +-------------- @tatva/mobile
     |  |  |  \                   |                     /   |   |
     |  |  |   +--> @tatva/pdf ---+------+             /    |   |
     |  |  |          |           |      |            /     |   |
     |  |  +----------|-----------|------|-----------/------+   |
     |  |             v           |      |          /           |
     |  +--------> @tatva/design -+      |         /            |
     |                |           |      |        /             |
     v                v           |      |       v              v
  @tatva/core    @tatva/contracts <------+-- @tatva/core   (same packages)
                      ^    ^
                      |    |
          @tatva/ai --+    +-- @tatva/db --> @tatva/storage
              ^                  ^   |
              |                  |   +--> @tatva/core
   @tatva/api +------------------+
   @tatva/worker (api set plus @tatva/pdf and @tatva/tokens)
```

Plain list (internal edges only):

```
contracts  -> (none internal)
core       -> (none)
tokens     -> (none)
storage    -> (none internal)
design     -> contracts
pdf        -> contracts
ai         -> contracts
db         -> contracts, core, storage
api        -> ai, contracts, core, db, design, storage
worker     -> ai, contracts, core, db, design, pdf, storage, tokens
web        -> contracts, core, design, pdf, tokens
mobile     -> contracts, core, design, tokens
```

`@tatva/contracts` is the hub: every app and four packages import it. No package imports an app. No UI component is shared between web and phone; only tokens, contracts, core and the design engine are shared.

### Table

| Workspace | Version | Internal deps | Key external libraries (declared range) | Role |
|---|---|---|---|---|
| `@tatva/contracts` | 0.132.0 | none | `zod` ^4.1.12, `@asteasolutions/zod-to-openapi` ^8.5.0 | Shared zod schemas, error codes, feature flag registry, OpenAPI |
| `@tatva/core` | 0.1.0 | none | none | Pure functions: canvas geometry, ids, idempotency keys, push routing, text screening |
| `@tatva/tokens` | 0.1.0 | none | none | Design tokens JSON, generated TS, CSS |
| `@tatva/storage` | 0.1.0 | none | `@aws-sdk/client-s3`, `@aws-sdk/s3-presigned-post`, `@aws-sdk/s3-request-presigner` ^3.1146.0, `zod` | S3 client, presigned upload and read, sniffing, derivatives, queue names |
| `@tatva/design` | 0.1.0 | contracts | none | Deterministic plan and room engine (geometry, validation, layout, DXF, glTF, spatial, solar) |
| `@tatva/pdf` | 0.1.0 | contracts | `pdf-lib` 1.17.1 | Deterministic PDF renderers for web and worker |
| `@tatva/ai` | 0.1.0 | contracts | `@anthropic-ai/sdk` ^1.11.0, `zod` | Provider registry, adapters, safe fetch, PII strip, hooks |
| `@tatva/db` | 0.1.0 | contracts, core, storage | `drizzle-orm` ^0.45.3, `postgres` ^3.4.9, `sharp` ^0.35.5 | Migrations, seeds, typed schema, CLI |
| `@tatva/api` | 0.1.0 | ai, contracts, core, db, design, storage | NestJS ^11.2.7, `express` ^5.1.0, `bullmq` ^5.81.5, `ioredis` ^5.11.1, `drizzle-orm`, `helmet` ^8.3.0, `argon2` ^0.45.1, `nestjs-pino`, `@sentry/node` ^10.75.3 | HTTP API |
| `@tatva/worker` | 0.1.0 | ai, contracts, core, db, design, pdf, storage, tokens | `bullmq` ^5.81.5 (5.81.5 installed), `ioredis`, `sharp` ^0.35.5, `sharp-phash` 2.2.0, `node-vibrant` 4.0.4, `thumbhash` 0.1.1, `pdf-lib`, `@pdf-lib/fontkit`, `@aws-sdk/client-rekognition`, `@sentry/node` | Background jobs |
| `@tatva/web` | 0.1.0 | contracts, core, design, pdf, tokens | `next` 16.3.8, `react` 19.2.3, `three` 0.187.0, `lucide-react` ^1.49.0, `pdf-lib`, `pdfjs-dist` 5.4.394, `qrcode` ^1.5.4 | Public, member and console web |
| `@tatva/mobile` | 0.2.0 (app 0.3.0) | contracts, core, design, tokens | `expo` ~57.0.26, `expo-router` ~57.0.24, `react-native` 0.86.3, `react` 19.2.3, gesture-handler ~2.32.0, `react-native-svg` 15.15.4, `lucide-react-native` ^1.49.0, `@sentry/react-native` ~7.11.0, `expo-updates`, `expo-notifications` | Phone app |

Libraries Track G may add (not present today, from the master plan decisions): Konva (D-G-05, G-13), Yjs and Hocuspocus (D-G-06, G-16), `web-ifc` (D-G-08, G-23), a video provider SDK or HTTP adapter (D-G-07, G-18), possibly `expo-image` and Reanimated on the phone (inference, G-08 and G-17).

## (b) Runtime service map

```
   Phone (Expo, EAS)                 Browser
        |  HTTPS bearer               |  HTTPS cookie + CSRF
        v                             v
   +---------------------------------------------+
   | edge / edge-admin (Caddy 2.10)              |
   |  /api/*  -> api       everything else -> web|
   +---------------------------------------------+
        |                              |
        v                              v
   +---------+   server reads    +-----------+
   |  api    | <---------------- |  web      |  Next 16 standalone
   | NestJS  |   API_INTERNAL_URL|           |
   +---------+                   +-----------+
     |  |  |  \
     |  |  |   +--> Sentry (5xx only)
     |  |  +------> Valkey (Redis 8.2): sessions cache, rate limits, BullMQ
     |  +---------> Postgres 16: all tables; NOTIFY tatva_push
     +------------> Bucket "files" (S3 API): presigned POST and GET
                              ^
   +---------+                |
   | worker  | ---------------+  reads quarantine, writes variants, exports
   | BullMQ  | ---> Postgres (LISTEN tatva_push, job state rows)
   | 5 queues| ---> Valkey (queues)
   |         | ---> Anthropic, Gemini, OpenAI image, fal (when keys set)
   |         | ---> Expo push service (when PUSH_PROVIDER set)
   |         | ---> Sentry
   +---------+
```

| Service | Runs | Talks to | Health | Notes and evidence |
|---|---|---|---|---|
| `edge`, `edge-admin` | Caddy 2.10 | `api` (`API_UPSTREAM`), `web` (`WEB_UPSTREAM`) | Railway default | HSTS, trusted proxies; `infra/railway/Caddyfile`, `Dockerfile.edge` |
| `api` | Node 22.22.0, NestJS | Postgres, Valkey, bucket, BullMQ producers on four queues, Sentry | `GET /api/v1/health/ready` checks database and Valkey | `apps/api/src/infra/infra.module.ts`, `modules/platform/platform.controller.ts` line 42 |
| `worker` | Node 22.22.0, BullMQ 5.81.5 | Postgres (including `DATABASE_URL_AI`), Valkey, bucket, AI providers, Expo push, Sentry | None; restarts up to 10 times | `apps/worker/src/main.ts`, `docs/deploy.md` |
| `web` | Next 16 standalone | `api` over `API_INTERNAL_URL`; browsers call `/api/v1` same origin through the edge | `/healthz` | `apps/web/src/lib/*-api.ts`, `src/app/healthz/route.ts`; no Sentry |
| Postgres | `postgres-ssl:16` with volume | api, worker, migration role | Railway | One replica; PITR status not recorded |
| Valkey | Railway Redis 8.2 template named `VALKEY_URL` | api, worker | Railway | No `maxmemory`; persistence not stated |
| Bucket | Railway Bucket `files` | api (presign), worker (read and write), devices and browsers (direct upload and signed reads) | n/a | Private and media roles share one bucket; local SeaweedFS 4.48 |
| Anthropic | External | worker (and api for key presence) | `models.retrieve` | Key on staging, expires 20 Dec 2026 (doc) |
| Gemini, OpenAI image | External | worker | model GET | Keys not supplied (D-EC-03) |
| fal | External | worker | key presence only | Refused for member photos (trains on inputs) |
| Expo push | External | worker | receipts job | `PUSH_PROVIDER`, `EXPO_ACCESS_TOKEN`; FCM needs `GOOGLE_SERVICES_JSON` in EAS |
| SMS (MSG91) | External | api | none | Disabled on staging (D-RW-08) |
| Sentry | External | api, worker, phone | n/a | Web not wired |
| EAS | External | phone builds and updates | n/a | `apps/mobile/eas.json`, `.github/workflows/eas-build.yml` |
| Vercel | External | separate marketing site `tatva-website` | n/a | Outside this repository (D-G-01) |

Environments: `local` (SeaweedFS, fake AI adapter), `test` (CI service containers), `staging` (Railway Singapore, deploys from `main`), `production` (Railway project exists with no services, D-RW-14).

## (c) Feature dependency map

Flags named as registry ids or settings keys from `packages/contracts/src/feature-flags.ts` and `apps/api/src/modules/settings/keys.ts`; web env switches from `apps/web/src/lib/web-features.ts`.

| Module | Tables | Queues and jobs | Flags and switches | Keys and outside inputs |
|---|---|---|---|---|
| Design Discovery: Ideas, Studio, community | `studio_designs`, `studio_categories`, `studio_preferences`, `studio_hidden`, `idea_views`, `user_interests`, `ideas_feed_order` (view), `tags`, `file_tags`, `styles`, `file_features`, `file_colour_families`, `portfolio_*` | maintenance: J-23, J-37, J-38; media: J-12, J-33 | `features.canvas`, `inspiration_feed`, `studio`, `studio_facets`, `studio_foryou`, `studio_web`, `community` | D-VD-01, D-VD-02, D-VD-05 for similarity and For You |
| Licensed library | `content_sources`, `content_licences`, `library_assets`, `library_asset_events`, `removal_requests`, `removed_fingerprints`, `files` | maintenance: J-34, J-35, J-36, removal SLA; media: removal purge | `licensed_content` | `PIXABAY_API_KEY`, `OPENVERSE_TOKEN` for the dry run; D-G-03 content budget |
| Collections (planned) | planned `collections`, `collection_items`, `taxonomy_nodes` reusing `library_assets`, `content_licences`, `files` | maintenance (inference) | new flag, not `collections` (TD-06) | D-G-02, D-G-03, D-EC-05 |
| AI Interior Design Studio | `room_photo_sets`, `room_photo_set_files`, `room_findings`, `room_redesigns`, `redesign_versions`, `room_redesign_matches`, `room_redesign_products`, `redesign_exports`, `redesign_shares`, `workspace_specs`, `workspace_references`, `workspace_edits`, `workspace_turns`, `ai_runs`, `ai_run_outputs`, `ai_run_events`, `ai_usage`, `ai_prompts` | ai: J-30, J-31, J-32; maintenance: J-42; exports: J-41; media: J-12 | `ai`, `room_upload`, `photo_analysis`, `design_brief`, `moodboard`, `ai_redesign`, `product_matching`, `redesign_variations`, `design_exports`, `sharing`, `ai_workspace` (and five `ai_workspace_*` not built); `ai.capabilities`, `ai.routes`, `ai.providers`, `ai.limits`, `ai.envelope_paise_month`, `ai.kill_switch`; `WEB_MEMBER_SIGNIN` | `ANTHROPIC_API_KEY`; `GEMINI_API_KEY` or `OPENAI_API_KEY` (D-EC-03); consent notice; D-RW-01 |
| Creative Canvas (boards today) | `boards`, `board_items`, `board_shares`, `board_canvases`, `board_exports` | exports: J-25; maintenance: J-25 sweep | `features.boards` (id `collections`), `features.canvas`, `features.board_export` | none |
| Creative Canvas (planned) | planned `canvas_documents`, `canvas_elements`, comments and versions, linked to `project_assets` | exports (PNG, JPG, PDF) | new flags | D-G-05; D-G-06 for realtime service |
| AI Image Generation and Editing | `ai_runs`, `ai_run_outputs`, `ai_run_events`, `files` (purposes `ai_output`, `ai_master`, `ai_mask`, `ai_reference`), `workspace_edits` | ai: J-30, tag suggest | `ai.capabilities` (`room_redesign`, `room_edit`, `room_segment`, `plan_render`) | Image keys (D-EC-03); a non-training segmentation provider |
| Animation and Video (planned) | planned video purposes on `files`, a jobs table or `ai_runs` capability (inference) | new video queue or worker (G-18) | new flags | D-G-07 provider, key and spend cap |
| Floor Plan Studio | `home_plans`, `home_plan_versions`, `plan_exports`, `plan_room_links`, `plan_shares`, `plan_members`, `plan_threads`, `plan_comments`, `plan_comment_reads`, `plan_reviews`, `plan_review_comments`, `site_visits`, `site_measurements`, `site_measurement_photos`, `execution_approvals`, `rate_cards`, `rate_card_items`, `plan_quotes`, `plan_quote_acceptances`, `spatial_captures`, `home_projects` | exports: J-39 plan sheets, SI-006 spatial snapshot; maintenance: J-39 sweep; ai: J-30 plan capabilities | `plan_generation` (`PLAN_STUDIO`), `PLAN_STUDIO_SIMPLE`, `PLAN_STUDIO_FURNITURE`, `PLAN_STUDIO_MODEL_PATH`, `PLAN_VASTU_ENGINE`, `plan_generator_v2`, `plan_ai`, `plan_sheets`, `plan_estimates`, `plan_estimates_display`, `plan_quotes`, `plan_review`, `plan_site_visit`, `plan_execution_approval`, `editor_2d`, `plan_app_viewer`, `vastu`, `cost_estimation`, seven `spatial_*` and six `SPATIAL_*` env switches | Anthropic key for AI parts; D-DS-071 rate source; counsel wording for review and approval; D-G-08 for IFC |
| 3D Visualisation | none of its own (reads `home_plan_versions.scene`) | none today; G-20 adds render jobs | `PLAN_STUDIO`; `editor_3d` not built | F-7 phone 3D, F-8 Blender |
| Furniture and Material Library | `catalogue_makers`, `catalogue_products`, `catalogue_variants`, `catalogue_finishes`, `catalogue_variant_finishes`, `catalogue_finish_maps`, `catalogue_prices`, `catalogue_availability`, `catalogue_import_runs`, `catalogue_suppliers`, `catalogue_sources`, `catalogue_source_permissions`, `catalogue_product_*`, `catalogue_variant_assets`, `catalogue_ingest_*`, `catalogue_supplier_members`, `catalogue_supplier_enquiries`, `catalogue_supplier_enquiry_messages` | maintenance: J-40 ingest, held-sheet sweep | `catalogue`, `plan_catalogue`, `product_search`, `supplier_onboarding`, `furniture_placement`, `material_editing` | D-EC-05 written permission; D-EC-0601 prices |
| Professional Workspace | `professionals` and joins, `portfolio_projects`, `portfolio_images`, `portfolio_project_styles`, `verification_cases`, `verification_documents`, `verification_events`, `conversations`, `messages`, `leads`, `pro_documents` | maintenance: J-08, J-16, J-18, J-19; media: J-12, crop render | `professional_workflows`, `features.portfolio.pairing`, `pro_brief`, `boq_draft`, `client_update` | `VERIFICATION_ENC_KEY`, `VERIFICATION_HMAC_KEY`; Anthropic key for pro tools |
| Project Management | `projects`, `project_estimates`, `project_estimate_lines`, `project_events`, `home_projects`, `home_project_steps`; planned `project_assets` | none | `project_record`, `project_management` | D-G-04 |
| Platform: auth and accounts | `users`, `user_roles`, `sessions`, `otp_challenges`, `staff`, `staff_sessions`, `legal_notices`, `consents`, `data_requests`, `devices` | maintenance: J-09, J-10 | `web_sign_in`, `features.web_member_signin` | `OTP_HMAC_KEY`, `SMS_PROVIDER`, `MSG91_*`, `STAFF_SECRET_KEY`; MVP-D-018 |
| Platform: notifications | `notifications`, `notification_deliveries`, `notification_preferences` | notifications: `ntf-push`, receipts, sweep | none | `PUSH_PROVIDER`, `EXPO_ACCESS_TOKEN`, `GOOGLE_SERVICES_JSON` |
| Platform: admin and safety | `audit_log`, `settings`, `reports`, `blocks`, `moderation_actions`, `analytics_events`, `idempotency_keys` | maintenance: analytics retention, sitemap | `settings.maintenance.enabled`, `features.flags.overrides` | staff roles |
| Platform: credits and payments (planned) | planned ledger tables (G-24) priced from `ai_runs.cost_paise` | none | new flags | D-G-10; MVP-D-002 for payments |

## (d) Track G prompt dependency graph and gates

From `docs/00_MASTER_PLAN.md` section 6. Arrows mean "needs". Gates in square brackets.

```
G-01 -> G-02 -> G-04 [D-G-01]
G-01 -> G-03 -> G-04
G-03 -> G-05 [D-G-02, stop-and-explain] -> G-06 [D-EC-05 for real imports] -> G-07 -> G-08
                                           G-06 -> G-09 [D-G-03; image key for AI originals]
G-05 -> G-10 [D-G-04, stop-and-explain] -> G-11 [D-EC-03 for live runs] -> G-12
        G-10 -> G-13 [D-G-05, stop-and-explain] -> G-14 (also needs G-07, G-12)
                G-13 -> G-15 -> G-16 [D-G-06 new service and cost]
                        G-15 -> G-17
        G-10 -> G-18 [D-G-07 for live runs] -> G-19
                G-18 -> G-20 (also needs G-22) [F-8 for Blender only]
        G-10 -> G-21 [AI key, Claude present] -> G-22 [F-7 for phone 3D] -> G-23 [D-G-08]
G-11, G-18 -> G-24 [MVP-D-002 for the payment part; D-G-10] -> G-25 (also needs G-06, G-11)
everything -> G-26 -> G-27 -> G-28 [production go-ahead is the founder's]
```

| Prompt | Depends on | Gate | What it touches from today's system |
|---|---|---|---|
| G-01 | none | none | `packages/tokens`, `apps/web/src/components/ui`, Plan Studio kit, phone root components (TD-43 to TD-50) |
| G-02 | G-01 | none | Lucide imports in about 270 files (100 web, 170 phone), brand PNGs |
| G-03 | G-01 | none | `PublicShell.tsx`, share routes, `error.tsx`, web Sentry, image component |
| G-04 | G-01, G-02, G-03 | D-G-01 (default applies) | `apps/web/src/app/site/page.tsx`, `tatva-website` stays live |
| G-05 | G-03 | D-G-02 (stop-and-explain) | `library_assets`, `content_licences`, `files`, taxonomy tables |
| G-06 | G-05 | D-EC-05 for real imports | `modules/library`, `admin-content`, console Studio pages |
| G-07 | G-05, G-06, G-01, G-02 | none | Web public host, Ideas pages |
| G-08 | G-07 | none | Phone Ideas tab |
| G-09 | G-06 | D-G-03; image key | Content, not code |
| G-10 | G-05 | D-G-04 (stop-and-explain) | `home_projects` (0065), project concepts (TD-01) |
| G-11 | G-10 | D-EC-03 for live runs | `packages/ai`, J-30, `workspace_edits`, `files` purposes |
| G-12 | G-10, G-11 | none | `apps/web/src/components/ai-workspace`, phone workspace |
| G-13 | G-10, G-01 | D-G-05 (stop-and-explain) | New canvas tables; boards migrate in as frames |
| G-14 | G-13, G-07, G-12 | none | Catalogue, collections, Studio assets |
| G-15 | G-13 | none | Exports queue |
| G-16 | G-15 | D-G-06 | New always-on service |
| G-17 | G-15 | none | Phone board editor |
| G-18 | G-10 | D-G-07 for live runs | Storage, worker, new queue |
| G-19 | G-18 | none | Worker rendering |
| G-20 | G-18, G-22 | F-8 for Blender only | `View3D.tsx`, `export-gltf.ts` |
| G-21 | G-10 | AI key (Claude present) | `upload.ts`, `plan-interpret.service.ts`, J-12 PDF refusal |
| G-22 | G-21 | F-7 for phone 3D | `Editor.tsx`, `Canvas2D.tsx`, `View3D.tsx`, `editor_3d` |
| G-23 | G-22 | D-G-08 | `@tatva/design` exporters, worker |
| G-24 | G-11, G-18 | MVP-D-002 for payments; D-G-10 | `ai_runs.cost_paise`, adapter price tables |
| G-25 | G-06, G-11, G-24 | none | Console, `admin-ai`, feature flags page |
| G-26 | all built so far | none | Worker, queues, runbooks, env docs |
| G-27 | G-26 | none | Playwright, API e2e, staging script |
| G-28 | G-27 | founder production go-ahead | Deploy, EAS, store readiness |

Parallel lines after G-10 (master plan section 6): Studio (G-11, G-12), Canvas (G-13 to G-17), Motion (G-18, G-19), Plans (G-21 to G-23). Numbers are still reserved one at a time in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md` (next free at writing: migration 0071, seed 062, contracts 0.133.0).
