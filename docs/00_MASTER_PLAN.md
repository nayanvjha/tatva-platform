# Tatva ecosystem upgrade: master execution plan (Track G)

Written 24 Nov 2026 from the founder's "complete product-level upgrade" brief (pasted 23 Nov 2026). Planning only: no code changed by this document. Track letter **G** (A to F are taken or proposed; see `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/05-PARALLEL-RULES.md`). Prompt ids **G-01 to G-28**. Founder decision ids **D-G-nn**.

## 1. What this plan is for

Turn the existing Tatva platform into one connected interior design ecosystem: discover a design, save it, open it in Studio, edit it, move it to a Canvas, make variations, animate it, export the project. Every module shares one project, one asset library and one design system.

The brief asks for twelve modules. Most of the engineering already exists in some form. The audit (`01_REPOSITORY_AUDIT.md`) found 528 API routes, 136 tables, a real plan engine, a real AI gateway and five working background queues. What is missing is the front door, the connective tissue between modules, a creative canvas, a video pipeline, a collections engine at Livspace depth, and a visual identity that does not look generic.

So the plan **extends**; it does not rebuild. A prompt that wants to replace working code must say why in its record.

## 2. Ground truth this plan builds on

| Area | State today (24 Nov 2026) | Source |
|---|---|---|
| API | NestJS monolith, 41 modules, 528 routes, fail-closed access guard, OTP members, TOTP staff | `01_REPOSITORY_AUDIT.md` section 2 |
| Database | 70 forward-only migrations, 136 tables, no RLS; Drizzle schema hand-kept | section 3 |
| Worker | BullMQ, 5 queues, about 40 jobs; no dead-letter, no health check | section 5 |
| AI | Provider port with Anthropic (key on staging, expires 20 Dec 2026), Gemini, OpenAI image, fal; image keys not supplied | section 6 |
| Image editing | Redesign only; inpaint, outpaint, upscale, text-to-image missing | section 6 |
| Video | None: no provider, no storage type, no job | section 6 |
| Web | Next.js 16, two hosts; homepage is one sentence; no nav to features; Plan Studio is a real 2D and 3D editor | section 7 |
| Phone | Expo SDK 57, 97 screens, board canvas editor (A4), ARD workspace | section 8 |
| Design system | Tokens enforced; five parallel primitive sets; 199 Lucide icons, no custom set; light only | section 9 |
| Collections | Ideas, Studio categories, licensed library, catalogue exist; no Livspace-style collections, no filters by style, colour or material on curated pages | section 10 |
| Payments, credits, realtime | None | section 11 |
| Production | No production services; staging only (Railway, Singapore) | section 12 |

## 3. Rules every G prompt obeys

1. One prompt per fresh session, in the order in section 6. Do not start the next until the current one passes its acceptance checks or its blockers are written in `docs/implementation-prompts/00_RUN_ORDER.md`.
2. A prompt whose gate is an unrecorded founder decision (section 8) is **skipped and listed**, not built. A prompt with a gated sub-part builds the rest and lists the part.
3. Numbers (migration, seed, contracts) are taken at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`, never from this plan. Other sessions merge into `main` daily (seed 062 and contracts 0.133.0 were taken while this plan was being written), so always re-read the ledger at the start of a prompt.
4. Every new feature ships behind `features.<name>`, seeded off, on for local and staging only (rule 6 of the parallel rules; D-EC-01).
5. No fake AI. An AI feature without a configured key shows "not set up yet" (D-EC-02). The `fake` adapter runs only in local and test.
6. No placeholder buttons for core features. A control either works end to end or is not shown.
7. Inspect before you build. Every prompt has an "Inspect first" list; if what is found contradicts the prompt, record it and adapt.
8. **Stop and explain** before any irreversible architectural change that section 8 does not already settle: a migration that drops or renames, a new always-on service, a new vendor holding member data, a change to the project or scene source of truth.
9. Keys never reach a client. Provider calls happen in the worker or API.
10. Checks: only one `pnpm check` at a time across all worktrees; run the package-scoped checks the prompt names; never the full turbo check while local SeaweedFS is broken (record if so).
11. Phone checks happen on the founder's iPhone (TestFlight) and the low-end Android phone. Never on a laptop simulator.
12. Push, deploy or EAS update only when the founder asks. Staging deploys automatically from GitHub `main` once CI passes (D-RW-14), so a push to `main` is a deploy. Merging into local `main` is not.
13. Every prompt ends with the technical report and "What happened, in plain words" (`/Volumes/Crucial/Tatva/CLAUDE.md`).
14. British spelling. No em dashes. Figures cite a source or say "estimate".

## 4. Target product in one picture

```
            Website (editorial, product demos, pricing, sign-in)
                               |
   +-----------+-----------+---+-------+-----------+------------+
   | Collections| Studio    | Canvas    | Plans + 3D| Video      |
   | discover,  | photo,    | infinite  | 2D editor,| image-to-  |
   | save,      | generate, | boards,   | 3D, walk, | video, 3D  |
   | detail     | edit,     | layers,   | IFC, BOQ  | camera     |
   |            | versions  | comments  |           | path, edit |
   +-----+------+-----+-----+-----+-----+-----+-----+-----+------+
         |            |           |           |           |
         +------------+-----------+-----------+-----------+
                               |
            Project spine: project, members, assets, versions, exports
                               |
      API (NestJS) -- AI gateway -- worker queues -- storage (S3) -- Postgres
