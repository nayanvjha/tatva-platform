# G-03: Front door (navigation, share links, web errors, images)

| Field | Value |
|---|---|
| Track / branch | G / `track-g/g-03-front-door` |
| Worktree | `/Volumes/Crucial/Tatva/.wt-g-03` |
| Depends on | G-01 (kit: `IconButton`, `Sheet`, `Menu`, `ImageFrame`); G-02 is helpful (icons) but not required: use registry names if present, legacy glyphs otherwise |
| Gate | none. Absorbs `TATVA-DOCS/38-COMPETITOR-PARITY-AUDIT/07-NEXT-SESSION-EXECUTION-PLAN.md` Phase 2 (share link case, nav, site-visit gate). Web Sentry needs a DSN: build the wiring, and it reports only where `SENTRY_DSN` is set |
| Numbers | Reserve at build time from `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`. Expected: one seed (flag), one contracts minor bump (flag registry). No migration |
| Flags | `features.web_member_shell` (new, seeded off; registry id `web_member_shell`) for the signed-in rail and `/home`, `/projects`, `/library`, `/account`. The public top navigation is not flagged: it only links to features that are live |
| Docs to read | `docs/00_MASTER_PLAN.md` sections 3, 6, `docs/03_PRODUCT_ARCHITECTURE.md` section 6, `docs/05_WEBSITE.md` sections 2, 3, 7 to 10, `docs/06_APPLICATION.md` sections 3, 4, 7, `docs/reverse-engineering/TECHNICAL_DEBT.md` TD-30 to TD-34, `TATVA-DOCS/38-COMPETITOR-PARITY-AUDIT/02-TATVA-CAPABILITY-AUDIT.md` rows on share links and site visits, `docs/testing/TEST_STRATEGY.md` row G-03 |

## 1. Objective
No broken links and no dead ends on the web and the phone notice paths. Ship a real public top navigation and footer, a signed-in member shell behind its flag, confirmed working share links for plans, rooms and designs in a signed-out browser, the site-visit screen reachable from its notice, error boundaries on every web segment reporting to Sentry, and one responsive image component on the existing image route.

## 2. Inspect first
- Share links: `apps/web/src/lib/hosts.ts` (`TOKEN_PATH_PREFIXES` already lists `/shared/room/` and `/studio/plan/shared/` since ARD 04A, and `canonicalPath`), `apps/web/src/proxy.ts` (SEO-005 301 to lower case), `apps/web/src/app/site/shared/room/[token]/page.tsx`, `apps/web/src/app/site/studio/plan/shared/[token]/page.tsx`, `apps/api/src/modules/plans/plan-shares.service.ts`, `apps/api/src/modules/ai/redesign-shares.service.ts`, `apps/api/src/modules/design/design.controller.ts` (`GET shared/:token`; find whether a web page exists for design shares).
- **The share-link breakage is unconfirmed.** The 38 audit called it "LIKELY BROKEN (needs one live check)"; the prefix list may already fix it. Record the live result before changing code (task 1).
- Site visit: `apps/mobile/src/app/plans/_layout.tsx` (redirects home when `plan_app_viewer` is off), `apps/mobile/src/app/plans/visit/[visitId].tsx`, notice `NTF-82` in `apps/api/src/modules/notifications/catalogue.ts`.
- Navigation: `apps/web/src/components/public/PublicShell.tsx`, `public-shell.module.css`, `StoreBadges.tsx`, `apps/web/src/components/Wordmark.tsx`, `apps/web/src/app/site/layout.tsx`, `apps/web/src/app/site/page.tsx`, `apps/web/src/lib/web-features.ts` (`WEB_FLAG_VARS`, the three gate helpers that mean `WEB_MEMBER_SIGNIN === 'on'`, TD-36).
- Errors: `apps/web/src/app/` has no `error.tsx` or `global-error.tsx` at root (only `site/professionals/[slug]/error.tsx` and its work page); `apps/web/package.json` has no Sentry; the API and worker do (`apps/api/package.json`, `apps/worker/package.json`); copy the scrubbing rules from the API.
- Images: `apps/web/src/app/site/images/[fileId]/[variant]` route, `apps/web/next.config.ts` (no `images` config), `packages/storage/src/derivatives.ts` (variant names), count of plain `<img>` (33 at audit).
- Robots: `apps/web/src/lib/robots.ts` (allows `/discover`, which does not exist, TD-34).
- Record: live share-link result per kind, current nav links, `<img>` count, variant list.

