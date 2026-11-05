# Development phases

Source of truth: `TATVA-DOCS/15-SOLO-EXECUTION/TATVA_DEVELOPMENT_SPECIFICATION_v1.1.md` (native edition, 1 October 2026), which follows `TATVA_MVP_SRS_v1.0` as amended by founder decisions MVP-D-111 to MVP-D-113. This file is the working summary kept next to the code; when they disagree, the specification wins.

## Clients

| Client | Built with | Who uses it |
|---|---|---|
| Native app (Android, iOS) | Expo, expo-router (`apps/mobile`) | Homeowners and professionals (MVP-D-111). No member web app, no PWA |
| Web host, public surface | Next.js (`apps/web`, `/site`) | Guests and search engines: verified profile pages only (MVP-D-112), from P8 |
| Web host, admin surface | Next.js (`apps/web`, `/console`) | Tatva staff with TOTP (from P3) |
| API | NestJS modular monolith (`apps/api`) | All clients: `/api/v1`, staff realm `/api/v1/admin` |
| Worker | BullMQ on Valkey (`apps/worker`) | Scheduled and queued jobs |

## Phases (about 55 developer-days, launch week 11)

| Phase | Objective | Days | State |
|---|---|---|---|
| P0 Freeze | Founder sign-offs, store enrolment, DLT, counsel, domains | 0 | Founder actions, outside the code |
| P1 Foundation | Deployable, secure, observable empty system with all clients building | 10 | Code foundation done; staging runs on Railway, not AWS (D-RW-01, D-RW-12). Production, real SMS (DLT) and the stores are open: see `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/report/11-LAUNCH-GAP.md` |
| P2 Design system | Native kit and small web kit with every state | 3.5 | Built and design-aligned; code and tests on `main`; on Railway staging since 24 Oct 2026 (D-RW-12). Not yet confirmed on a phone (TA-1) |
| P3 Identity and access | OTP, bearer sessions, consent, roles, deletion, staff TOTP, force update | 5.5 | Built and design-aligned; code and tests on `main`; on Railway staging since 24 Oct 2026 (D-RW-12). Not yet confirmed on a phone (TA-1) |
| P4 Taxonomy and profiles | Categories, localities, professional onboarding and profile | 3 | Built and design-aligned; code and tests on `main`; on Railway staging since 24 Oct 2026 (D-RW-12). Not yet confirmed on a phone (TA-1) |
| P5 Media | Picker, camera, presigned uploads, re-encode, moderation | 2.5 | Built and design-aligned; code and tests on `main`; on Railway staging since 24 Oct 2026 (D-RW-12). Not yet confirmed on a phone (TA-1) |
| P6 Portfolio | Projects and images | 2.5 | **Ready for phone test (16 Oct 2026):** Part 1 phases 1.0 to 1.8 built; staging deployed; simulator walks done (see phase-06-implementation.md); staff step on staging and the iPhone run wait for the founder |
| P7 Verification | Member and admin verification | 5 | **Ready for phone test (17 Oct 2026):** Part 2 phases 2.0 to 2.8 built; staging api, worker and web deployed with migration 0008 and the verification keys; Maestro verification submit green; staff verify, request more, reject, revoke and reinstate walked locally (see phase-07-implementation.md); the staging staff walk and the iPhone run wait for the founder |
| P8 Discovery and public web | Native discovery, public profile pages, app links | 4.5 | **Built 22 Oct 2026, on staging 24 Oct 2026 (rebuilt staging, D-RW-12), ready for phone test:** Part 3 phases 3.0 to 3.10 on `main` (pushed); H-10, H-30 to H-34, WEB-PROFILE and the project page, robots and sitemaps; verified-only sweep, load at 10,000 profiles (p95 266 ms list, 407 ms search at 20 clients), Maestro journeys and Playwright green locally; staging waits for the founder's `railway login` (D-P8-128), then ready for phone test; app links BLOCKED on the Apple, Android and domain identities (see phase-08-implementation.md) |
| P9 Enquiry and messaging | Conversations, text messages | 3 | **Built 25 Oct 2026, on staging 25 Oct 2026, ready for phone test:** Part 4 phases 4.0 to 4.9 on `main` (pushed, `4e51768`); M-03, M-01, M-02, P-10 enquiry block, H-11 conversations, tab badge; migration 0010 applied on staging; TestFlight build 4; `PART-4-TEST-SCRIPT.md` with `scripts/staging-act.mjs` as the second phone (see phase-09-implementation.md) |
| P10 Safety | Block and report | 1.5 | **Built 25 Oct 2026, on staging 25 Oct 2026, ready for phone test:** Part 5 phases 5.0 to 5.8 on `main` (pushed, `5716c7b`); migration 0011 (blocks, reports, moderation actions) applied on staging; blocks both ways everywhere, reports with the three-reporter hold, A-22 from M-02, H-32, H-34 and the viewer, A-09 Blocked people; TestFlight build 5; `PART-5-TEST-SCRIPT.md` (see phase-10-implementation.md) |
| P11 Notifications | Expo push and in-app | 1.5 | On staging 27 Oct 2026 (`80964c0`); app builds wait for founder steps (see `phase-11-implementation.md`) |
| P12 Call link in chat | Allowlisted call links | 0.5 | **Built 25 Oct 2026, on staging, ready for phone test:** Meet and Zoom call links from the professional, the card on both sides with Join, Copy and Edit, the allowlist with its bypass suite (built with Part 4, see phase-09-implementation.md) |
| P13 Follow and Updates | After launch (MVP-D-119) | 0 | Deferred |
| P14 Admin operations | Suspend, reports, holds, maintenance toggle | 2 | Built; on staging, ready for founder test (29 Oct 2026) |
| P15 Analytics | Server events, `screen_viewed` | 0.5 | Built; on staging, ready for founder test (29 Oct 2026) |
| P16 QA and hardening | Device matrix, Maestro, security, load, restore | 5 | Planned as Track A Parts TA-3 (test system), TA-4 (security and privacy), TA-5 (accessibility and devices), TA-6 (reliability) in `30-DIAGNOSIS-AND-TRACKS/report/05-TRACK-A-APP.md` |
| P17 Stores and launch | Listings, review, staged rollout | 4.5 | Planned as Track A Parts TA-7 (SMS, app links, stores) and TA-8 (launch operations) |
| MB-3 Moodboard core (Amendment A) | Private boards, save from H-34, palette, share into one conversation, read-only shared view; behind `features.boards` | 3 | Merged into `main` (27 Oct 2026, `53b38aa`) and closed out by A2 and A3 (Parts 9 and 10); on staging |
| MB-4 Ideas feed (Amendment A) | Ideas feed C-01 in the Canvas tab, idea detail C-02, P-14 Ideas tagging; one `ideas` view holds eligibility; behind `features.canvas` | 4 | Merged into `main` (27 Oct 2026, `53b38aa`) and closed out by A2 and A3 (Parts 9 and 10); on staging |
| MB-5 Search and related (Amendment A) | `POST /ideas/search` (dictionary chips plus trigram text), `GET /ideas/{id}/related` (four tiers), C-03 search and filters, search results on C-01, related rail on C-02; evaluation set and rating round scripts | 2 | Merged into `main` (27 Oct 2026, `53b38aa`) and closed out by A2 and A3 (Parts 9 and 10); on staging |
| MB-6 Content operations (Amendment A) | Styles publish and retire, Ideas exclusion, duplicate hints in image review, rights records and the completeness hold, removal requests with clocks and purge, board reports, staff tag removal; licensed ingestion designed and dry-run only (OD-01 option B) | 2 | Merged into `main` (27 Oct 2026, `53b38aa`) and closed out by A2 and A3 (Parts 9 and 10); on staging |
| MB-7 Preferences and relevance (Amendment A) | Up to 3 rooms and 3 styles on the homeowner profile as a soft filter on Ideas (same published order, page-1 widening, "Because you chose" and Show everything), first-open picker, Account row, counts-only Canvas and Boards analytics with a privacy scan, saved M-01 to M-11 SQL, rating round 2 sheets (PENDING raters) | 2 | Merged into `main` (27 Oct 2026, `53b38aa`) and closed out by A2 and A3 (Parts 9 and 10); on staging |
| A1 Home hub and navigation (Amendment A, Part 8) | Bars per role, professional avatar leading with the verification chip, `GET /home/continue` and H-11 rows (conversations, boards, AI designs), the Design with AI band, P-10 boards block, A-09 AI rows, `/ai/designs/{id}`; deferred Shop, cart, orders and AI drafts to A5 to A10 | 3 (estimate) | Built; on staging, sent to the phones by EAS Update, ready for founder test (29 Oct 2026; `docs/phase-a1-implementation.md`) |
| A2 Canvas and Ideas (Amendment A, Part 9) | Close-out of MB-3 to MB-7: the eligibility sweep gains unscanned, blocked, deleted, Tatva-owned and AI files; guest limits on detail and related; `ideas_filter_applied`, `ideas_end_reached` and the `enquiry_created` origin (contracts 0.36.0); C-01 to C-04 brought to the 84 Canvas frames or recorded decisions; guest save and board prompts; M-03 drafts from an idea | 4 (estimate) | Built; on staging, sent to the phones by EAS Update, ready for founder test (30 Oct 2026; `docs/phase-a2-implementation.md`) |
| A3 Moodboards (Amendment A, Part 10) | Close-out of MB-3: `GET /boards/limits`, `board_share_revoked` and `board_item_removed` (contracts 0.37.0), board reports proved end to end; B-01 to B-06 and the board card brought to the 111 board frames or recorded decisions; Report board for recipients; limits before a refusal on B-01, B-02 and C-04 | 4 (estimate) | Built; on staging (`8822cc6`), sent to the phones by EAS Update `e4f10c0b`, ready for founder test (31 Oct 2026; `docs/phase-a3-implementation.md`) |
| A4 Board editor and present (Amendment A, Part 11) | Migration 0024 (`board_canvases`, `board_exports`), contracts 0.38.0, the canvas maths in `@tatva/core`, canvas, copy, recipient and export routes; J-25 board PDF in the worker; B-04 canvas editor (gestures, toolbars, autosave with offline and conflict, list view) and B-07 present with PDF export; entry points on B-01, B-02, B-03, B-06; app 0.3.0 with gesture handler, haptics and sharing | 7.5 (estimate) | Built; pushed `99f4617`; new TestFlight build and APK at 0.3.0 (`docs/phase-a4-implementation.md`) |
| Design Studio Phase 1 (Track C, TC-1) | Studio entry on both Canvas layouts, ST-01 feed, ST-02 design detail behind `features.studio` | 3.5 | On `main` (`bc2c476`) and staging (`ce0fb4e`), switch on for staging only; EAS update `f10a1dfb`; founder walk pending (`docs/track-c-part-1-implementation.md`) |
| AI design slice (Track B, TB-1) | Room designs preview: `@tatva/design` engine, room projects, plan editor, Adapt to my room, behind `features.design_studio` | 3.5 | On `main` (`1f5628f`) and staging, switch on for staging only; EAS update `7789708f`; measurement state fixed (D-TB-03); founder walk pending (`docs/track-b-part-1-implementation.md`) |
| Room analysis on the fake adapter (Track B, TB-2) | AI-01 card, AI-02 room photo with intake checks, AI-03 room reading with corrections; `POST /ai/room-photos`, `POST` and `PATCH /ai/room-analysis`; no-measurement hook; 18-field specs for four capabilities; behind `features.ai` and `ai.capabilities.room_analysis` | 4 (estimate) | On `main` (`786c268`, seed 020, contracts 0.41.0, no migration) and staging; test AI switched on for staging only (D-TB-17, `b6e069e`); smoke passed (`dab3e0b`); EAS update `f55a7182`; ready for founder walk (`docs/track-b-part-2-implementation.md`, `WALK-TB2.md`) |
| Design brief, AI moodboard and sharing a brief (Track B, TB-3) | AI-05 five-question brief (no budget) with versions and a lock after send; the `brief` card in M-02, safe for older apps (`x-tatva-message-kinds`); AI-06 moodboard of colours, materials and furniture words with swap and save as a Made with AI board; routes `POST`/`PATCH /ai/briefs`, `POST /ai/moodboards` with swap and save, `POST /ai/runs/{id}/share` live for briefs; migrations 0027 and 0029, seed 021 | 5 (estimate) | On `main` (`99275f2`, contracts 0.43.0) and staging; test AI for the two capabilities on for staging only; smoke passed (`0fdcdea`); EAS update `7124339d`; ready for founder walk (`docs/track-b-part-3-implementation.md`, `WALK-TB3.md`) |
| Boards and AI (Track B, TB-6) | Own boards as AI context (brief board step, moodboard from a board on B-02), boards shared with you refused as context, the Made with AI mark on B-02 and B-06, a related ideas rail on AI-03 and AI-06; no migration or seed | 2.5 (estimate) | On `main` (`d9a56ed`, contracts 0.45.0) and staging; smoke passed; EAS update `ea62ceb6`; ready for founder walk (`docs/track-b-part-6-implementation.md`, `WALK-TB6.md`) |
| One feed, curation and Studio search (Track C, TC-2) | One Canvas feed where curated designs replace their idea tile, Studio category chips, ST-03 Studio search, ST-02 facts sheet and "Message", offline first pages, staff curation console (designs, Add from Ideas, categories); `GET /canvas/feed`, `POST /studio/search`, eleven `/admin/studio/` routes; enquiry origin `studio_design` | 3 (estimate) | On `main` (`373a2ac`, migration 0028, contracts 0.42.0, no seed) and staging (`fa71e49`); smoke passed; EAS update `73d86913`; ready for founder walk (`docs/track-c-part-2-implementation.md`, `WALK-TC2.md`) |

