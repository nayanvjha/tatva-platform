# 03 Product architecture: modules, journey, project spine

Written 24 Nov 2026 for Track G (`00_MASTER_PLAN.md`). Planning only: no code changed. Every "exists" claim names a file or table from the repository audit (`01_REPOSITORY_AUDIT.md` and `docs/reverse-engineering/`). Anything new is marked **proposed** with the G prompt that would build it. Route and table names marked proposed are working names; the final names are fixed in `docs/api/` and `docs/database/` by the prompt that builds them.

## 1. What this document settles

1. The twelve modules and how they hand work to each other.
2. One journey (discover, save, open in Studio, edit, send to Canvas, variations, animate, export) with the API objects touched at each step.
3. The project spine and asset model that every module writes into (D-G-04).
4. Navigation for the website, the member web app, the phone app and the staff console.
5. Personas and what each one sees.
6. Honesty rules, reusing the vocabulary of `TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM/04-PROMPT-002-SPECIFICATION.md` section 2 ("002 spec" below).

## 2. The twelve modules

| # | Module | What it does | What exists today (evidence) | G prompts | Doc |
|---|---|---|---|---|---|
| M1 | Design system and icons | Tokens, grid, one primitive set, one icon registry, brand marks | `packages/tokens` (enforced by `scripts/lint-tokens.mjs`); five parallel primitive sets; Lucide in 101 web and 170 phone files; light only | G-01, G-02 | `04_DESIGN_SYSTEM.md` |
| M2 | Website | Public editorial site, product pages, pricing, sign-in, onboarding | `apps/web/src/app/site/page.tsx` is 20 lines; `PublicShell.tsx` has no nav; separate `tatva-website` (Vite, Vercel) | G-03, G-04 | `05_WEBSITE.md` |
| M3 | Application shell | Signed-in home, projects, library, notifications, account on web and phone | Phone: tabs in `apps/mobile/src/app/(tabs)/_layout.tsx`; web: only `/studio/plan/account` | G-03, G-10, G-12, G-17 | `06_APPLICATION.md` |
| M4 | Collections | Taxonomy, curated collections, filters, detail pages with spec blocks, save and share | `ideas`, `studio_categories`, `studio_designs`, `library_assets`, `content_licences`, `file_tags`, `styles`, `file_colour_families`; no named collections | G-05 to G-09 | `07_COLLECTIONS.md` |
| M5 | Studio | Photo-based room workspace: analysis, generation, editing, versions | ARD 04A web (`apps/web/src/components/ai-workspace/`), ARD 04B phone (`apps/mobile/src/components/ai-workspace/`), Wall Studio, AI helpers; `redesign_versions` | G-12 | `08_STUDIO.md` |
| M6 | Creative Canvas | Infinite boards with layers, frames, comments, interior tools | Phone A4 board editor (`apps/mobile/src/components/editor/`), `board_canvases.placements`; no web canvas | G-13 to G-17 | `09_CANVAS.md` |
| M7 | Image engine | Generation, mask edit, segmentation, outpaint, upscale, provenance per run | `packages/ai` adapters (Gemini, OpenAI image, fal, Anthropic), J-30 `j30-ai-run`; `room_edit` not dispatched; no outpaint or upscale | G-11 | `10_IMAGE_ENGINE.md` |
| M8 | Animation and video | Image-to-video, conventional animations, 3D camera-path walkthroughs | None (no video storage type, no job, no provider) | G-18 to G-20 | `11_ANIMATION_VIDEO.md` |
| M9 | Plans, 3D and professional exports | Plan input with confidence, editor, 3D, IFC, SVG, PDF, DXF, BOQ | Plan Studio (`apps/web/src/components/plan-studio/`), `@tatva/design`, `home_plans`, `plan_exports`, J-39 | G-21 to G-23 | documentation map, files 12 to 15 |
| M10 | Credits, plans and usage | Credits per capability from real run costs; plans and top-ups when payments exist | `ai_usage`, `ai.limits`, `ai.envelope_paise_month`, `ai_runs.cost_paise` (estimate); no payment code | G-24 | documentation map |
| M11 | Admin workspace | Providers, runs, curation, homepage, users, moderation | Console in `apps/web/src/app/console/**` (49 pages); feature flags read only | G-25 | documentation map |
| M12 | Platform, QA and release | Hardening, queue observability, journey tests, release readiness | Railway staging only; no worker health check; no web Sentry; Playwright against a stub | G-26 to G-28 | `15_QA_DEPLOYMENT.md` |