## 3. Dependencies and gates
- G-01 DONE or PARTIAL with `@tatva/ui-web`. If not, stop and list.
- Share links: if the live check passes for every kind, write "not broken, no fix needed" and add only the regression tests. If it fails, fix in the proxy (keep case after token prefixes), never by lower-casing tokens on the server.
- Web Sentry: if no DSN exists for staging, the code ships inert and the record says "Sentry wired, no DSN yet: founder to supply".
- The member shell routes stay behind `features.web_member_shell` and `WEB_MEMBER_SIGNIN`.

## 4. Tasks
1. **Live share test first.** On local with a real API and database (not the Playwright stub), create a plan share, a room redesign share and a design project share; open each link in a signed-out browser with its real mixed-case token; record status and screen. Repeat on staging only if the founder has deployed and asks.
2. Fix whatever task 1 found: add missing prefixes to `TOKEN_PATH_PREFIXES` (for example a design share path if one exists), or add the missing web page for a share kind that has an API route but no page. Add a Playwright spec with a real mixed-case token through the proxy (not a mocked token).
3. Site-visit gate: move `plans/visit/[visitId].tsx` out from under the `plan_app_viewer` gate (its own route group or a layout exception) so NTF-82 opens it for a signed-in professional; keep the auth check. Add a phone unit test for the route decision.
4. Public top navigation in `PublicShell`: wordmark, then only live destinations from `GET /app/features` and web flags (Ideas, Products, Professionals, Studio tools, Help today; Collections, Canvas, Pricing as later prompts make them live), Sign in, one primary "Start designing". Below 768 px: wordmark, search icon, menu `Sheet`. A switched-off feature is absent, never greyed.
5. Footer: product links (live only), help, legal via `WEBSITE_URL`, city, store badges only when `APP_STORE_URL` and `PLAY_STORE_URL` exist.
6. Homepage interim: replace the one-sentence `site/page.tsx` with the six choices (002 spec 3.1) as links to live features only. The editorial homepage is G-04; do not build its sections here.
7. Member shell (flagged): left rail at 1024 px and above (Home, Projects, Library, Notifications, Account, then module launchers that are live), icon rail 768 to 1023 px, bottom bar below 768 px (`06_APPLICATION.md` section 3.1). Routes `/home`, `/projects`, `/projects/[id]` (reads existing `/home-projects` routes), `/library` (empty state until G-10), `/notifications` (`GET /notifications`), `/account` (move sessions from `/studio/plan/account` with a redirect). Full-screen tools keep their own layouts.
8. One sign-in: Plan Studio and supplier sign-in pages redirect to `/sign-in?next=` (keep supplier OTP rules if they differ; record).
9. One gate helper: replace the three `WEB_MEMBER_SIGNIN` helpers with one in `web-features.ts`.
10. Errors: `error.tsx` and `not-found.tsx` per top segment (`site`, `console`), `global-error.tsx` at root, `loading.tsx` for every `site` route group that fetches. Words from 002 spec section 7 ("Something went wrong on our side." with Try again; "This link is private or has expired.").
11. Web Sentry: `@sentry/nextjs` (pin a version already used elsewhere in the repo if compatible), server and client init, `beforeSend` scrubbing that drops query strings, tokens, phone numbers and cookies, route templates not raw URLs, 5xx and client errors only. CSP: add the ingest host to `connect-src` only when the DSN is set.
12. Images: a `SiteImage` component built on G-01 `ImageFrame` that emits `srcset` and `sizes` from the existing variants through `/images/[fileId]/[variant]`, lazy below the fold, eager with `fetchpriority="high"` for the first hero. Replace the 33 plain `<img>` where the source is a `files` row; record any left (for example SVG or static brand files).
13. Robots: remove routes that do not exist (`/discover`), add the member shell paths to `isNeverIndexed`.
14. Analytics: add `site_nav_clicked` and `share_link_opened` to `packages/contracts/src/events.ts` and the event coverage test.

