# First-open release

The founder opened the TestFlight app on staging and it looked empty: staging had no professionals, so Home, Discover, Canvas Ideas and search showed only empty states. This release adds clearly labelled sample professionals on staging only and switches on the Canvas, boards and preferences flags there (TATVA-DOCS/23-APP-UI-AUDIT/00_AUDIT_AND_PLAN.md Parts 2 and 3, founder decisions D1 and D2). Decisions D-FO-01 to D-FO-06 are in `docs/decision-log.md`.

## Backend

### What changed

| Area | Change |
|---|---|
| Migration `0021_sample_content.sql` | `professionals.is_sample boolean NOT NULL DEFAULT false`, partial index `professionals_sample_idx`; the `ideas` view gains `is_sample` as its last column and accepts a Tatva-owned file only for a sample professional (D-FO-03). Expand-only. |
| Contracts 0.33.0 | Required `is_sample` at the top level of `ProfessionalCard`, `ProfessionalProfile`, `PortfolioProjectPublic`, `Idea` (and so `IdeaDetail`, `IdeaList`, `IdeasSearchResult`, `RelatedIdeas`) and `BoardItem`. OpenAPI regenerated. |
| API | `is_sample` filled in `discovery/cards.ts` (lists, search, home rail), `discovery/public.service.ts` (profile, project), `ideas/ideas.query.ts` and `ideas.service.ts` (feed, detail, search, related), `boards/views.ts` (board items). Samples are left out of the sitemap (`packages/db/src/sitemap.ts`). |
| Web | A small "Sample" pill next to Verified on the profile page and under the project title (`components/public/ProfileHeader.tsx`, `SamplePill`). |
| Storage | The derivative ladder (`DERIVATIVES`, `encodeDerivative`, `sizesOf`) moved to `@tatva/storage/src/derivatives.ts`; the worker re-exports it unchanged. `readStorageEnv` reads the S3 settings for the db CLI. |
| Seed | `packages/db/src/sample-content/` (`data.ts` catalogue, `index.ts` seed and remove, `staging.ts` variables) and `packages/db/sample-content/photos/` (28 JPEGs, 3.6 MB). `cli.js seed` runs it on staging (D-FO-04, D-FO-05). |

### The sample set

15 fictional professionals: 4 interior designers, 3 carpenters, 2 contractors, 2 electricians, 2 plumbers, 2 painters, over seeded Gurugram localities including DLF Phase 4 and Sector 56. Each has a `sample-` slug, display and business name, headline, bio (it starts "Sample profile for testing."), years, team size, localities, a cover, `verification_status = 'verified'`, and 2 or 3 published projects of 3 to 5 photos with room types, years, descriptions, captions, up to two styles (draft until the founder activates styles) and controlled tags (`file_tags`, source `professional`). 32 projects, 105 project photos plus 15 covers. No photo appears twice for the same professional.

Photos: Tatva's own assets from `tatva-website/public/img` (largest JPEG per base name) and `DESIGN/00-REFERENCE-ARTBOARDS/02-ASSETS/photography`, deduplicated (the `optimised` set and the website set are crops of the same originals), product-only shots and the image with overlaid text left out, four extra framings cut from the large originals, all resized to a 1600 px long edge at JPEG quality 80.

Every sample file is `purpose` portfolio or cover, `visibility` private, scan clean, moderation approved, metadata stripped, all five rungs written and measured, `source_kind = 'tatva_owned'` with a complete rights record.

### Why nobody can sign in as a sample

Phones are `+910000000101` to `+910000000115`. The database check accepts them, but the sign-in route normalises the number with `normalisePhone`, which refuses anything not starting 6 to 9, and answers 400 VALIDATION_FAILED before any OTP challenge, SMS or session is created. The accounts have no email. The API test checks both the full and the 10-digit form.

### Running it on staging

Set on the `api` service, `staging` environment, then deploy (the pre-deploy command does not change):

```
SAMPLE_CONTENT=on
STAGING_FEATURES=features.canvas,features.boards,features.canvas_prefs
```