```

The **project spine** (G-10) is the join: every saved design, generation, canvas element, plan export and video is a project asset with provenance. Detail: `03_PRODUCT_ARCHITECTURE.md`.

## 5. Phase map

| Phase | Prompts | Outcome |
|---|---|---|
| A. Foundations | G-01 to G-04 | One design system, one icon system, a working front door, a real website |
| B. Discovery | G-05 to G-09 | Collections engine at Livspace depth with our own licensed or original content |
| C. Spine and Studio | G-10 to G-12 | One project and asset library; complete image engine; professional Studio |
| D. Canvas | G-13 to G-17 | Infinite creative canvas, interior boards, exports, comments, collaboration, phone |
| E. Motion | G-18 to G-20 | Video engine, conventional animations, 3D camera-path walkthroughs |
| F. Plans and 3D | G-21 to G-23 | Plan input with confidence, editor and 3D gaps, professional exports |
| G. Business and operations | G-24 to G-26 | Credits and plans, admin workspace, platform hardening |
| H. Proof | G-27, G-28 | End-to-end journey tests, release readiness |

## 6. Prompt sequence with dependencies and gates

Prompt text: `docs/implementation-prompts/G-nn-*.md`. Status: `docs/implementation-prompts/00_RUN_ORDER.md`.

| Id | Title | Depends on | Gate (section 8) | Size word |
|---|---|---|---|---|
| G-01 | Design system foundation: tokens, grid, primitives | none | none | Large |
| G-02 | Tatva icon system and brand marks | G-01 | none | Medium |
| G-03 | Front door: navigation, share links, web errors, images | G-01 | none | Medium |
| G-04 | Website: editorial home, product pages, pricing, onboarding | G-01, G-02, G-03 | D-G-01 recorded (default applies) | Large |
| G-05 | Collections data model and taxonomy | G-03 | D-G-02 (default applies; stop-and-explain point) | Large |
| G-06 | Collections admin, ingestion and moderation | G-05 | content sources per D-EC-05 for real imports | Large |
| G-07 | Collections discovery on the web | G-05, G-06, G-01, G-02 | none | Large |
| G-08 | Collections on the phone | G-07 | none | Medium |
| G-09 | Launch content set: licensed and original collections | G-06 | D-G-03 (content budget); image key for AI originals | Medium (mostly content work) |
| G-10 | Project spine and shared asset library | G-05 | D-G-04 (default applies; stop-and-explain point) | Large |
| G-11 | Image engine completion | G-10 | image key D-EC-03 for live runs (build proceeds) | Large |
| G-12 | Studio workspace upgrade (web, then phone) | G-10, G-11 | none | Large |
| G-13 | Creative Canvas engine (web) | G-10, G-01 | D-G-05 (default applies; stop-and-explain point) | Large |
| G-14 | Canvas interior tools and asset import | G-13, G-07, G-12 | none | Medium |
| G-15 | Canvas export, comments, versions, permissions | G-13 | none | Medium |
| G-16 | Realtime collaboration | G-15 | D-G-06 (new service and cost) | Large |
| G-17 | Canvas on the phone | G-15 | none | Medium |
| G-18 | Video engine foundation (image-to-video) | G-10 | D-G-07 (provider, key, data leaving India) for live runs | Large |
| G-19 | Conventional animations: pan, zoom, before/after, day to night | G-18 | none (no AI) | Medium |
| G-20 | 3D camera-path walkthrough rendering | G-18, G-22 | none for browser capture; F-8 for Blender | Large |
| G-21 | Floor-plan input: PDF, image, sketch, DXF, with confidence | G-10 | AI key (Claude present) | Large |
| G-22 | Plan editor and 3D gaps | G-21 | phone 3D needs F-7 | Large |
| G-23 | Professional exports: IFC4, SVG, PDF, DXF, BOQ spreadsheet | G-22 | D-G-08 (IFC route) | Medium |
| G-24 | Credits, plans and usage metering | G-11, G-18 | MVP-D-002 payments for the payment part | Large |
| G-25 | Admin workspace | G-06, G-11, G-24 | none | Large |
| G-26 | Platform hardening | all built so far | none | Medium |
| G-27 | End-to-end journey tests | G-26 | none | Medium |
| G-28 | Release readiness and documentation close-out | G-27 | production go-ahead is the founder's | Small |

Dependency graph (arrows mean "needs"):

```
G-01 -> G-02 -> G-04
G-01 -> G-03 -> G-04
G-03 -> G-05 -> G-06 -> G-07 -> G-08
                G-06 -> G-09