## 5. Front end
- Web public: header, footer, six-choice home, error and loading states, all on `@tatva/ui-web` primitives and G-02 registry icons. No placeholder buttons: every nav item and choice leads to a working page.
- Web member shell: behind its flag, uses the kit `AppShell` pattern; empty states use the G-01 anatomy.
- Console: `error.tsx` and `not-found.tsx` only.
- Phone: the site-visit route move only.

## 6. Back end and database
- No migration. One seed `features.web_member_shell` (`{"enabled":false}`), one registry entry (`built: true`).
- No new API route. If a share kind lacks a public API read, stop and explain rather than adding one silently.
- `route-coverage.test.ts` unchanged unless a route is added.

## 7. AI
None.

## 8. Security and privacy
- Share pages: `noindex`, `Referrer-Policy: no-referrer`, token never logged or sent to Sentry (scrubber test).
- Sentry: no member names, phones, tokens, signed URLs or image URLs; sample rate from env.
- Member shell routes require the session cookie; signed out they go to `/sign-in?next=`.

## 9. Errors and edge cases
- Revoked or expired share: "This link is private or has expired." with 404 status, never 403.
- Token containing `-` or `_`: kept exactly.
- Uppercase non-token path: still 301 to lower case.
- A feature flag flips off while a page is open: the next navigation hides the link; a deep link shows "Not available".
- Image variant missing: `ImageFrame` missing state, not a broken image.

## 10. Tests
Only one `pnpm check` at a time across all worktrees. If local SeaweedFS is still broken (TD-70), storage-bound suites and the full turbo check cannot run locally: record each skipped suite and why.
- `pnpm --filter @tatva/web test`: `hosts.test` cases for each token prefix and a non-token uppercase path; nav renders only live features; Sentry scrubber unit with a test transport; `SiteImage` srcset and sizes.
- `pnpm --filter @tatva/web e2e`: new `e2e/share-links.spec.ts` (real mixed-case tokens through the proxy, signed out, each kind), `e2e/front-door.spec.ts` (every nav link resolves with 200 at 375, 768, 1280; no link to an off feature), error boundary shows Try again.
- `pnpm --filter @tatva/mobile test`: site-visit route reachable with `plan_app_viewer` off and signed in; signed out redirects.
- `pnpm --filter @tatva/contracts test`: event catalogue and flag registry.

## 11. Acceptance
Done when:
1. The record shows the live share-link result before any fix, and a shared plan, room and design open in a signed-out browser after.
2. NTF-82 opens the site-visit screen with `plan_app_viewer` off (unit test plus founder phone walk).
3. The public header links to every live feature and to none that is off; the homepage is no longer one sentence.
4. Every web segment has `error.tsx`; a thrown test error reaches Sentry locally with a test DSN, scrubbed.
5. Plain `<img>` count recorded before and after; remaining ones listed with reasons.
6. Screenshots of home, header menu open, one error page and the member shell at 375, 768 and 1280 widths.
7. Founder phone walk (iPhone TestFlight and the low-end Android phone, after a build the founder asks for): sign in as the test professional with a site visit; open the notification for the visit; check the site-visit screen opens (not Home); go back; open a shared room link from Messages in the browser while signed out of the web; check the design shows.

## 12. Out of scope
Editorial homepage sections, pricing, product pages (G-04); collections pages (G-07); project assets (G-10); "Find products" chooser flag and app sample walls from 38 Phase 2 (list them as left for a later prompt unless trivial).

## 13. Stop-and-explain points
- A share kind whose API returns data but whose token format differs (for example lower-case only): stop and write options before changing token generation.
- Sentry requiring a CSP relaxation beyond `connect-src`: stop.

## 14. Reporting
1. Technical report: live share result, files by area, seed and contracts taken, tests and results, counts, screenshots.
2. "What happened, in plain words" with every heading in `/Volumes/Crucial/Tatva/CLAUDE.md`.
3. Update the G-03 row in `docs/implementation-prompts/00_RUN_ORDER.md`; note which 38 Phase 2 items are done.
4. Record numbers taken in `TATVA-DOCS/30-DIAGNOSIS-AND-TRACKS/RESERVATIONS.md`.
5. Merge into local `main` only. Never push without the founder's explicit go-ahead: a push to GitHub `main` is a staging deploy once CI passes. No EAS update unless the founder asks.