## Status since 2 Nov 2026

The 2 Nov 2026 diagnosis (`TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/report/00-SUMMARY.md`) splits the remaining work into three tracks: A, the core app (`05-TRACK-A-APP.md`); B, AI (`06-TRACK-B-AI.md`); C, the community (`07-TRACK-C-COMMUNITY.md`). Parts 1 to 11 are built and on staging; none is confirmed on a phone yet. Track A Part 1 (TA-1, phone-confirm and fix, `docs/track-a-part-1-implementation.md`) is in progress. The branches `design-studio` and `ai-design-slice` are not merged; their numbers are reserved in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md` (D-TA-07).

## Order inside the first two weeks (historical) (spec §17)

1. Day 1: repository, tooling, CI (done locally; push to GitHub pending the founder's GitHub organisation).
2. Day 2: Terraform staging (blocked: AWS account owner and domains).
3. Day 3: API and database foundation, batch M1 (done).
4. Day 4: Expo app foundation, EAS profiles (done locally; EAS cloud builds blocked on the EAS project and store accounts).
5. Day 5: web host, worker, CI/CD (web and worker done; deploy pipeline blocked with Terraform).
6. Days 6 to 10: the first vertical slice (P3 core, thin P4, P7, P8): OTP sign-in to a verified public profile.

## Rules that apply to every phase

- A screen is built in the same phase as its API and data, never against mocks.
- Every route declares an access policy; the route-coverage test fails CI otherwise.
- Tables of cut features are not migrated. One migration batch per phase.
- Tokens only in UI code; status is colour plus icon plus label.
- Nothing is called implemented unless UI, API, data, validation, security, tests and error states are connected.
