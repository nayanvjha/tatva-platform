# Phase MB-2 (visual foundation, roadmap AF): implementation record

Prompt: `TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/03_DATA_MODEL_AND_ASSET_FOUNDATION_PROMPT.md`. Branch `mb-2-visual-foundation`, stacked on `mb-1-kit-canvas-boards`, rebased on `main` at `acf6ef1` (P11 6.2); not merged, not pushed. Decisions `D-MB2-01` to `D-MB2-15`.

## Scope

Every stored image gains what the moodboard and the later AI work need: two WebP tile rungs, a thumbhash placeholder, a 64-bit perceptual hash, up to six dominant colours, a derivation link, a source kind and a rights slot. The controlled tag vocabulary exists in the database. Existing images are backfilled by J-33. Approved public images can be served through a cacheable, versioned path. One `files` table and one J-12 are extended; no second pipeline, no search engine, no vector store, no GPU.

| Task | What | Status |
|---|---|---|
| MB-2-T01 | Inspection: migrator transactions, roles, `set_updated_at`, `bit_count` on PostgreSQL 16.14 (needs `::bit(64)`), sharp WebP and `stats().dominant`, Caddy, strict client parsing | DONE |
| MB-2-T02 | Contracts 0.24.0 to 0.25.0, OpenAPI regenerated, changelog | DONE `1d94b47` |
| MB-2-T03 | `0013_visual_foundation.sql`, `0014_visual_foundation_checks.sql`, Drizzle mirror, constraint and trigger tests | DONE `78e22e8` |
| MB-2-T04 | Grants and role tests (`tatva_ai`, forbidden reads, `tatva_app` cannot write `file_features`) | DONE `78e22e8` |
| MB-2-T05 | Seeds `007_mb2_taxonomy_tags.sql` (67 tags, 16 synonyms) and `008_mb2_settings.sql`; `GET /taxonomy/tags`; `GET /app/flags`; new purposes refused | DONE `425dfc6` |
| MB-2-T06 | `DERIVATIVES` gains `w800` and `w400` (WebP); P5 rungs byte-identical (oracle test) | DONE `5ed54ab` |
| MB-2-T07 | `features.ts` (thumbhash, pHash, colours) and tests on code-drawn scenes | DONE `5ed54ab` |
| MB-2-T08 | J-12 writes rungs and features behind `media.features.enabled`, duplicate audit row, AI tag stub, undecided purposes stay pending | DONE `5ed54ab` |
| MB-2-T09 | J-33 `media-features-backfill` (hourly, maintenance queue, paced, resumable) | DONE `5ed54ab` |
| MB-2-T10 | Versioned public image route (API) and web proxy, rollback switch, deploy notes | DONE `4ce6c3a`, `f820618` |
| MB-2-T11 | J-10 then J-15 leave no `file_features` or `file_tags` rows | DONE `f820618` |
| MB-2-T12 | `pnpm check` | see Checks |
| MB-2-T13, T14 | Staging migrate, J-33 run, delivery curl | NOT RUN: branch not merged, staging deploys from `main` only (D-RW-14), W1 gate (D-MB2-14) |
| MB-2-T15 | `expo-image` (AM-017) | DEFERRED: needs an EAS build (D-MB2-15) |
| MB-2-T16 | This record, decisions, TATVA-DOCS statuses | DONE |

## Migrations and seeds

- `0013_visual_foundation.sql`: three `file_purpose` values; `files.source_file_id`, `derivation`, `source_kind` (immutable by trigger), `rights`, `placeholder_hash`, `phash` with their checks and two indexes; `tatva_ai` group role; `file_features`, `taxonomy_versions`, `tags`, `tag_synonyms`, `file_tags` with grants.
- `0014_visual_foundation_checks.sql`: `files_ai_output_ck` and `files_private_new_ck` (the new purposes stay private).
- `007_mb2_taxonomy_tags.sql`, `008_mb2_settings.sql` (`features.canvas` and `features.boards` off, `media.features`, `media.public_delivery`, `media.phash_hamming_max`, `limits.rate.public_images_per_ip_min`).

## Deviations from the prompt (all recorded)

- Flags on `GET /app/flags`, not `GET /app/status`; `FileStatus` unchanged: installed builds parse both strictly (D-MB2-03).
- `CreateFile` keeps the full `FilePurpose` with service refusals instead of the four-value subset, which omitted `verification` (D-MB2-04).
- "Public" is the eligibility rule, not `files.visibility`; no code sets a file public under D-RW-03 (D-MB2-10).
- J-12 keeps the new purposes `pending`, because `not_applicable` would break `files_not_moderated_ck` (D-MB2-11).
- The public route keeps the `/public/images/{fileId}/{variant}/{v}` shape, replacing 21/08 C.6's `/i/...` (D-MB2-08).

## Checks (26 Oct 2026)

| Command | Result |
|---|---|
| `pnpm check` (third run, after the rebase on `acf6ef1`) | exit 0; Tasks 32 successful of 32 (31 replayed from cache, the API suite re-run); api 500, worker 63, web 225, contracts 64, core 115, db 45, storage 6, tokens 4, mobile 1,112 (57 suites); `scripts` node tests 5 |
| Earlier runs of the same gate | Run 1: 5 mobile tests in `profile-screens.test.tsx` timed out at 20 s while the machine's load average was 32 (another session's test processes); the suite passes alone (33 of 33) and in run 2. Run 2: `notifications-events.e2e.test.ts` "more than 120 events a minute" got 200 instead of 429 under the same load; it passes alone (6 of 6) and in run 3. Neither file is touched by MB-1 or MB-2 |
| `pnpm --filter @tatva/web build` then `npx playwright test e2e/public-profile.spec.ts` | 26 passed, including the MB-2 delivery test (exact immutable header, ETag, 304, stale version 404) |

Not run: staging (D-MB2-14), Maestro and TestFlight (no screens), the full Playwright suite (only the public-profile spec, which holds the image routes).

## Measurements (no target)

New J-12 steps on a synthetic 4000 x 3000 scene, Apple M1, three runs: `w800` plus `w400` encode 107, 95, 91 ms; features 209, 86, 74 ms (first run includes warm-up). Real photos compress slower; staging job logs give the real figure after merge.

## For the next phases

- MB-3 and MB-4 read `placeholder_hash`, `variants.w400`, `variants.w800` and `file_features.dominant_colours`; they build tile URLs with `publicImageVersion` from `apps/api/src/modules/discovery/image-version.ts` (or call the versionless route and follow the redirect).
- MB-4 decides crop rungs for tiles (D-MB2-12) and seeds the five draft styles.
- MB-6 adds the duplicate filter over `media.duplicate_suspected` audit rows and `files.phash`, and a Cloudflare purge step for takedowns.
- MB-8 replaces `burnAiTag()` and enforces the `tatva_ai` row rule (D-MB2-02).
- Founder: OD-04 signature (option A used as default), Cloudflare in front of the public host, W1 acceptance before staging.
