# G-03 record: front door (navigation, share links, web errors, images)

Date: 24 Nov 2026. Branch `claude/track-g-03-front-door-018d78`, cut from `main` `adcc2a94`.
Prompt: `docs/implementation-prompts/G-03-FRONT-DOOR.md`. Numbers taken: seed **066**, contracts **0.137.0**; no migration.

## 1. Live share-link check BEFORE any change (task 1)

Real API (`apps/api/test/share-links-live.test.ts`, run with `SHARE_LINKS_LIVE=<file>`: the real AppModule on a fresh migrated database), web `next dev` from this worktree at `adcc2a94`, a signed-out browser. One share of each kind made through the real routes; every token was 43 characters, mixed case, with `-` or `_`.

| Kind | Address | Before | After |
|---|---|---|---|
| Plan | `/studio/plan/shared/<token>` | 200, plan shown ("Shared home", version 1, checks). Not broken: the ARD 04A prefix already kept the case | 200, shown; dead link 404 |
| Room redesign | `/shared/room/<token>` | 200, design shown ("Main bedroom", version 2, Made with AI, before and after). Not broken | 200, shown; dead link 404 |
| Design project | none | **Broken**: the API had `GET /design/shared/:token` but the web had no page; `/shared/design/<token>` answered 301 to a lower-cased token, then 404. The phone only made `tatva://design/shared/<token>` | New page `/shared/design/[token]`: 200, title, size, top-view drawing, item list |
| Any dead link | | 200 page with the words drawn in the browser | **404** with "This link is private or has expired." (never 403) |

Staging was not checked (no deploy asked for).

## 2. What was built

- **Share links:** `/shared/design/` added to `TOKEN_PATH_PREFIXES`; new server-rendered design share page with a top-view drawing (`DesignPlanDrawing`, RAW_SVG_EXEMPT); room and plan pages ask the API on the server first so a revoked, expired, unknown or malformed link answers HTTP 404 (`share-check.ts`, `ShareGone`); `Referrer-Policy: no-referrer` header from the proxy on every share path; `share_link_opened` event (kind and result, never the token).
- **Site visit (phone):** `plansRouteDecision` lets `plans/visit/[visitId]` (NTF-82) open with `plan_app_viewer` off for a signed-in member; signed out still goes home; the viewer stays behind its switch.
- **Navigation:** `SiteHeader` (wordmark, live links only, Sign in where web sign-in is on, one primary "Start designing"; below 768 px wordmark, product search icon when search is on, menu `Sheet`), `SiteFooter` (live product links, Help, legal via `WEBSITE_URL`, city, store links only when both store URLs exist). Live means `GET /app/features` plus this server's `PLAN_STUDIO` and `WEB_MEMBER_SIGNIN` (`site-features.ts`); a failure to read the flags reads every flagged feature as off. `site_nav_clicked` event.
- **Home:** the one-sentence page became "What would you like to design today?" with the live choices of spec 002 section 3.1. "Design a room from scratch" is phone-only, so it is absent on the web.
- **Professionals list:** `/professionals` (new) from the public `GET /professionals`, so the "Professionals" link and "Find a professional" lead to a working page.
- **Member shell (flag `web_member_shell`, seed 066 off, plus `WEB_MEMBER_SIGNIN`):** rail with labels at 1024 px and up, icon rail 768 to 1023 px, bottom bar below 768 px; `/home`, `/projects` (existing `ProjectsPage`), `/projects/[id]` (`GET /home-projects/{id}`), `/library` (empty state until G-10), `/notifications` (`GET /notifications`), `/account` (sessions; `/studio/plan/account` redirects here when the shell is on). Signed out: `/sign-in?next=`. Switched off: 404 "not available". Full-screen tools keep their layouts.
- **One sign-in:** `/studio/plan/sign-in` redirects to `/sign-in?next=` with the same Plan Studio return rule; Plan Studio sign-in links point at `/sign-in`. **Supplier sign-in kept**: it shows its own supplier consent wording (`C.signInConsent`) and a supplier-only return rule (`supplierNext`), so it was not folded in.
- **One gate helper:** `memberSignInOn` in `web-features.ts` replaces `aiPagesEnabled`, `supplierPagesEnabled` and the inline checks (29 files) (TD-36 part).
- **Errors:** `app/global-error.tsx`, `site/error.tsx`, `console/error.tsx`, `console/not-found.tsx` (site already had `not-found.tsx`), share `not-found.tsx` for `/shared` and `/studio/plan/shared`. Words from spec 002 section 7.3 with Try again.
- **Web Sentry:** `@sentry/nextjs` 10.75.3 (the API and worker version). Server init in `instrumentation.ts`, browser init in `instrumentation-client.ts` reading the DSN from a meta tag the root layout writes only when `SENTRY_DSN` is set (one build for every environment). `sentry-scrub.ts`: route templates instead of addresses; tokens, phones, digit runs, e-mails and signed links cut; no user, extra, cookies, headers, query, body or host name; Next not-found and redirect signals and anything under 500 dropped; `SENTRY_SAMPLE_RATE`; no tracing or replay. CSP adds the ingest origin to `connect-src` only, only with a DSN. **Sentry wired, no DSN yet: founder to supply.**
- **Images:** kit `ImageFrame` gains `srcSet` and `fetchpriority`; `SiteImage` builds `srcset`/`sizes` from `thumb` (640) and `display` (2048), plus `w400`/`w800` only when the caller knows they exist; missing variant shows the frame's missing state. Used by the work grid and the professionals list; the project gallery keeps its own frames (each photo's own shape) and gains `srcset`/`sizes`.
- **Robots:** `/discover` and `/discover/search` removed (no such routes); `/projects`, `/library` disallowed; the five member paths are in `isNeverIndexed`.
- **Analytics:** `site_nav_clicked`, `share_link_opened` in `packages/contracts/src/events.ts` and the registry test.

