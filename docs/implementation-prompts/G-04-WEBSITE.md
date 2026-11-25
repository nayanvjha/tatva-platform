# G-04: Website (editorial home, product pages, pricing, onboarding)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-04-website` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-04` |
| Depends on | G-01, G-02, G-03 |
| Gate | D-G-01 (where the website lives). Default applies unless the founder has recorded otherwise: build inside `apps/web` under `src/app/site/**`; keep `tatva-website` (Vite, Vercel) live until the founder switches DNS. Showcase demos need owner consent (section 3) |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: one seed (flag), one contracts minor bump (events, sitemap kinds, flag). A migration only if the stop point in section 13 is reached |
| Flags | `features.site_editorial` (new, seeded off; registry id `site_editorial`). Off: the G-03 interim home stays. On: the editorial home and product pages render |
| Docs to read | `docs/00_MASTER_PLAN.md` sections 3, 8, `docs/05_WEBSITE.md` (all), `docs/02_REFERENCE_ANALYSIS.md`, `docs/reverse-engineering/TAZAREX_ANALYSIS.md`, `docs/04_DESIGN_SYSTEM.md` sections 1, 3, 7, 10, `docs/03_PRODUCT_ARCHITECTURE.md` section 8 (honesty rules), `docs/testing/TEST_STRATEGY.md` row G-04 |