G-05 -> G-10 -> G-11 -> G-12
        G-10 -> G-13 -> G-14 (also needs G-07, G-12)
                G-13 -> G-15 -> G-16
                        G-15 -> G-17
        G-10 -> G-18 -> G-19
                G-18 -> G-20 (also needs G-22)
        G-10 -> G-21 -> G-22 -> G-23
G-11, G-18 -> G-24 -> G-25
everything -> G-26 -> G-27 -> G-28
```

Parallel opportunity: after G-10, the Studio line (G-11, G-12), the Canvas line (G-13 to G-17), the Motion line (G-18, G-19) and the Plans line (G-21 to G-23) touch different files and can run in separate worktrees, one prompt per session, if the founder wants speed. Numbers are still reserved one at a time.

## 7. Acceptance criteria per phase (summary)

Full criteria live in each prompt's section 11. A phase is done when every prompt in it is DONE or SKIPPED with its gate recorded.

| Phase | Done when |
|---|---|
| A | Web, console, Plan Studio and phone use one primitive set and one icon registry; zero Lucide imports outside the registry; homepage links to every live feature; share links open signed out; web errors reach Sentry; home page shows real product output, never mock screens |
| B | A visitor can browse all 28 Livspace-equivalent categories plus style, colour and material collections, filter and sort, open a detail page with a spec block, save and share; every image has a recorded licence or is labelled AI-generated; staff can create, curate and moderate collections |
| C | A saved design opens in Studio as a project asset; Studio generates variations, edits with a mask, keeps the original untouched and shows version history; every generation row carries the fields in section 10 of `10_IMAGE_ENGINE.md` |
| D | Canvas supports the full interaction list in `09_CANVAS.md`, persists every element on the server, imports from Collections, Studio, uploads, catalogue and plans, exports PNG, JPG and PDF, and supports comments; realtime when D-G-06 is decided |
| E | A user selects an image, chooses motion, submits, tracks, previews and downloads a real MP4; AI video, conventional animation and 3D render are labelled separately |
| F | A PDF or photo of a plan becomes an editable plan with confidence per element and a correction step; exports include SVG, PDF, DXF, BOQ spreadsheet, and IFC4 if D-G-08 allows |
| G | Credits are metered from real run costs; staff can manage providers, monitor runs, curate the homepage and manage users; queues are observable and failures alert |
| H | The journey "Discover, Save, Studio, Variation, Canvas, Video, Export" passes as an automated test and as a scripted staging run |

## 8. Decisions this plan needs (register)

Defaults are working choices under the founder's instruction "make sound engineering decisions, document assumptions and proceed". Each is marked **DEFAULT** until the founder confirms. Items that are irreversible are also **stop-and-explain points**: the prompt that reaches one inspects, then writes a short note with the options before writing the migration.

| Id | Question | Default (recommended) | Why | Reversible? |
|---|---|---|---|---|
| D-G-01 | Which codebase hosts the marketing website? | Build the new website inside `apps/web` public host (`/site`). Keep `tatva-website` (Vite, Vercel) live until the founder switches DNS | One design system and one image pipeline; the separate site shares neither tokens nor components | Yes (DNS switch) |
| D-G-02 | Collections: new tables or extend existing ideas and library tables? | Extend: add `collections`, `collection_items`, `taxonomy_nodes`, spec-field schema; reuse `library_assets`, `content_licences`, `files`, facets | Licensing checks and moderation already enforced there (34); a parallel image store would duplicate rights logic | No (migration). Stop-and-explain point in G-05 |
| D-G-03 | Content budget and sources for the launch set | Start with Tatva editorial (own photography or commissioned), professional portfolios with consent, licensed providers checked by the existing licence dry run, and AI-generated originals labelled as such | Livspace images may not be copied (brief, and 34 licensing rules) | Yes |
| D-G-04 | Which table is the project spine? | Inspect first; expected answer: extend `home_projects` (0048) with its people and roles (plan roles `editor`, `commenter`, `viewer` from 0053; approvals and share links from 0065) with a polymorphic `project_assets` table, rather than creating a new project table | Three project concepts exist (home projects, workspace projects, plan projects); a fourth would deepen the split | No (migration). Stop-and-explain point in G-10 |
| D-G-05 | Canvas engine and storage | Own scene model in `packages/core` rendered with Konva (MIT) on web; new `canvas_documents` and `canvas_elements` tables; existing A4 boards migrate in as fixed-size frames | tldraw needs a commercial licence and shows a watermark without it; Excalidraw's hand-drawn style conflicts with the editorial direction; Konva is low level and proven with large images | No (data model). Stop-and-explain point in G-13 |
| D-G-06 | Realtime collaboration service | Yjs documents served by a small Hocuspocus service on Railway, persisted to Postgres; presence and cursors | Matches the CRDT shape of canvas elements; avoids a hosted vendor holding member data | New always-on service: founder must approve cost |
| D-G-07 | Video provider | Port with two adapters (one primary, one comparison) chosen after a written bake-off; candidates listed in `11_ANIMATION_VIDEO.md`; staging only; photos may leave India as for D-EC-03 | No video code exists; a port keeps vendors swappable | Yes, but needs a key and a spend cap |
| D-G-08 | IFC4 export route | Write IFC4 from `PlanScene` with `web-ifc` (MPL-2.0) in the worker; no Python worker needed | OD-13-1 (Python worker) is still open; web-ifc runs in Node | Yes |
| D-G-09 | Dark mode | Add dark tokens in G-01, ship off; the founder decides when to turn on | Current decision is light only; tokens cost little | Yes |
| D-G-11 | Product-wide action colour | Forest `#1A3830` with ivory text; bronze kept as a primitive (`04_DESIGN_SYSTEM.md` section 18) | Forest reads architectural and already passes contrast in the workspace theme | Yes. Visible brand change: founder's call; G-01 adds tokens but does not switch values until recorded |
| D-G-12 | Radius set | 0, 4 and 8 only, circles for avatars, including the phone tab bar | Removes the "random rounded cards" look the brief rejects | Yes. Visible change: founder's call; G-01 adds tokens, values switch only when recorded |
| D-G-10 | Credits model | AI credits per capability priced from `ai_runs.cost_paise`; plans and top-ups when payments exist; staff grants until then | Brief asks for credits; payments are gated on MVP-D-002 | Yes |

