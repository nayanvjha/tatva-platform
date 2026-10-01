# Decision log (implementation)

Engineering decisions taken while building. Product decisions live in `TATVA-DOCS/14-MVP-DEFINITION/17-TATVA-DECISION-LOG.md` (MVP-D-xxx). Rows marked **REVIEW** change something the founder or product owner should confirm; until then they are working choices.

| ID | Date | Decision | Why | Status |
|---|---|---|---|---|
| D-P1-01 | 1 Oct 2026 | Phase 1 = P1 Foundation of the development specification v1.1 (native). The brief's "Next.js responsive web, PWA-ready" frontend is superseded by MVP-D-111/112: members use the Expo app; the web keeps public profile pages and the admin console | The approved phase plan decides scope | Accepted |
| D-P1-02 | 1 Oct 2026 | New monorepo `/Volumes/Crucial/Tatva/tatva-platform`, pnpm 10 + Turborepo, Node 22.22, `node-linker=hoisted` | Spec §17; hoisted keeps one React and one React Native for Metro | Accepted |
| D-P1-03 | 1 Oct 2026 | NestJS 11.2 (not 12.x) | 12.0 is five weeks old; 11 is maintained and every library supports it. Revisit at P16 | Accepted |
| D-P1-04 | 1 Oct 2026 | TypeScript 5.9.3 everywhere | typescript-eslint supports < 6.1; Expo 57 template suggests 6.0 but typechecks clean on 5.9 | Accepted |
| D-P1-05 | 1 Oct 2026 | SQL-first migrations (the tested 07 DDL), a small runner with advisory lock and checksums, Drizzle schema for typed queries only, with a drift test | 07 CHECKs, partial indexes and triggers are exact in SQL; drizzle-kit generate would fight hand-written SQL | Accepted |
| D-P1-06 | 1 Oct 2026 | Migration 0001 creates only the enum types used by batch M1 (07 §8.2 put all 55 in 0001) | "Tables of cut features are not migrated": enums follow their tables | Accepted |
| D-P1-07 | 1 Oct 2026 | No row-level security; group roles `tatva_app`, `tatva_admin`, `tatva_worker` and M1 grants kept | MVP-D-104 | Accepted |
| D-P1-08 | 1 Oct 2026 | `POST /events` (listed in A1) moves to P3 | It needs optional session auth and a native `platform` enum amendment (`android`, `ios` instead of `browser`, `installed_pwa`) | Accepted |
| D-P1-09 | 1 Oct 2026 | Health probes are exempt from maintenance and rate limits | The load balancer must not replace a healthy box during a maintenance window | Accepted |
| D-P1-10 | 1 Oct 2026 | Access guard fails closed: no policy → 500 and a CI failure; `session` and `staff` routes answer 401 until P3 builds sessions | 08 §1.6 R-1 | Accepted |
| D-P1-11 | 1 Oct 2026 | Rate limits: token bucket in Valkey (Lua, server clock), defaults L-29/L-30 from `settings.limits.rate`, fail open with an error log | 08 §1.13 | Accepted |
| D-P1-12 | 1 Oct 2026 | Visual tokens = `tatva-tokens.json` (ivory + bronze). The TATVA-DESIGN palette is not used | 06 declares the JSON authoritative; MVP-D-006 still PENDING, a change edits only the colour group | **REVIEW** (founder palette decision) |
| D-P1-13 | 1 Oct 2026 | Navigation follows 06 §12.4 / §12.6 (guest tabs Discover and Sign in; light 240 px admin rail) rather than the TATVA-DESIGN artboards | The artboards predate the MVP scope and palette | Accepted |
| D-P1-14 | 1 Oct 2026 | A-23 Maintenance and "cannot reach Tatva" screens designed in the kit language (no drawing exists) | Required state, not drawn | Accepted |
| D-P1-15 | 1 Oct 2026 | Public host root shows a short holding statement (no screen id in the register) | The public host needs a root; it carries no member data | **REVIEW** (copy and whether root should redirect to the marketing site) |
| D-P1-16 | 1 Oct 2026 | Admin console shell renders its MVP sections before sign-in exists; each unbuilt section says "not built yet" with its phase | Honest shell for visual QA. From P3 the console requires a staff session and filters sections by role | **REVIEW** (acceptable only until P3; never deploy to production in this state) |
| D-P1-17 | 1 Oct 2026 | Brand PNGs are cleaned (alpha haze removed, margins trimmed) by `scripts/clean-brand-png.py` | The source PNGs render as a grey box on ivory | Accepted |
| D-P1-18 | 1 Oct 2026 | Workspaces: `packages/tokens` added; `packages/ui-web` not created until P2 has components for it | No empty packages | Accepted |
| D-P1-19 | 1 Oct 2026 | App fonts load at runtime from `@expo-google-fonts` (Spectral 500, IBM Plex Sans 400/500) behind the splash screen | Works in development builds and tests without native font embedding; revisit embedding via the expo-font plugin in P2 | Accepted |
| D-P1-20 | 1 Oct 2026 | The app HTTP client uses `fetch`, not axios | One less dependency; behaviour ported from Rapidry | Accepted |
| D-P1-21 | 1 Oct 2026 | Bundle identifiers `in.tatva.app` (+ `.development`, `.staging`) | Needed for builds; final ids depend on the store accounts | **REVIEW** |
| D-P1-22 | 1 Oct 2026 | Web CSP uses a per-request nonce; every page renders per request | Next.js 16 nonce CSP requires dynamic rendering; public pages are SSR anyway (spec) | Accepted |
| D-P1-23 | 1 Oct 2026 | `GET /app/status` is cacheable for 30 s (`Cache-Control: public, max-age=30`); every other response defaults to `no-store` | 08 §2.3 and §1.1 | Accepted |
| D-P1-24 | 1 Oct 2026 | Terraform staging, deploy workflows and EAS cloud builds are not written yet | Blocked on the AWS account owner, domains (08 §1.1 `[MISSING]`), GitHub organisation, EAS project and Apple/Google enrolment. Writing untestable infrastructure now would be guesswork | **BLOCKED** |
| D-P1-25 | 1 Oct 2026 | `tatva-app` is not pushed to a remote by the agent | Pushing to GitHub is an outward action for the founder; a local copy exists untouched | **BLOCKED** (founder) |
| D-P3-01 | 1 Oct 2026 | The OTP SMS is sent from the API request (5 s timeout), not through a `ntf-otp` worker queue; a failed send keeps the same 202 answer and the person resends after the cooldown | Fewer moving parts until the notification pipeline exists (P11); the code never sits in a queue | Accepted |
| D-P3-02 | 1 Oct 2026 | MSG91 client written against the Flow API (POST body, number never in a URL) | Not exercised: no MSG91 key or DLT template yet | **BLOCKED** (DLT, P0) |
| D-P3-03 | 1 Oct 2026 | `SMS_PROVIDER=dev_log` writes the code to the local API log; env validation refuses it outside local and test | Replaces Rapidry's client-side `DEV_OTP_CODE`, which is never carried | Accepted |
| D-P3-04 | 1 Oct 2026 | Native amendment to the auth contract: `OtpVerifyResult.session { token, expires_at }`, `client.platform` android or ios, `Authorization: Bearer` on every call; no member cookie | MVP-D-114; recorded in `packages/contracts/CHANGELOG.md` 0.2.0 | Accepted |
| D-P3-05 | 1 Oct 2026 | Migration 0002 carries `otp_challenges`, `sessions` and `consents` (append-only) | Sign-in routing and `GET /me` need consent state | Accepted |
| D-P3-06 | 1 Oct 2026 | Session lookups cached 300 s in Valkey; revocation deletes the entry; a failed delete is logged (stale for at most 300 s) | 08 §1.2 asks for no revocation lag; this is the bounded fallback when Valkey fails | Accepted |
| D-P3-07 | 1 Oct 2026 | `purpose = step_up` and consent `withdrawn` arrive with account deletion (A-20) and the account screen (A-09) | Same phase, later slice | Accepted |
| D-P3-08 | 1 Oct 2026 | Phone and code fields use the TATVA-DESIGN underline composition (rule under the input, six slots on rules) on MVP tokens, instead of 06's boxed 52 px field | Faithful to the drawn sign-in screens; the boxed field remains for forms in P2 | **REVIEW** |
| D-P3-09 | 1 Oct 2026 | After consent the app lands on the Account tab, which says name and role are next, until A-05 and A-06 exist | Slice boundary | Accepted (temporary) |
| D-P2-01 | 1 Oct 2026 | The web kit lives in `apps/web/src/components/ui` (one consumer), not a `packages/ui-web` package | No package until a second app needs it | Accepted |
| D-P2-02 | 1 Oct 2026 | Component galleries for visual QA: app `/dev/kit` (development builds only, release builds redirect) and admin `/kit` (APP_ENV local or test only; 404 when deployed). Sample rows there are labelled as samples | Visual QA on real devices without fake product screens | Accepted |
| D-P2-03 | 1 Oct 2026 | Web CSP allows style attributes (`style-src-attr 'unsafe-inline'`); scripts and style elements stay nonce-only. Our code may not use `style={{}}` (token lint rule) | Next.js's route announcer hides itself with a style attribute; blocking it could show the announcer and breaks screen-reader page announcements | Accepted |
| D-P2-04 | 1 Oct 2026 | App icon and adaptive icon generated from the raster symbol (`scripts/make-app-icons.py`) | No vector logo exists anywhere locally; a vector or 2048 px master would give sharper store icons | **REVIEW** (supply a vector logo before store submission) |
| D-P2-05 | 1 Oct 2026 | Role tab bars (homeowner, professional) are wired with role choice (A-06) on the shared `TabBar` options | They need the active role, which P3 delivers | Accepted |