## 1. Objective
Build the public website in `apps/web` `/site` per D-G-01: an editorial homepage, product overview, Studio, Canvas, AI and Professionals pages, honest pricing, search, and web onboarding. Every picture is either real product output (stored, finished, from a real provider, with the owner's consent), a real capture of the app, or Tatva-owned imagery with a recorded source. **Never mock screens, stock interiors or invented counts.** A section whose real data is missing is absent.

## 2. Inspect first
- `apps/web/src/app/site/` (page, layout, help, ideas, products, professionals, studio, sign-in, sitemaps, robots), `apps/web/src/components/public/` (PublicShell from G-03, `ProjectGallery.tsx`, `WorkGrid.tsx`, `StoreBadges.tsx`, `copy.ts`, `samples.ts`).
- `apps/web/src/app/layout.tsx` (reads `headers()` for the CSP nonce, so every page renders per request, TD-33), `apps/web/src/lib/csp.ts`, `apps/web/src/proxy.ts`.
- SEO: `apps/web/src/lib/seo.ts`, `sitemap.ts`, `robots.ts`, `apps/api/src/modules/seo/seo.controller.ts`, `packages/contracts/src/discovery.ts` (sitemap kinds near line 397).
- Real output sources: `ai_run_outputs`, `ai_runs.provider` (must not be `fake`), `redesign_versions` pairs; `portfolio_projects` (`rights_confirmed_at`, `moderation_hidden_at`); `consents` model in migration `0002_auth_sessions_consent.sql`.
- `apps/web/src/components/wall-studio/CompareSlider.tsx` (before and after pattern), `packages/contracts/src/ecosystem-help.ts` (`ECOSYSTEM_HELP` trust lines), `GET /app/features`.
- Onboarding contracts used by the phone: `/me/consents`, `/me`, `/me/homeowner-profile`.
- `apps/web/e2e/web-vitals.spec.ts` (LCP and CLS conditions).
- Record: which real assets exist today for each homepage section (likely few on staging), and which sections will therefore be absent.

## 3. Dependencies and gates
- G-01, G-02, G-03 DONE or PARTIAL. If G-03's header is missing, stop.
- D-G-01 not changed by the founder: default applies. If changed to "keep `tatva-website`", skip this prompt and list it.
- Showcase consent: a demo needs a recorded consent for showcase use. If the existing `consents` model has no purpose for it, see section 13; until then the demo blocks say "Not set up yet" with no picture.
- No imagery is created by AI for this prompt. If the founder wants AI-generated originals on the site, that is G-09 content and needs the image key (D-EC-03) and the "Made with AI" label.

## 4. Tasks
1. Content model: `apps/web/src/content/site/*.ts` typed copy files (headline, section text, CTA ids) with British spelling. No figures unless read from the API.
2. Editorial homepage `/` (behind `features.site_editorial`), sections in `05_WEBSITE.md` 4.1: immersive scene with Daylight and Evening toggle (only when a real pair exists; cross-fade 300 ms; off under reduced motion; `aria-pressed`), headline and "Start designing", before and after on one consented redesign pair labelled "Made with AI", six choices from `GET /app/features`, collections strip (absent until G-07), product tour with real captures (absent per module until live), verified professionals from `GET /professionals`, trust lines from `ECOSYSTEM_HELP`, footer.
3. `/product`: the eight-step connected journey with one real capture each; steps not built say "Not set up yet" plainly.
4. `/studio`, `/canvas` (only when `features.canvas_web` exists and is on; otherwise no page and no link), `/ai` (capability table with live status from the registry and the fixed "may be processed outside India" line), `/professionals` landing, `/help` linked.
5. `/pricing` honest state per `05_WEBSITE.md` 4.12: today "Tatva is free while we test it. AI designs have a daily limit." with the limit read from the API (`ai.limits` through a public read; add one if none exists, see section 6). Never a checkout, badges, struck prices or countdowns.
6. `/search`: one box over designs, products and professionals using existing search routes; `noindex, follow`; empty state with suggestions from J-37 popular searches. No photo search.
7. `/welcome/*` web onboarding: consent, name, role, homeowner area or professional steps on the existing routes; ends on `/home` (G-03 shell).
8. Captures pipeline: a script `scripts/site/capture.mjs` that takes Playwright screenshots of real staging screens (with a test account and real data) at set widths and writes them to storage as Tatva-owned `files` rows with source "Product capture, {date}". Captures are refreshed per release by hand; the script never runs against production.
9. Image handling: every image through G-03 `SiteImage` and G-01 `ImageFrame` with ratio tokens, credit lines (`credit` role) and alt text; AI output always labelled "Made with AI · {model} · {date}".
10. Rendering: keep the nonce. Measure server render time for `/`, `/product`, `/pricing`; add caching only where the nonce strategy allows it and record the decision (TD-33).
11. SEO: `generateMetadata` on every indexable page; JSON-LD per `05_WEBSITE.md` 9.2 (`Organization`, `WebSite` with `SearchAction`; no ratings, reviews or offers); sitemap kinds `pages` and `guides` with real `lastmod`; robots aligned to real routes; `PUBLIC_INDEXING` stays the single switch (off on staging).
12. Analytics: `site_section_viewed`, `site_cta_clicked`, `site_toggle_used`, `site_compare_dragged` in the event catalogue; first party only.
13. Responsive rules in `05_WEBSITE.md` section 7, including the sticky "Start designing" bar on phone widths after the hero.

## 5. Front end
- Web public only, on `@tatva/ui-web` and the G-02 registry. Grid and type tokens from G-01 (12, 8, 4 columns; display-xl for the headline).
- No placeholder buttons: every CTA leads to a working page or is absent. "Try it" on `/studio` opens `/studio/ai/workspace` (guest preview exists).
- No mock screens: a capture block with no stored capture renders nothing.
- Console and phone: no change.

## 6. Back end and database
- No migration expected. If pricing needs the daily AI limit and no public read exists, add `GET /app/limits` with `@Access` `PUBLIC` (`@Public()`), `@RateLimit` id `app.limits`, contract `AppLimits`, added to `route-coverage.test.ts`, the rate-limit coverage test and an OpenAPI register file.
- Sitemap kinds added to `GET /seo/sitemap/:kind` and the contract enum.
- Showcase selection reads existing rows only; staff curation of showcase items is G-25.

## 7. AI
No AI call. Demo outputs are stored results from earlier real runs; the page refuses any output whose run used the `fake` adapter (asserted in a test).

## 8. Security and privacy
- No member data on public pages beyond what the member consented to show (verified professional profiles, consented showcase items).
- Captures use a staff test account with no real member data in view; the script fails if it detects a phone number pattern in the DOM.
- No third-party pixels; AI crawler block in robots stays.

## 9. Errors and edge cases
- Only one image of the scene: toggle absent.
- `GET /app/features` fails: render the static copy and hide feature-dependent sections, not an error page.
- Professional count under three: professionals section absent.
- Pricing API fails: show "Tatva is free while we test it." without a number.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/web test`: section renders nothing without data; toggle `aria-pressed`; demo refuses `provider = 'fake'`; JSON-LD has no `AggregateRating`, `Review` or `Offer`; pricing has no rupee figure.
- `pnpm --filter @tatva/web e2e`: every nav and footer link resolves; `e2e/web-vitals.spec.ts` extended to `/` (LCP under 2.5 s and CLS under 0.1 are targets at 360 px with Lighthouse mobile throttling; misses are recorded, not hidden); axe on `/`, `/pricing`, `/product` with no serious violations; onboarding happy path on the stub.
- `pnpm --filter @tatva/api test` only if `GET /app/limits` is added (e2e plus route coverage).
- `pnpm --filter @tatva/contracts test`: events and sitemap kinds.

## 11. Acceptance
Done when:
1. With the flag on, the homepage links to every live feature and to none that is off.
2. Every image on the site has a recorded source (own capture, consented professional, licensed with credit, or real output labelled "Made with AI"); a SQL or script check lists them.
3. Pricing shows the honest state for the current payment and credit status.
4. Every indexable page has metadata, canonical and the JSON-LD in `05_WEBSITE.md` 9.2; robots and sitemaps list only real routes.
5. Lighthouse and web vitals results for `/` recorded against the targets.
6. Screenshots of `/`, `/product`, `/studio`, `/ai`, `/pricing`, `/welcome` at 375, 768 and 1280 widths, with the flag on, in the record.

## 12. Out of scope
Collections pages (G-07); DNS switch and retiring `tatva-website` (founder); legal text migration; paid plans (G-24); staff curation screens (G-25); AI-generated imagery (G-09).

## 13. Stop-and-explain points
- Showcase consent: if a new consent purpose or a `showcase_items` table is needed, stop and write an options note (reuse `consents` with a new purpose, a flag on `collection_items`, or wait for G-25) before any migration.
- Caching that would weaken the CSP nonce: stop.

## 14. Reporting
1. Technical report: pages, files by area, numbers taken, routes added, tests and results, web vitals, screenshots, list of absent sections and why.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-04 row in `docs/implementation-prompts/00_RUN_ORDER.md`.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes.