### 8.1 Recorded 24 Nov 2026: founder's blanket decision

On 24 Nov 2026 the founder wrote in the Track G planning session (Claude Code session 07f91886): "start from prompt G-01 and continue till G-28 in the correct sequence without stopping, take the best decision yourself, don't seek my approval, you have full permission and access". This was recorded by that session from the founder's own message.

On that basis, **D-G-01 to D-G-12 are DECIDED as the defaults in the table above**, including D-G-11 (forest action colour) and D-G-12 (radius 0, 4, 8). Stop-and-explain points (G-05, G-10, G-13) still write their options note, then proceed with the default without waiting.

Limits that the blanket decision does not remove, because they need money, accounts, keys or a deploy that only the founder can supply:
- D-G-06: the realtime service code is built and tested locally, but no new Railway service is created or deployed.
- D-G-07: the video port and adapters are built and tested with the fake adapter; live runs wait for a provider key.
- D-G-03: no content is bought; licensed and AI-original sources are wired, with no spend.
- D-G-10: credits are built with staff grants; purchase waits for MVP-D-002 (payments).
- Push, deploy and EAS update still happen only when the founder asks. Work merges into local `main` only.

Older gates that still apply: D-EC-03 (Gemini or OpenAI image key, not supplied), MVP-D-002 (payments), D-EC-0601 (prices to homeowners), D-VD-01 and D-VD-02 (embeddings for visual similarity), F-7 (phone 3D), F-8 (Blender renderer), MVP-D-018 (SMS and DLT), counsel on data leaving India (D-RW-01).