The **project spine** (section 5) is not a thirteenth module. It is the shared data layer that M3 to M10 read and write, built by G-10.

## 3. How the modules connect

```
                 M2 Website (public, indexable)
                          |  sign-in, "Start designing"
                          v
   M3 Application shell: Home | Projects | Library | Notifications | Account
        |           |            |             |             |
        v           v            v             v             v
   M4 Collections  M5 Studio   M6 Canvas    M8 Video     M9 Plans + 3D
   (discover,      (photo,     (boards,     (motion      (2D, 3D,
    detail,         generate,   frames,      from an      exports)
    save)           edit)       comments)    image)
        \           |  ^         |  ^          ^             /
         \          |  |  M7 Image engine      |            /
          \         v  |  (every AI image)     |           /
           +--------+--+---------+--+----------+----------+
                              |
         Project spine: project, members, project_assets (provenance), versions, exports
                              |
     M10 Credits (meter every AI run)      M11 Admin (curate, moderate, monitor)
                              |
     API (NestJS) -> worker queues (BullMQ) -> storage (S3) -> Postgres; AI providers via the gateway
```

Hand-off rules between modules:

1. **One object crosses a module boundary: a project asset.** Collections hands Studio a saved design as an asset; Studio hands Canvas a kept version as an asset; Canvas hands Video a frame or image as an asset. No module reads another module's private tables to find its input.
2. **The receiving module never changes the source.** Opening a collection design in Studio copies a reference, never edits the library row. Sending a Studio version to Canvas places a reference to an immutable file.
3. **Every AI step goes through the gateway** (`apps/api/src/modules/ai/gateway.service.ts`) and the worker. Keys never reach a client (master plan rule 9).
4. **Every long step is a job with real stages** (`ai_runs.progress`, export `stage` columns). Clients poll today (no realtime, audit section 7); the realtime service (D-G-06) is only for Canvas collaboration, not for job status.
5. **Every new surface ships behind `features.<name>`**, off by default, on for local and staging (D-EC-01). A switched-off module has no entry point anywhere (002 spec section 7.6).

## 4. The unified journey

The master plan's acceptance journey for phase H is "Discover, Save, Studio, Variation, Canvas, Video, Export". Each row lists the objects touched. "Exists" means the route or table is in the audit; "proposed" means a G prompt adds it.

