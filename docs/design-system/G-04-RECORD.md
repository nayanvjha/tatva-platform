# G-04 record: website (editorial home, product pages, pricing, search, onboarding)

Date: 24 to 25 Nov 2026. Branch `claude/track-g-04-website-d79f22`, cut from `main` `2f0866d6`.
Prompt: `docs/implementation-prompts/G-04-WEBSITE.md`. Numbers taken: seed **080**, contracts **0.144.0**; no migration.
Gate D-G-01 (website host) is DECIDED as the default (master plan 8.1): built in `apps/web` under `src/app/site/**`; `tatva-website` stays live until the founder switches DNS.

Run note: from this prompt on, the founder asked (25 Nov 2026, typed in this session) for every remaining Track G prompt to run in this one session, not a fresh session each. Recorded in `00_RUN_ORDER.md`.

## 1. Inspect first: what real assets exist today

| Homepage section | Real data today | Result |
|---|---|---|
| Immersive scene (Daylight / Evening) | No staff-approved pair of the same room exists; no consent purpose for showcase use | **Absent** |
| Headline and "Start designing" | Copy file | Shown |
| Before and after | No `redesign_versions` pair has a recorded showcase consent; every staging AI run so far is on the `fake` adapter (D-EC-03 image key not supplied) | **Absent** |
| Six choices | `GET /app/features` | Shown, live ones only (G-03 list) |
| Collections strip | `GET /collections` does not exist (G-07) | **Absent** |
| Product tour | `captures.json` is empty: the capture script was not run against staging (no staff test sign-in handed to this session; captures need a staging staff session) | **Absent** |
| Verified professionals | `GET /professionals`; staging count not read from here (no deploy, no staging access) | Shown only with 3 or more non-sample profiles; absent on the test stub |
| Trust lines | `ECOSYSTEM_HELP` | Shown |
| Footer | env | Shown; store links only with both store URLs |

Other inspect results:
- `ai.limits` stores `room_redesign` as **5 every 7 days** (seed 030, an estimate). The prompt's words "a daily limit" would be untrue for that value, so the pricing line says the stored period: "AI designs have a limit: 5 every 7 days for each member." It says "daily" only when the period is one day.
- Web onboarding routes: `GET /me` and `POST /me/consents` already took the web cookie; `PATCH /me`, `PATCH /me/roles` and `GET`/`PATCH /me/homeowner-profile` did not. They now carry `@WebSession()`. `PATCH /me/roles` rotates the session, so a cookie caller now gets the new session as cookies and `WebRoleAddResult` (no token in the body). The phone's bearer path is unchanged.
- `robots.ts` disallowed nine phone-only paths with no web page and `/help` (an indexable guide). Aligned to real routes.
- `/professionals` was already a list (G-03). The 4.11 landing block sits above the list while the editorial site is on.
- `canvas_web` is not in the registry (G-13), so there is no `/canvas` page and no link.

## 2. Stop-and-explain: showcase consent (options note)

A homepage or Studio demonstration needs the owner's recorded consent for showcase use (05_WEBSITE 4.3). The `consents` table (migration 0002) is tied to a legal notice (`notice_id NOT NULL`) and a `purposes text[]`; no notice or purpose for showcase use exists, and no table records which output was approved for the site.

| Option | What it takes | Trade-off |
|---|---|---|
| A. Reuse `consents` with a new purpose `showcase` | A new notice version with the purpose, consent words in the app and web, plus a link from the consent to the output | No migration for the purpose itself, but a consent row cannot name which output; needs a table or column anyway, and counsel wording |
| B. A flag on `collection_items` | G-05 tables (not built yet) | Fits AI originals in Collections; does not fit a member's own redesign |
| C. Wait for G-25 (staff curation) with a `showcase_items` table (output, owner, consent time, staff approver) | One migration in G-25, consent words reviewed with the curation screens | Nothing shows until then |

**Chosen: C (default, no migration now).** The site reads showcase items through one function, `readShowcase` (`apps/web/src/lib/site-showcase.ts`), which today returns nothing. Every rule a future item must pass is code and tested now: run `done`, provider not `fake`, consent recorded, input kept, model named, label "Made with AI · {model} · {date}". G-25 supplies the source.

## 3. What was built