The deploy log shows `staging features on: ...` and `sample content: 15 professionals (15 new), 32 new projects, 105 new photos`. Later deploys report 0 new and change nothing. To take the samples out, set `SAMPLE_CONTENT=remove` and deploy, then set it to `off`. Never set `features.ai` in the list: the deploy fails on purpose.

Colours, thumbhash placeholders and pHash for the sample photos arrive from the worker's hourly J-33 backfill (`media.features.enabled` is on by seed 008); until then tiles show without a placeholder and the Idea detail shows no colours.

### Tests

- `packages/db/src/sample-content/sample-content.test.ts` (13): catalogue shape, phones refused by `normalisePhone`, rights complete, the guard (every environment but staging, test only with the override), seed writes verified labelled samples whose photos are in the `ideas` view and readable from the bucket, idempotency, refusal to take over a real record, remove (rows, objects, real data kept), `STAGING_FEATURES` refusals and switch-on, `SAMPLE_CONTENT` parsing.
- `apps/api/test/first-open-samples.e2e.test.ts` (7): `is_sample` true for samples and false for a real professional on cards, profile, project, Ideas feed and detail, search and board items; the public image route serves `display` and `w400`; sign-in refused; remove empties the public reads.
- `packages/contracts/src/discovery.test.ts`: `is_sample` is required.
- `apps/web/src/components/public/public.test.tsx`: the pill shows for a sample only.

### Not done here

- Nothing was pushed or deployed and no Railway variable was set.
- Installed app builds reject the new key (D-FO-06): ship the new builds with this API.
- Homeowners on staging can still enquire to a sample; the sample never answers. `SAMPLE_CONTENT=remove` deletes those conversations.

## Mobile

| Area | Change |
|---|---|
| H-10 Home (`components/home/HomeownerHome.tsx`) | Rebuilt to prompt 70.1: greeting in display type (`Screen` `titleVariant`), purpose line, the H-04 area card until answered, the door tiles, one rail of compact cards bleeding right (See all from three), "How Tatva works". The search field and the trades row left Home (founder decision D3; search lives in Discover and Canvas). The bell is in the app bar. H-11 keeps "Pick up where you left off" first and shows the doors in their Small variant after it. |
| FeatureTile (`components/home/FeatureTile.tsx`) | Kit `k-featuretile`: Lead 4:3, Pair 4:5, Band 16:9 and the Small ratios, bundled photograph, icon square, title and description on the image gradient, arrow circle; one link named "{title}. {description}". Photos `assets/home/professionals.jpg` and `canvas.jpg` are Tatva placeholder art (D2), never a professional's work. |
| Doors shown | Professionals always (opens Discover). Canvas at full width 16:9 while Shop is not built (sheet "Shop not launched in a build"), only when `features.canvas` or `features.boards` is on (opens the Canvas tab). No Shop door. The Design with AI band waits for `features.ai`. |
| Sample label | `SampleTag` (`components/Display.tsx`) on ProfessionalCard (name gains ", sample"), the profile, the project strip, IdeaTile and the Idea detail, read from `is_sample`. |
| Quick fixes | Guest Account "Connected to Tatva. Server time" line is development only. Consent rows show plain summaries instead of "[Counsel text ...]" and the draft pill is gone (D5; summaries come only from the settled parts of the website privacy notice and D-RW-01). Delete account shows plain wording instead of the counsel placeholder tag and box. Welcome no longer says "shop" (D6). The professional Verification row opens `/pro/verification`. The Canvas tab opens on Ideas. |
| Tests | `lib/home-h10.test.tsx` rewritten for the tile layout (doors, Canvas door with the flags, Sample tag, empty rail keeps tiles, loading, error, offline, slot order, H-11). Consent, delete-account and Welcome tests follow the new copy. Fixtures carry `is_sample`. |

### Left for the next release

- C-03 search cannot apply filters without typed text (audit 02): the search body needs two characters, so a filters-only apply must go to the feed query instead.
- Professional tab bar with Account in a header avatar (D4).
- The rest of the audit list in TATVA-DOCS/23-APP-UI-AUDIT (Canvas polish, Discover segment, messaging and Account gaps, B-04, B-07).