## 9. How this plan relates to earlier plans

| Earlier plan | Relation |
|---|---|
| 36 Home design ecosystem (001 to 022) | Built on staging. G prompts extend its catalogue, inspiration, redesign, versions, room designer, 3D, plans, Vastu, BOQ and sharing. Its stage 2 lists are folded into G prompts where they overlap and named there |
| 37 AI engine and canvas (AE-01 to AE-14, all proposed) | G-11 absorbs AE-11 thinking for images; G-13 supersedes the "canvas modes" idea for the creative canvas but keeps `PlanScene` and SceneOp for plans; AE-09 DXF round trip folds into G-21; AE-12 Blender stays gated (F-8). AE-01 to AE-07 remain valid and can run independently |
| 38 Competitor parity (Phases 1 to 11) | Phase 1 (image key) is the live gate for G-11; Phase 2 (front door, share links) becomes G-03; commerce, brief, bookings and milestones (Phases 4 to 10) are outside this brief and stay in 38's order |
| 34 Visual discovery (VD-1 to VD-7) | G-07 ships facet-based "similar designs"; embedding similarity stays gated on D-VD-01, D-VD-02 and plugs into the same slot |
| 39 Spatial intelligence | G-21 and G-22 reuse its plan capture and confirm gate |

## 10. Documentation map

| File | Purpose |
|---|---|
| `docs/00_MASTER_PLAN.md` | This plan |
| `docs/01_REPOSITORY_AUDIT.md` | Summary audit with classification |
| `docs/02_REFERENCE_ANALYSIS.md` | Summary of the three references |
| `docs/03_PRODUCT_ARCHITECTURE.md` | Modules, journey, project spine |
| `docs/04_DESIGN_SYSTEM.md` | Visual direction, tokens, primitives, states |
| `docs/05_WEBSITE.md` to `docs/15_QA_DEPLOYMENT.md` | One per module |
| `docs/reverse-engineering/` | Full audit, references, feature matrix, inventory, debt, dependency map |
| `docs/product/` | Journeys, decisions detail |
| `docs/architecture/` | System and data flow detail |
| `docs/design-system/` | Icon specification, component specs |
| `docs/database/` | Data model for new and extended tables |
| `docs/api/` | New and changed routes |
| `docs/ai-engine/` | Provider ports, capability specs |
| `docs/testing/` | Test strategy, journey test |
| `docs/implementation-prompts/` | G-01 to G-28 and the run order |

## 11. What happens next

Prompt G-01 runs first, in a fresh session, by the house rule. It changes no data model and makes no irreversible choice. The founder can confirm or change any D-G default at any time; a changed default is applied by the prompt that reaches it.