- **Contracts 0.144.0:** `site.ts` (page, section and CTA keys; `SITE_PAGES` with the date each page's words changed; `sitePageEntries`; `AppLimit`, `AppLimits`); flag `site_editorial`; events `site_section_viewed`, `site_cta_clicked`, `site_toggle_used`, `site_compare_dragged`; `site_nav_clicked` items for the new pages; `SitemapKind` gains `pages` and `guides`; `WebRoleAddResult`; OpenAPI `GET /app/limits`.
- **Seed 080:** `features.site_editorial` off. The registry entry carries `testingDefault: false`, so
  the stored switch decides in every environment. Set during the Track G recovery (26 Nov 2026):
  the staging environment serves the public domain, so rule 4's "on in local and staging" would
  have shown the new site to members on the first deploy. The founder turns it on.
- **API:** `GET /app/limits` (public, `@RateLimit` `app.limits` 60 per minute per address, cached 60 s, counts and periods only); `GET /seo/sitemap/pages` and `/guides` (listed only while the switch is on, `lastmod` from the words date, never cached); `@WebSession` on the onboarding writes, cookie rotation on role add.
- **Web, flag off:** nothing changes except the robots list, the header layout rule, the sign-in hand-off (only with the flag on) and the `noindex, follow` rule for `/search`.
- **Web, flag on:**
  - `/` editorial home (`EditorialHome.tsx`), sections in 4.1 order; each section with missing data is absent.
  - `/product`: the eight steps; each says Ready (with a link), "In the Tatva app" (boards) or "Not set up yet", from the live flags.
  - `/studio`: what Studio does; "Try it" opens `/studio/ai/workspace` only while the workspace is live on the web; "AI designs aren't switched on for this test version yet." while `ai_redesign` is not on; the demo says "Not set up yet" with no picture.
  - `/ai`: the capability table (room reading, brief, moodboard, redesign, plan help, plan explanations), each row's status live from the registry (off rows absent), and the fixed "may be processed outside India" line.
  - `/pricing`: "Tatva is free while we test it.", the limit from `GET /app/limits` (no number when that fails), "There are no paid plans yet." Never a price, checkout, badge, struck price or countdown.
  - `/search`: one GET form over designs (`POST /studio/search`), products (`GET /catalogue/browse?q=`, with "See all") and professionals (`POST /professionals/search`), six per group, popular searches (J-37) as suggestions, no photo search, `noindex, follow`.
  - `/welcome`: consent, name, role, homeowner area on the existing routes with the cookie; a professional is told the profile, work and documents are set up in the app; ends on `/home` when the member shell is on, else `/`. `/sign-in` sends a member who has not finished onboarding to `/welcome`.
  - `/professionals`: the landing block (tools shown only when Plan Studio is live, "What Tatva verified", "Create a professional profile" only with web sign-in).
  - Header: Studio and Pricing join; four links at 768 to 1023 px, five at 1024 to 1279 px, all from 1280 px, the rest in the menu sheet; Sign in and the AI link move into the menu below 1024 px. Footer adds How Tatva works, How Tatva uses AI, Search. Phone search icon opens `/search`.
  - Sticky "Start designing" bar below 768 px once the hero has scrolled away.
  - SEO: `siteMetadata` (title, description, canonical, OpenGraph, Twitter) on every indexable page; homepage JSON-LD `Organization` and `WebSite` with `SearchAction`, through the allow-list; sitemap index lists `pages` and `guides`.
  - Analytics: the four `site_*` events, first party, fixed keys only.
- **Captures pipeline:** `scripts/site/capture.mjs` (staging or local hosts only; stops on a phone number pattern; uploads through the staff content library as channel `tatva_editorial`, licence `tatva-assignment`, credit "Product capture, {date}"; `--dry-run`). Manifest `apps/web/src/content/site/captures.json` (empty).
- **Image sources check:** `scripts/site/image-sources.mjs` (every file in `apps/web/public` and every capture with a recorded source; fails otherwise) and `scripts/site/image-sources.sql` (stored images: professionals' rights-confirmed images, covers, content library rows; checked on a migrated database). Registry `apps/web/src/content/site/static-image-sources.json`.

## 4. Rendering and caching (task 10, TD-33)

The root layout reads `headers()` for the per-request CSP nonce, and every editorial page reads live flags and API data, so each page renders per request. Caching the HTML at the edge would serve one nonce to many visitors, which breaks the nonce CSP. **Decision: no page caching; the nonce stays.** API reads that are safe to cache already are (`/app/features` 30 s, `/app/limits` 60 s, sitemaps 1 hour at the API). Server render times are in section 6.

## 5. Tests and checks

| Check | Result |
|---|---|
| `@tatva/contracts` vitest (new `site.test.ts`; events, flag count 30, OpenAPI paths) | 520 passed |
| `@tatva/api` vitest: new `site-g04.e2e.test.ts` (limits, `pages` and `guides` sitemaps with the switch on and off, cookie onboarding with rotation, bearer path unchanged, CSRF), `route-coverage`, `rate-limit-coverage`, `leads-sitemap`, `web-session`, `platform`, `feature-flags.e2e`, `settings-keys` | all passed (real Postgres and Valkey) |
| `@tatva/db` migrator test (real database) | seed count **119** passes; 1 failure left: "TB-2 seed 020 ... never-says list", **pre-existing on main** |
| `@tatva/web` vitest (full) | 1527 passed, 4 failed: `copy-lint` (5 em dashes in Spatial files, **pre-existing**, none from G-04) and three plan canvas timing tests that ran while Playwright loaded the machine; each passes when run alone |
| New web units `site-g04.test.tsx` (17): empty sections render nothing, toggle `aria-pressed`, demo refuses `provider = 'fake'`, JSON-LD has no rating, review or offer, pricing has no rupee figure, journey and AI rows follow the flags, search query, onboarding order; `site-nav`, `seo`, `hosts` | pass |
| `@tatva/web` and `@tatva/api` typecheck, `next build`, ESLint on changed files, token lint | pass (token lint 2 problems, pre-existing, none in G-04 files) |
| Playwright default suite (2 workers) | 383 passed, 105 skipped, 4 failed on timeouts under load (ec-release room share, public-profile w400, two G-04 link walks); the three specs re-run: 34 passed (the link walk now has a 120 s limit) |
| `e2e/site-editorial.spec.ts` with web sign-in on (`AI_WORKSPACE_E2E=on`) | 12 passed: links at 375, 768 and 1280 px, no sideways scroll, no link to an off feature, home sections, sticky bar, pricing, Not set up yet words, search empty state, axe on `/`, `/pricing`, `/product` (no serious or critical), onboarding happy path |
| `e2e/front-door.spec.ts`, `hosts.spec.ts`, `ec-public.spec.ts` | pass (`hosts` now answers the events POST, which the home sends) |
| `scripts/site/image-sources.mjs` | 9 static images, each with a source; 0 captures; exit 0 |
| `scripts/site/image-sources.sql` on a freshly migrated database | runs, 0 rows |
| `pnpm check` (full) | not run: the machine is shared; package suites above run one at a time instead |
| Capture script against staging | **not run**: needs a staging staff test session the founder supplies; never production |

## 6. Measurements

Server render time to first byte, production build against the stub API, warm, five requests each: `/` 24 to 34 ms, `/product` 15 to 34 ms, `/pricing` 13 to 18 ms. These are page numbers without real API latency; staging is measured in G-26.

Web vitals (`WEB_VITALS=1`, Lighthouse mobile throttling: 4x CPU, 150 ms latency, 1.6 Mbps):

| Page | Width | LCP | CLS | Target |
|---|---|---|---|---|
| `/` | 360 | 1364 ms | 0.002 | met |
| `/` | 1280 | 880 ms | 0.003 | met |
| `/professionals/rohit-bansal` | 360 / 1280 | 1684 / 1136 ms | 0.000 | met |
| `/professionals/.../work/...` | 360 | 1612 ms | 0.001 | met |
| `/professionals/.../work/...` | 1280 | 2748 ms, then 3700 ms | 0.023 | **missed** (not a G-04 page; its LCP is the project gallery image; recorded for G-26) |

Lighthouse itself was not run (no Lighthouse install on this machine); the spec uses the same throttling.

## 7. Screenshots

`docs/design-system/G-04-shots/`: `/` (home), `/product`, `/studio`, `/ai`, `/pricing`, `/welcome` at 375, 768 and 1280 px, flag on, from the production build against the stub API (no real scene, demo, capture or professionals there, so those sections are absent, as on staging today).

## 8. Absent sections and gaps

- Scene with Daylight / Evening, before and after, Studio demo: no consented showcase source (section 2, option C, G-25).
- Product tour and every capture: `captures.json` empty until the capture script runs on staging with a staff test session (founder or a later prompt).
- Collections strip: G-07.
- Professionals strip: needs 3 or more verified, non-sample profiles.
- `/canvas`: `canvas_web` does not exist until G-13.
- Professional web onboarding stops at the role: profile, work and documents stay in the app (P-01 to P-07).
- `/welcome` is one route with steps read from `GET /me`, not separate `/welcome/*` addresses.
- Pricing words: "daily limit" only when the stored period is one day; today it says "5 every 7 days" (seed 030 estimate).
- Wall Studio sample photos have a recorded owner (commit be56fba3) but no licence row; they never appear on the editorial pages.
- One existing profile project page misses LCP at 1280 px (section 6).
- Founder phone walk not done: needs a build the founder asks for.
