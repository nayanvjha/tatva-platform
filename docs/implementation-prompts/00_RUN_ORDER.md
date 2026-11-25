# Track G run order and status

Written 24 Nov 2026 for Track G (`docs/00_MASTER_PLAN.md`). Planning only: no code changed by this file. This is the one place where the state of every G prompt is kept.

## 1. How to use

0. **Change on 25 Nov 2026 (founder, typed in the G-04 session):** "run all the prompts here in this single session, do not just start a new session". From G-04 to G-28 every prompt runs one after another in that one session, still one branch per prompt, each merged into local `main` before the next starts. Rule 1 below no longer applies to Track G.
1. **One prompt per fresh session.** Open a new Claude session in the prompt's worktree (`/Volumes/Crucial/Tatva/.wt-g-nn`, branch `track-g/g-nn-<slug>`), paste or point at the prompt file `docs/implementation-prompts/G-nn-*.md`, and run only that prompt.
2. **Order.** Run in the order of the table below unless the master plan section 6 marks a line as parallel (after G-10, the Studio, Canvas, Motion and Plans lines touch different files and may run in separate worktrees, still one prompt per session). Do not start a prompt until every prompt in its "Depends on" column is DONE, or SKIPPED with its blocker written here.
3. **Read first.** Every prompt names its docs. All prompts also obey the rules in `docs/00_MASTER_PLAN.md` section 3 and the house rules in `/Volumes/Crucial/Tatva/CLAUDE.md`.
4. **Gates.** A prompt whose gate is a founder decision that is not recorded (section 4 below, and master plan section 8) is **skipped and listed**, not built. A prompt with a gated sub-part builds the rest and lists the part in the Record column. Defaults marked DEFAULT in the master plan apply unless the founder changes them; stop-and-explain points still need the short options note before the irreversible step.
5. **Numbers.** Take migration, seed and contracts numbers at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`, never from a prompt. Record them there when taken.
6. **Checks.** Only one `pnpm check` at a time across all worktrees. Run the package-scoped commands each prompt names. Record any suite that cannot run (for example while local SeaweedFS is broken, TD-70).
7. **Phone.** Phone checks happen on the founder's iPhone (TestFlight) and the low-end Android phone, never on a laptop simulator. Each phone-facing prompt carries a walk script.
8. **Report.** Every prompt ends with the technical report, then "What happened, in plain words" with the headings in `/Volumes/Crucial/Tatva/CLAUDE.md`. Then update the row below.
9. **Merge into local `main` only.** Never push without the founder's explicit go-ahead in chat: staging deploys automatically from GitHub `main` once CI passes, so a push is a staging deploy (`docs/15_QA_DEPLOYMENT.md` section 2). No EAS build or update unless the founder asks.

Status words: **NOT STARTED**, **IN PROGRESS**, **DONE** (acceptance passed), **DONE WITH GAPS** (acceptance passed except listed items), **SKIPPED** (gate not recorded; reason in Record), **BLOCKED** (reason in Record).

## 2. Status table

| Prompt | Title | Status | Depends on | Gate | Record |
|---|---|---|---|---|---|
| G-01 | Design system foundation: tokens, grid, primitives | DONE WITH GAPS | none | none | 24 Nov 2026, merged into local main in `0efaa843`. Generated token CSS with `--check`; grid, ratio, display, motion and radius tokens; dark set built and off (`features.dark_theme`, seed 065, contracts 0.136.0); one contrast-pairs test for three themes; `@tatva/ui-web` with IconButton, Tooltip, Menu and ContextMenu, Popover, Sheet, ImageFrame, SegmentedControl, Text; Plan Studio Modal, ContextMenu, UndoToast on the kit; token lint 155 to 19. D-G-11 and D-G-12 (decided, section 8.1) switched in the kit only. Gaps: SimpleMenu not moved (D-BF-0620); db seed-count test not run (Docker off); 6 Plan Studio Playwright failures are pre-existing on main. Record: `docs/design-system/G-01-RECORD.md` |
| G-02 | Tatva icon system and brand marks | DONE WITH GAPS | G-01 | none | 24 Nov 2026, merged into local main in `1922f9ed`. `@tatva/icons`: 184 typed names shared by web and phone, `Icon` per platform, SVGO build with `--check`, automated grid checklist, review sheet; all 283 Lucide-importing files (92 web, 171 phone, 11 ui-web, plus tests) moved to `<Icon name>`, zero Lucide imports outside `packages/icons/src/legacy` (lint rules `tatva-icons/no-lucide`, `no-raw-svg`); six duplicate meanings merged; 41 Tatva drawings pass (navigation, status, canvas and plan tools, 8 filled), 143 names still legacy; wordmark and symbol as SVG on web and phone; kit and phone dev-kit icon galleries; tab bar fills when selected. No numbers taken. Gaps: phase 3 (remove Lucide) waits for 143 drawings; brand SVGs are traced from PNG (no vector master); founder phone walk (acceptance 6) not done; web token lint has 2 pre-existing problems and copy-lint 5 pre-existing em dashes (both fail on main). Record: `docs/design-system/G-02-RECORD.md` |
| G-03 | Front door: navigation, share links, web errors, images | DONE WITH GAPS | G-01 | none | 24 Nov 2026, merged into local main in `9c60aefa`. Live share check first: plan and room links already worked; design shares had no web page (now `/shared/design/[token]`); dead links now answer 404 "This link is private or has expired."; `Referrer-Policy: no-referrer` on share paths. NTF-82 site visit opens with `plan_app_viewer` off. Live-only header, footer, menu sheet, interim six-choice home, `/professionals` list. Member shell behind `features.web_member_shell` (seed 066, off) and `WEB_MEMBER_SIGNIN`. One sign-in (supplier kept: own consent words), one gate helper. Error boundaries and web Sentry (`@sentry/nextjs` 10.75.3, scrubbed, inert: **Sentry wired, no DSN yet: founder to supply**). `SiteImage`; robots drop `/discover`. Contracts 0.137.0. Gaps: no segment `loading.tsx` (it turns 404s into 200); `<img>` 29 to 28 (rest are private or signed images, listed); founder phone walk not done; db test 'TB-2 seed 020' and web copy-lint (5 em dashes) fail on main already. 38 Phase 2 left: phone "Find products" chooser flag, app sample walls. Record: `docs/design-system/G-03-RECORD.md` |
| G-04 | Website: editorial home, product pages, pricing, onboarding | DONE WITH GAPS | G-01, G-02, G-03 | D-G-01 (DECIDED default, 8.1) | 25 Nov 2026, merged into local main in `d76b7b39`. Seed 067 (`features.site_editorial` off; on in local and staging), contracts 0.138.0, no migration. Editorial home, `/product`, `/studio`, `/ai`, `/pricing` (stored limit from new public `GET /app/limits`, no price), `/search` (noindex, follow), `/welcome` onboarding on the existing routes with the cookie, `/professionals` landing; sitemap kinds `pages` and `guides`; robots aligned to real routes; four `site_*` events; capture script and image-source check. Web vitals for `/` met (LCP 1364 ms, CLS 0.002 at 360 px). Gaps: showcase consent options note chose G-25 (scene, before and after, Studio demo absent); captures not taken (needs a staging staff test session); collections strip G-07; `/canvas` waits for G-13; professional web onboarding ends at the role; pricing says the stored period (5 every 7 days), not "daily"; one existing project page misses LCP at 1280 px; founder phone walk not done. Pre-existing failures unchanged: db 'TB-2 seed 020', web copy-lint 5 em dashes. Record: `docs/design-system/G-04-RECORD.md` |
| G-05 | Collections data model and taxonomy | DONE WITH GAPS | G-03 | D-G-02 (DECIDED default, 8.1; options note written first) | 25 Nov 2026, merged into local main in `ff05a66e`. Options note before the migration: extend, both item references, one rights rule (reads go through the Studio design and `library_designs_eligible`, so J-35 hides items). Migration 0071 (five tables, write guard trigger, read view, `studio_search_text` v2, collection covers kept by the J-15 guard), seed 068 (96 draft nodes, 234 spec fields, synonyms, settings, `features.design_collections` off), contracts 0.139.0. Public reads `GET /taxonomy/nodes`, `/collections`, `/collections/:slug`, `/collections/:slug/items`, `/collections/items/:id`: filters (child node, style, colour, material, room size, BHK, type, real projects only, hide AI), sorts (recommended, newest, most saved in 30 days), signed cursors, cached facet counts, `404 FEATURE_OFF`. Gaps: forward migration on a copy of real local data not possible (only `tatva_dev`, an older schema); 3 style and 1 colour node have nothing to bridge to; facets empty until G-06 makes nodes live. Pre-existing failures: db 'TB-2 seed 020'; worker deletion diff `spatial_captures.updated_by_user_id` (SI-003). Record: `docs/collections/G-05-RECORD.md` |
| G-06 | Collections admin, ingestion and moderation | DONE WITH GAPS | G-05 | D-EC-05 content sources for real imports | 25 Nov 2026, merged into local main in `6e07837b`. Seed 069 (`features.design_collections_admin` off, `collections.expiry_warning_days`), contracts 0.140.0, no migration (tagging queue is a query). 18 staff routes with an audit row and reason on every write (nodes with thin-page go-live and retire with replacement, spec fields, collections with version check, schedule, publish, unpublish, items with the licence guard, confirm of AI-read values, reorder), J-49 `collections-schedule` (every 15 min), console Collections group (6 pages, keyboard and typed-position reorder). No licensed provider on file: imports stay FixtureProvider and staff upload; tag suggestions not set up (`ai.tagging` off). Gaps: no drag reorder; no card preview until G-07; spec values edited through the API, console offers confirm and pin only. Pre-existing: web copy-lint 5 em dashes. Record: `docs/collections/G-06-RECORD.md` |
| G-07 | Collections discovery on the web | DONE WITH GAPS | G-05, G-06, G-01, G-02 | none | 25 Nov 2026, merged into local main in `48e31aef`. Stop-and-explain note first (`idea_views` cannot count visitors or library designs): migration 0072 `design_views` (J-10 covered), seed 070 (trending threshold, home minimums), contracts 0.141.0. API: collections home (sections only at their minimum), views, save to board (idempotent), numbered pages, sitemap kinds `collections` and `designs`. Worker J-54 trending (hourly, nothing below threshold). Web: `/collections`, family, node, child, `/collections/c/[slug]`, `/designs/[id]/[slug]` with card, query-string filters, numbered pages, spec block, save, share, similar, JSON-LD; Collections nav and G-04 home strip. Gaps: Open in Studio and Create variation absent (G-12); Featured absent (G-25); every node is draft on staging so sections are absent until staff publish; Show more is a next-page link; no guide routes. Pre-existing: web copy-lint, db TB-2 seed 020, worker deletion diff `spatial_captures`. Record: `docs/collections/G-07-RECORD.md` |
| G-08 | Collections on the phone | PARTIAL | G-07 | none | 25 Nov 2026, merged into local main in `180a16d8`. Seed 071 (`features.design_collections_app` off), contracts 0.142.0 (flag, card `portfolio_image_id`, `COL` screen ids), no migration. Ideas tab Collections segment; collections home, family, node with child chips and filter sheet, named collections, design detail (pinch zoom, spec block with Estimated, Save via board sheet, Share, similar); deep links mirror the web; first page cached 24 hours offline. Collections sits beside the Studio feed (nothing replaced). Phone jest 2472 passed. PARTIAL: founder phone walk pending (needs a build). Gaps: no pull to refresh; no home-tour counts; no linked products; universal links not configured. Record: `docs/collections/G-08-RECORD.md` |
| G-09 | Launch content set: licensed and original collections | PARTIAL | G-06 | D-G-03; image key for AI originals | 25 Nov 2026, merged into local main in `0bc5c58b`. No numbers taken. Agent rows done: `docs/content/LAUNCH_CONTENT_PLAN.md` (all 96 nodes, targets, sources, shot lists, spec fields), `SOURCE_REGISTER.md`, three forms marked Draft for counsel review, `scripts/content/launch-check.mjs` and `collections-rights.e2e.test.ts` (3 passed). Licence dry runs SKIPPED (no Pixabay or Openverse key). AI originals not made: image key not supplied (D-EC-03); no rule 7 decision row yet. No node is live (0 of 96 meet the 12-item target). People rows pending: founder budget (D-G-03), photographer, property releases, licences, professional opt-ins. Staging not read (needs the founder's ask). Record: `docs/content/G-09-RECORD.md` |
| G-10 | Project spine and shared asset library | NOT STARTED | G-05 | D-G-04 (default applies; stop-and-explain) | |
| G-11 | Image engine completion | NOT STARTED | G-10 | D-EC-03 image key for live runs | |
| G-12 | Studio workspace upgrade (web, then phone) | NOT STARTED | G-10, G-11 | none | |
| G-13 | Creative Canvas engine (web) | NOT STARTED | G-10, G-01 | D-G-05 (default applies; stop-and-explain) | |
| G-14 | Canvas interior tools and asset import | NOT STARTED | G-13, G-07, G-12 | none | |
| G-15 | Canvas export, comments, versions, permissions | NOT STARTED | G-13 | none | |
| G-16 | Realtime collaboration | NOT STARTED | G-15 | D-G-06 (new always-on service and cost) | |
| G-17 | Canvas on the phone | NOT STARTED | G-15 | none | |
| G-18 | Video engine foundation (image-to-video) | NOT STARTED | G-10 | D-G-07 for live runs | |
| G-19 | Conventional animations: pan, zoom, before/after, day to night | NOT STARTED | G-18 | none (no AI) | |
| G-20 | 3D camera-path walkthrough rendering | NOT STARTED | G-18, G-22 | none for browser capture; F-8 for Blender | |
| G-21 | Floor-plan input: PDF, image, sketch, DXF, with confidence | NOT STARTED | G-10 | AI key (Claude present) for the AI reading part | |
| G-22 | Plan editor and 3D gaps | NOT STARTED | G-21 | F-7 for phone 3D | |
| G-23 | Professional exports: IFC4, SVG, PDF, DXF, BOQ spreadsheet | NOT STARTED | G-22 | D-G-08 (IFC route) | |
| G-24 | Credits, plans and usage metering | NOT STARTED | G-11, G-18 | MVP-D-002 for the payment part | |
| G-25 | Admin workspace | NOT STARTED | G-06, G-11, G-24 | none | |
| G-26 | Platform hardening | NOT STARTED | all built so far | none | |
| G-27 | End-to-end journey tests | NOT STARTED | G-26 | none | |
| G-28 | Release readiness and documentation close-out | NOT STARTED | G-27 | production go-ahead is the founder's | |

Prompt files: `docs/implementation-prompts/G-nn-<SLUG>.md` for G-01 to G-28, plus this file and `00_PROMPT_TEMPLATE.md`. A row without a file is not runnable until its file exists.

## 3. Skipped and listed parts

Add one line per skipped prompt or skipped sub-part: prompt, part, gate, date, what unblocks it.

| Prompt | Part skipped | Gate | Date | Unblocked by |
|---|---|---|---|---|
| G-01 | `SimpleMenu` onto the kit | D-BF-0620 (it is a sheet, not a menu) | 24 Nov 2026 | A bottom-sheet mode on kit `Sheet` (G-22) |
| G-02 | Phase 3: remove `lucide-react` and `lucide-react-native` | 143 names have no passing Tatva drawing | 24 Nov 2026 | Drawings for the remaining names (designer or later prompts) |
| G-03 | Segment `loading.tsx` on the public host | Next streams 200 before `notFound()`, breaking 404s for dead share links and removed profiles | 24 Nov 2026 | Per-page Suspense below the data read, or a Next change |
| G-03 | Web Sentry live reporting | No `SENTRY_DSN` for staging | 24 Nov 2026 | Founder supplies a DSN |
| G-03 | 38 Phase 2: phone "Find products" chooser flag, app sample walls | Out of G-03 scope | 24 Nov 2026 | A later phone prompt |

## 4. Decision register summary

The full register, with defaults, reasons and reversibility, is `docs/00_MASTER_PLAN.md` section 8. This table only shows where each decision bites.

| Id | Topic | Default state | Prompts affected |
|---|---|---|---|
| D-G-01 | Website host | DEFAULT: `apps/web` public host | G-04 |
| D-G-02 | Collections tables | DEFAULT: extend; stop-and-explain | G-05 |
| D-G-03 | Content budget and sources | DEFAULT | G-09 |
| D-G-04 | Project spine table | DEFAULT: extend `home_projects`; stop-and-explain | G-10 |
| D-G-05 | Canvas engine and storage | DEFAULT: own model plus Konva; stop-and-explain | G-13 to G-17 |
| D-G-06 | Realtime service | Needs founder approval of cost (new always-on service) | G-16 |
| D-G-07 | Video provider, key, spend cap, data leaving India | Needs bake-off and founder choice | G-18 live runs, G-24 video prices |
| D-G-08 | IFC4 route | DEFAULT: `web-ifc` in the worker | G-23 |
| D-G-09 | Dark mode | DEFAULT: tokens shipped off | G-01 |
| D-G-10 | Credits model | DEFAULT: credits from `ai_runs.cost_paise`; staff grants until payments | G-24, G-25 |

Older gates still in force (master plan section 8): D-EC-03 (image key), MVP-D-002 (payments), D-EC-0601 (prices to homeowners), D-VD-01 and D-VD-02 (embeddings), F-7 (phone 3D), F-8 (Blender), MVP-D-018 (SMS and DLT), D-RW-01 (counsel on data leaving India).

When the founder records or changes a decision, write the date and outcome in the master plan section 8 row, then update the "Default state" cell here.