| # | Step | Person does | Module | API calls and objects (exists) | API calls and objects (proposed) | Label shown |
|---|---|---|---|---|---|---|
| 1 | Discover | Opens a kitchen collection, filters by L-shaped and sage green, opens a design | M4 | `GET /ideas`, `GET /studio/*` search and facets (`studio` module), `studio_designs`, `library_assets`, `file_tags`, `file_colour_families` | `GET /collections/{family}/{slug}`, `GET /designs/{id}` over `collections`, `collection_items`, `taxonomy_nodes` (G-05, G-07) | Source credit from `content_licences.attribution`; "Made with AI" on AI originals |
| 2 | Save | Taps Save, picks "New project: our kitchen" | M4, M3 | `POST /boards/{id}/items` (boards module), `home_projects` (0041) | `POST /projects/{id}/assets` with `kind = collection_item` (G-10) | None; a toast "Saved to Our kitchen" |
| 3 | Open in Studio | Opens the saved design in Studio as a reference, adds a photo of their own kitchen | M5 | `POST /files`, `POST /files/{id}/complete` (J-12), `POST /ai/room-photos`, `POST /rooms/photo-sets`, `/workspace/projects` | Workspace project linked to the spine project; reference stored as a project asset; `ai_workspace_references` flag built (G-12) | Licence check: `allowed_ai_features` must be true or the reference is refused (`libraryAiRefusal`) |
| 4 | Analyse | Studio reads the room | M5, M7 | `room_analysis` run on `ai_runs`, `room_findings` with `user_edits` | None | Sizes read from a photo are **Estimated** or **No size yet** (002 spec 2.4) |
| 5 | Generate and edit | Picks a style, generates three concepts, masks the counter and asks for quartz | M5, M7 | `POST /workspace/projects/{id}/generations` (J-30, `room_redesign`), `workspace_edits.mask_file_id` (0067) | `room_edit` dispatch, mask conversion, composite step (G-11); credits shown before run (G-24) | "Made with AI" on every output; "AI image, not a plan" under results |
| 6 | Variations | Asks for two more takes on concept 2 | M5, M7 | `ai_runs.parent_run_id`, `redesign_versions` (kinds `original`, `ai_redesign`, `copy`, `ai_edit`) | Variation run linked to the parent version (G-11) | Same AI labels; version list shows the original first |
| 7 | Keep a version | Keeps concept 2b | M5 | `POST /workspace/projects/{id}/versions/{outputId}/keep` | Kept version registered as a project asset with provenance (G-10) | None |
| 8 | Send to Canvas | "Send to Canvas", picks the project board | M6 | Phone only: `PUT /boards/{id}/canvas` (A4 placements) | `POST /canvas/documents`, element batch writes to `canvas_elements` (G-13); import panel reads project assets (G-14) | AI image keeps its "Made with AI" mark on the canvas |
| 9 | Compose | Adds product cards, a palette, notes, a frame called "Client view" | M6 | Catalogue reads `GET /catalogue/*` | Interior tools (G-14) | Product match labels **Exact product**, **Similar product**, **AI approximation**, **Custom concept** (002 spec 2.1) |
| 10 | Animate | Selects the frame image, picks "Slow push-in", submits | M8 | None | Conventional animation job (G-19, no AI) or image-to-video run (G-18); video file purpose and storage type (G-18) | Conventional: proposed label "Animated from your image"; AI video: "Made with AI" (section 8.4) |
| 11 | Export | Exports the board as PDF and the video as MP4; exports the whole project | M6, M8, M3 | `board_exports` (J-25), `redesign_exports` (J-41), `plan_exports` (J-39) on the `exports` queue | `canvas_exports` (G-15), project export bundle listing every export as an asset (G-10, G-15) | Exports carry the AI marks of their inputs |
| 12 | Share | Sends a view link to a professional | M3 | `redesign_shares`, `plan_shares`, `board_shares` (token hashes, revoke) | Project-level share using the 0065 people and roles (G-10, G-15) | "This link is private or has expired" for bad links (002 spec 3.5) |

What breaks the journey today (from the audits): no collections objects (step 1), saves go to boards only (step 2), no web canvas (step 8), no video (step 10), `room_edit` is not dispatched (step 5), and no image key is supplied (D-EC-03), so steps 5 and 6 answer "Not set up yet" on staging.

## 5. Project spine and asset model (D-G-04)

### 5.1 Candidates found by the audit

| Concept | Tables | Owner and members | Used by | Fit as spine |
|---|---|---|---|---|
| Home project | `home_projects` (owner_user_id, name, brief, requirements, design jsonb, archived_at, deleted_at), `home_project_steps` (0041); people and roles from 0065 (Prompt 018) | Owner plus people with roles | Plan Studio projects (`/home-projects`), phone `plans/project/[id].tsx` | **Best fit.** Already the homeowner's container with members |
| Project record | `projects` (conversation_id, homeowner_user_id, professional_id, design_project_id, board_id) | A homeowner and professional pair, frozen estimates | Project record PR-1 | No: it is a contract record between two parties, guarded by `projects_pair_guard` |
| Redesign project | the project behind `redesign_versions.project_id` and `/rooms/projects/{id}/versions` | Owner | Studio, Wall Studio | No: one room's image history; becomes an asset |
| Design project | `design_projects`, `design_versions` | Owner, share token | Room designer DS-01 to DS-06 | No: one room scene; becomes an asset |
| Home plan | `home_plans`, `home_plan_versions`, `plan_members` | Owner plus plan members | Plan Studio | No: one plan; becomes an asset |
| Board | `boards`, `board_items`, `board_canvases` | Owner, shares | Boards, A4 editor | No: becomes a canvas document asset |

### 5.2 Proposed model (stop-and-explain point in G-10)