## 3. Counts

- Plain `<img>` in `apps/web/src` (not tests): **29 before, 28 after** (the audit's 33 included tests). Replaced: the work grid. Left, with reasons: console screens (6: staff tools showing short-lived signed links to private or held files); AI workspace, Wall Studio and room reader (13: the member's own private images through signed member routes, blob previews and static sample files, not public `files` rows); `ideas/[id]` and `IdeasGrid`, `ProductCard` (API-supplied tile URLs, not the `/images` route); profile cover (fresh signed link first on purpose, D-P8-118); project gallery (kept own frame, now with `srcset`); `RoomShareView` (signed links that expire in ten minutes); `DocumentViewer`, `EnrolView` (verification documents, a 2FA QR data URI).
- Navigation before: wordmark only (plus "Design with AI" for signed-in members). After: Ideas, Products, Plan a house, Professionals, Help, Sign in, Start designing, as live.
- Variant list: `original`, `display` (2048, ladder to 1280), `thumb` (640), `w400`, `w800` (WebP, MB-2 only).

## 4. Tests and checks

| Check | Result |
|---|---|
| `@tatva/web` vitest (full) | 1511 passed, 1 failed: `copy-lint` on 5 em dashes in Spatial files, **pre-existing on main** (G-02 recorded it); none from G-03 |
| New web units: `hosts.test` (every prefix, mixed-case tokens with `-`/`_`, non-token uppercase still 301, CSP), `site-nav.test` (only live features, off is absent), `sentry-scrub.test` (scrubber plus the real SDK on a test transport), `site-image.test` | pass |
| `@tatva/web` typecheck, `next build`, ESLint on changed files, token lint | pass (token lint 19 problems, all pre-existing; none in G-03 files) |
| Playwright default suite (desktop and mobile, 2 workers) | 373 passed, 88 skipped, then the 3 failures fixed: `ec-release /shared/room/x` (events POST never finishes on the test server, which has no API behind `/api`: the spec now answers it), and `console-focus` design edit (passes alone; timing under load). Re-run of the affected 7 specs: 100 passed |
| `e2e/share-links.spec.ts` (real tokens through the proxy, signed out; plan kind with `PLAN_STUDIO_E2E=on`) | 5 passed (desktop), plus mobile |
| `e2e/front-door.spec.ts` (every link 200 at 375, 768, 1280; no link to an off feature; error boundary with Try again; member shell 404 while off) | pass |
| Plan share and account-save specs (`PLAN_STUDIO_E2E=on`) | 5 passed |
| `@tatva/mobile` jest `plans-route.test`, `plans-screens.test` | 24 passed; mobile typecheck clean |
| `@tatva/contracts` vitest | 516 passed |
| API `settings-keys.test` | passed |
| `@tatva/db` migrator test (real database) | seed count corrected to **118** (was 108, never run since seeds 053 to 064 added nine rows); 1 failure left: "TB-2 seed 020 ... never-says list" (prompt text, unrelated to G-03, pre-existing) |
| Live Sentry with a test DSN and a local fake ingest | a server 500 and a browser error both arrived; no token, phone, query, cookie or host name in either; addresses as `/professionals`. A first page load that is itself a 500 reports from the server only (Next serves that document without the browser SDK) |
| `pnpm check` (full) | not run: other worktrees share the machine; package suites above run one at a time instead |

## 5. Deviations and gaps

- **No segment `loading.tsx` on the public host.** Adding one makes Next stream the page with status 200 before `notFound()` runs, so dead share links, removed profiles and switched-off pages would answer 200 instead of 404 (seen live). Kept the 404s; pages that load in the browser keep their own loading states.
- Prefetch is off on navigation links: on a 404 page Next retried every prefetch in a loop.
- Header item "Studio tools" is named "Plan a house" (spec 002 section 3.3 wording) and links to the Plan Studio.
- Supplier sign-in kept (own consent words and return rule).
- Phone share link for designs: BUILT in the gaps pass. The phone now shares the web page `/shared/design/<token>` (from `EXPO_PUBLIC_PUBLIC_WEB_URL`), falling back to `tatva://design/shared/<token>` when a build has no web origin. Reaches phones with the next build the founder asks for.
- 38 Phase 2: share links (done), site-visit gate (done), web home and header (done). Left for a later prompt: "Find products" chooser flag on the phone, app sample walls.
- Founder phone walk (acceptance 2 and 7) not done: needs a build the founder asks for.

## 6. Screenshots

`docs/design-system/G-03-shots/`: home at 375, 768, 1280; menu open at 375; error page at 375, 768, 1280; member shell home at 375 (bottom bar), 768 (icon rail), 1280 (labelled rail). Taken from a production build against a stand-in API with the member shell switched on.