```
home_projects (exists, extended)
  id, owner_user_id, name, brief, archived_at, deleted_at
  + cover_asset_id (proposed)
  |
  +-- project people and roles (exists, 0065): owner, editor, commenter, viewer (final role list from 0065)
  |
  +-- project_assets (proposed, polymorphic)
        id, project_id, kind, ref_id, file_id, title,
        provenance jsonb, made_with_ai bool, licence_id,
        source_asset_id, created_by_user_id, created_at, deleted_at
        |
        +-- versions live in the owning module's append-only table
        |     redesign_versions, design_versions, home_plan_versions, canvas versions (G-13)
        +-- exports are assets of kind 'export' pointing at the module export row
```

`kind` values (proposed): `collection_item`, `upload`, `ai_output`, `studio_version`, `room_design`, `plan`, `canvas_document`, `product`, `video`, `export`.

Provenance fields (proposed jsonb shape, every value server-written, ADR 0008 "trust fields are server-owned"):

| Field | Meaning | Source |
|---|---|---|
| `origin` | `licensed`, `professional`, `tatva_editorial`, `member_upload`, `ai_generated`, `plan_engine`, `catalogue` | `content_channel` values plus engine origins |
| `licence_id` | Licence that allows this use | `content_licences` |
| `rights` | Snapshot of `allowed_display`, `allowed_edit`, `allowed_ai_features`, `allowed_commercial` at save time | `content_licences` |
| `ai_run_id` | Run that produced it | `ai_runs` |
| `model` | Provider and model id actually used | `ai_runs.provider`, `ai_runs.model_id` |
| `parent_asset_id` | The asset it was derived from | `project_assets` |
| `data_left_india` | Whether inputs were processed outside India | `ai_runs.data_left_india` |
| `measurement_state` | Estimated, Calibrated, Site verified, No size yet | 002 spec 2.4 |

Rules:

1. An asset row never owns bytes. Bytes live in `files`; the asset points at a `files` row or a module row.
2. Deleting an asset hides it from the project; it never deletes a version or an original. Retention follows the module's own job (J-15, J-31).
3. Rights are checked when an asset is **used**, not only when saved: a reference whose licence was withdrawn (J-35 `library-expiry-sweep`) is refused at the next AI call.
4. Every user-owned table G-10 adds joins the deletion job J-10 and its test in the same prompt (parallel rules, rule 7).
5. The 528-route exact-surface test (`apps/api/test/route-coverage.test.ts`) is updated in the same prompt as any new route.

### 5.3 Reuse decisions

| Need | Reuse | Do not build |
|---|---|---|
| Members and roles | 0065 people and roles | A second membership table |
| File storage and variants | `files`, J-12, `DERIVATIVES` | A second media store |
| Image rights | `content_licences`, `library_assets`, `content_sources_never_ck` | Rights flags on `project_assets` beyond the snapshot |
| Share links | Token hash and revoke pattern of `board_shares`, `plan_shares`, `redesign_shares` | Plain tokens |
| Run records | `ai_runs`, `ai_run_outputs`, `ai_run_events` | A per-module run table |
| Exports | Existing per-module export tables on the `exports` queue | One giant export table |

## 6. Navigation model

### 6.1 Website (public host, signed out)

Top bar (desktop and tablet): wordmark, Collections, Studio, Canvas, Plans, Professionals, Pricing, then Sign in and one primary button "Start designing". Below 768 px the top bar collapses to the wordmark, a search icon and a menu sheet; the member app's bottom bar appears only when signed in. Detail: `05_WEBSITE.md`.

### 6.2 Member web app (public host, signed in)

Left rail at 1024 px and above: Home, Projects, Library, Notifications, Account, then module launchers (Collections, Studio, Canvas, Plans, Video). Between 768 and 1023 px the rail shows icons with labels on hover and focus. Below 768 px a five-item bottom bar matching the phone (002 spec 3.3: "Below 768 px the top bar becomes the same bottom bar as the app"). Detail: `06_APPLICATION.md`.

### 6.3 Phone app

Five tabs stay (D-EC-11; the mobile foundations sheet bans a sixth tab and a hamburger). Projects and Library live on Home and in Ideas; Notifications stays behind the header bell (`apps/mobile/src/app/notifications.tsx`). New modules are pushed screens. Detail: `06_APPLICATION.md` section 4.

### 6.4 Console (admin host)

Keeps the groups in `apps/web/src/components/admin/nav.ts` and adds, through G-06 and G-25: **Collections** (taxonomy, collections, ingestion, moderation), **AI** (providers, runs, costs), **Homepage** (curated slots), **Credits** (grants, usage). Feature switches move from read-only to staff-editable with an audit reason in G-25.

### 6.5 Deep links

One path per screen on web and `tatva://` on the phone (002 spec 3.5). A link to a switched-off feature opens "Not available"; a link to something private answers "This link is private or has expired".

## 7. Personas

| Persona | In code | Sees | Does not see |
|---|---|---|---|
| Homeowner | `users.active_role = 'homeowner'` | Website, Collections, Studio, Canvas, Plans, Video, own projects, professionals, products ("Ask the supplier", no cart, D-EC-12) | Supplier area, console, prices to homeowners while D-EC-0601 holds |
| Professional (interior designer, architect) | `active_role = 'professional'`; may also hold homeowner | Everything a homeowner sees plus portfolio, client projects, pro tools, plan reviews, professional exports (IFC per D-G-08) | Console |
| Supplier | `catalogue_supplier_members` linked by phone, not a role (audit 2.3) | Web `/supplier/*` only (D-EC-14): products, imports, enquiries, profile, team | No supplier screens on the phone |
| Staff | `staff` with roles `ops`, `support`, `super_admin`; password plus TOTP | Console on the admin host | Member data without an access reason (`X-Access-Reason`) |

Guests (signed out) browse the website, Collections and professional pages. Anything that saves asks to sign in at that moment, not before (002 spec 3.2).

## 8. Honesty rules

The 002 spec section 2 is the only vocabulary screens may use. Copy files hold the words once; tests check no synonym is used. Track G reuses it as follows and proposes the smallest set of additions, each to be added to the same copy files by the prompt named.

### 8.1 Measured versus estimated (002 spec 2.4)

**Estimated**, **Calibrated**, **Site verified**, **No size yet**. A Studio room read from a photo is **Estimated** or **No size yet**; it never shows an area or quantity until two wall lengths are typed. A collection spec field that a professional typed is **Estimated** unless a site visit (`site_measurements`) confirms it. G-21 adds per-element confidence for plan input; its words map onto these four labels rather than new ones.

### 8.2 AI-generated labels (002 spec 2.3)

"Made with AI" on every AI image and text block (burned-in chip and XMP manifest already written by `apps/worker/src/media/ai-tag.ts`); "Made with AI." prefix in alt text; "AI image, not a plan" under every redesign result; "Not set up yet" when a key or data source is missing; "Rule-based, not AI" for fixed readers. AI originals in Collections carry "Made with AI" on the card and the detail page.

### 8.3 Exact versus similar product (002 spec 2.1)

**Exact product** only when the product record was an input; **Similar product** with "Looks similar, not the same item"; **AI approximation** with "Drawn by AI. Not a real product." and no price or enquiry; **Custom concept** with "Ask a professional to make this". Canvas product cards (G-14) use the same four labels. Price and dimension lines follow 002 spec 2.2 (**Verified**, **Indicative**, **Unverified**, **Unavailable**, **Discontinued**).

### 8.4 Proposed additions (motion and collections only)

| Proposed words | Where | Why no existing word fits | Owner |
|---|---|---|---|
| "Animated from your image" | Conventional pan, zoom, before/after, day to night clips (no AI) | "Made with AI" would be false; the master plan requires AI video, conventional animation and 3D render to be labelled separately | G-19 |
| "3D render" | Clips and stills rendered from a plan's 3D scene | Not AI and not a photo | G-20 |
| "Photo: {credit}" | Licensed or professional images in Collections | Reuses the existing attribution line pattern from Studio and catalogue credits | G-07 |

No other new label is introduced by Track G. A prompt that needs one records it in its decision rows first.

### 8.5 Rules that apply everywhere

1. No fake progress: stages come from job rows (002 spec 7.1).
2. No fake results: "Not set up yet" panels contain no example output (002 spec 7.5; master plan rule 5).
3. No unsourced numbers: counts on pages are real counts; ratings are not shown (no review system, D-EC-10).
4. No placeholder buttons: a control works end to end or is absent (master plan rule 6).
5. Labels are text plus icon, never colour alone.
