# Deploying Tatva (Railway)

Tatva runs on Railway in the Southeast Asia (Singapore) region (D-RW-01). The AWS design (Terraform, EC2 with Docker Compose, ECR, SSM, Rekognition, CloudFront) was retired on 15 Oct 2026; it stays in git history before that date.

## Shape

One Railway project, `tatva`, with two environments, `staging` and `production`. Each environment has:

| Service | Built from | What it does |
|---|---|---|
| `edge` | `infra/railway/Dockerfile.edge` (Caddy) | Public host. Sends `/api/*` to `api` and everything else to `web` over Railway's private network (D-RW-02) |
| `edge-admin` | same image as `edge` | Admin (console) host. Railway gives one generated domain per service, so the two hosts are two router services until custom domains exist |
| `api` | `infra/compose/Dockerfile.node`, build variable `APP=api` | NestJS API. Its pre-deploy command migrates, creates the runtime login roles and seeds as the database owner before the new release starts |
| `worker` | `infra/compose/Dockerfile.node`, `APP=worker` | BullMQ jobs: J-08 (verification SLA, delayed job plus a 15-minute sweeper), J-09, J-10, J-12 (with the portfolio hook), J-15, J-16, crop render; content library J-35 (hourly), J-34 (daily) and J-36 (on demand, refuses production); Studio search J-37 (daily) and J-38 (hourly) |
| `web` | `infra/compose/Dockerfile.web` | Public profile pages and the admin console, chosen by `Host` |
| `Postgres` | Image `ghcr.io/railwayapp-templates/postgres-ssl:16` with a volume at `/var/lib/postgresql/data` (the template defaults to 18; on 24 Oct the service was created from the image with the template's variables) | No public address. Switch on point-in-time recovery in the Backups tab |
| `Redis` | Railway Redis template (Redis 8.2, password required, no `maxmemory`, so nothing is evicted) | Queues, rate limits, session cache. `VALKEY_URL` points at it |
| `files` bucket | Railway Bucket | Private object storage for every file, both the private and media roles (D-RW-03) |

Staging was first created on 15 Oct 2026 on the founder's earlier Railway account (public host `edge-staging-19d3.up.railway.app`). It was rebuilt on 24 Oct 2026 on the founder's current account, Hobby plan (D-RW-12): project `tatva` (`3ae3ca8f-c54c-4d0d-97a8-2f783140879c`), environment `staging`, all in Singapore, with a fresh database. Public host `edge-staging-32ac.up.railway.app`, console host `edge-admin-staging-990c.up.railway.app`. Every key (OTP, staff, verification, discovery, forward secret, database logins, test code) was generated new for it and set from stdin; production still needs its own, different keys.

### Service settings

Railway's per-service `railway.json` files are deprecated and cannot be used by new services, so these settings are set on each service (dashboard or API) until they move into Railway's `.railway/railway.ts` (D-RW-09):

| Service | Dockerfile | Start | Pre-deploy | Health check | Restart |
|---|---|---|---|---|---|
| `api` | `infra/compose/Dockerfile.node` | `node dist/main.js` | `sh -c 'export DATABASE_URL=$MIGRATE_DATABASE_URL; node node_modules/@tatva/db/dist/cli.js migrate && node node_modules/@tatva/db/dist/cli.js roles && node node_modules/@tatva/db/dist/cli.js seed'` | `/api/v1/health/ready`, 60 s | on failure, 5 |
| `worker` | `infra/compose/Dockerfile.node` | `node dist/main.js` | none | none | on failure, 10 |
| `web` | `infra/compose/Dockerfile.web` | `node apps/web/server.js` | none | `/healthz` | on failure, 5 |
| `edge`, `edge-admin` | `infra/railway/Dockerfile.edge` | image default | none | none | always |

**Watch paths (every service, staging and production, from 18 Dec 2026):** `**`, `!/docs/**`, `!**/*.md`, `!/.github/**`. A push that changes only docs, Markdown or CI files creates no deployment; any other change deploys as before. Set with `railway environment edit -e <env> --service-config <service> build.watchPatterns '<json array>'`; mirrored in each `railway.json` and checked by `scripts/railway-config.test.mjs`. Rollback: set it to `["**"]`.

Every service runs one replica in `asia-southeast1-eqsg3a`.

## Custom console host in production (D-RW-15)

The production console answers at `https://admin.tatvaenvironment.com` as well as at `edge-admin-production.up.railway.app`. It is a custom domain on the production `edge-admin` service (target port 8080), not on `web`: `edge-admin` keeps `/api/*` on the same host, so the staff cookie stays host-only and `SameSite=Strict`, and `TRUST_PROXY_HOPS=3` stays true. No code changed for it; the host lists are variables:

- `web` `ADMIN_HOST`: `${{edge-admin.RAILWAY_PUBLIC_DOMAIN}},admin.tatvaenvironment.com`
- `api` `ADMIN_ORIGINS`: `https://${{edge-admin.RAILWAY_PUBLIC_DOMAIN}},https://admin.tatvaenvironment.com`

Add the domain only with its name: `railway domain admin.tatvaenvironment.com --service edge-admin --environment production --port 8080`. A bare `railway domain` generates a random `*.up.railway.app` domain. DNS for `tatvaenvironment.com` is on Vercel; the `admin` CNAME and the `_railway-verify.admin` TXT record are the ones Railway shows for the domain. The public production host (`edge`) and the staging host `app.tatvaenvironment.com` are unchanged.

## Flow

1. A push to `main` runs `ci` and `images` in GitHub Actions.
2. The `staging` environment is connected to `main` with "Wait for CI" on, so Railway builds and deploys only after the checks pass (in place since 24 Oct 2026, D-RW-14; a failing `secret scan` holds every automatic deploy). Railway builds each service from its Dockerfile in the repository.
3. The `api` pre-deploy command migrates, ensures the login roles and seeds. If it fails, the deploy stops and the previous release keeps serving.
4. Health checks: `api` on `/api/v1/health/ready`, `web` on `/healthz`. A release that fails its health check never receives traffic.
5. Production is connected to the `production` branch [PROPOSED, D-RW-06]. Promote by fast-forwarding `production` to a commit already proven on staging: `git push origin <sha>:production`.

Migrations stay expand-only: a release adds tables and columns and never drops or renames in the same release, so a rollback to the previous deployment still runs.

### Staging-only seed steps (first-open release)

`cli.js seed` runs two more steps after the reference seeds, only when `APP_ENV=staging` (D-FO-04, D-FO-05). On any other `APP_ENV` both variables are ignored with a warning on stderr, so they can never write into development or production. Set them on the `api` service of the `staging` environment; they take effect on the next deploy (the pre-deploy command is unchanged).

| Variable (api, staging only) | Values | Effect |
|---|---|---|
| `STAGING_FEATURES` | comma list of `features.*` keys, for example `features.canvas,features.boards,features.canvas_prefs` | Each listed settings row gains `"enabled": true` (one system audit row per change). `features.ai` and `ai.capabilities.<cap>` (room_analysis, design_brief, room_redesign, moodboard; that key of `ai.capabilities` becomes true) are allowed only while every `ai.routes` entry, primary and fallback, is `fake` and `ai.providers` enables nothing else (D-TB-17); otherwise, and for an unknown or other key, the pre-deploy fails and the previous release keeps serving. Taking a key out of the list does not switch it off; that is a settings change on the console. |
| `SAMPLE_CONTENT` | `on`, `remove`, `off` (or unset) | `on` writes the 15 labelled sample professionals (`professionals.is_sample`) with their projects and photos; idempotent, safe on every deploy. `remove` deletes every sample, its account, projects, files and bucket objects (and any staging conversations or reports against a sample). `off` does nothing. Any other value fails the pre-deploy. |

The sample photos ship inside the api image (`node_modules/@tatva/db/sample-content/photos`, 28 files, 3.6 MB). The seed writes every rung (`original`, `display`, `thumb`, `w800`, `w400`) to the private bucket, so `/api/v1/public/images/...` serves them at once; colours, thumbhash and pHash arrive from the worker's hourly J-33 backfill. Sample accounts have phones `+910000000101` to `+910000000115`, which the sign-in route refuses, so nobody can sign in as a sample.

## Variables per environment

Set in Railway (sealed for secrets). Use variable references for anything Railway provides, for example `${{Postgres.DATABASE_URL}}`, `${{files.ENDPOINT}}`. Generate keys with a CSPRNG (`openssl rand -hex 32`, `openssl rand -base64 32`) and never print them.

| Service | Variables |
|---|---|
| `api` | `APP=api` (build), `APP_ENV`, `PORT=4000`, `DATABASE_URL` (login role `tatva_api`, `sslmode=require`), `MIGRATE_DATABASE_URL` (the Postgres owner, used only by the pre-deploy command), `VALKEY_URL`, `TRUST_PROXY_HOPS=3` (Railway's outer edge, its internal proxy, then the `edge` router; D-RW-13), `SENTRY_DSN` (required in production; optional on staging until a Sentry project exists), `OTP_HMAC_KEY`, `SMS_PROVIDER` (`msg91` once DLT templates exist; until then staging uses `disabled` and members cannot sign in, D-RW-08), `MSG91_*`, `STAFF_SECRET_KEY`, `STAFF_SECRET_KEY_VERSION`, `VERIFICATION_ENC_KEY`, `VERIFICATION_ENC_KEY_VERSION`, `VERIFICATION_HMAC_KEY` (P7, D-P7-02: required in staging and production, each `openssl rand -base64 32` piped into `railway variables -s api --set-from-stdin <NAME> --skip-deploys`; never the same value twice), `VERIFICATION_ENC_KEY_PREVIOUS` (only after a rotation: `<version>:<base64>`), `ADMIN_ORIGINS` (`https://${{edge-admin.RAILWAY_PUBLIC_DOMAIN}}`), `PUBLIC_ORIGINS` (BF-081 / DS-008: bare https origins allowed to make cookie-authenticated member writes; unset means `PUBLIC_WEB_URL`'s origin; leave unset in production until DS-076), `S3_PROVIDER=railway`, `S3_REGION=auto`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PRIVATE_BUCKET` and `S3_MEDIA_BUCKET` (both the bucket's `BUCKET` value) |
| `worker` | `APP=worker` (build), `APP_ENV`, `DATABASE_URL` (login role `tatva_worker_svc`), `VALKEY_URL`, `SENTRY_DSN`, `MODERATION_PROVIDER=staff_review`, the same `S3_*` as `api`; AI names (sealed, each optional, names only): `DATABASE_URL_AI`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `FAL_KEY` (read by `packages/ai/src/adapters.ts`; ARD 13 corrected the old `AI_*` names) |
| `web` | `APP_ENV`, `PORT=3000`, `PUBLIC_HOST=${{edge.RAILWAY_PUBLIC_DOMAIN}}`, `ADMIN_HOST=${{edge-admin.RAILWAY_PUBLIC_DOMAIN}}`, `HOSTNAME=::`, `PUBLIC_INDEXING=off`, `API_INTERNAL_URL=http://api.railway.internal:4000`, `IMAGE_ORIGINS=https://*.storageapi.dev` (the bucket host that serves signed image links), `WEB_MEMBER_SIGNIN` (BF-081 / DS-008: `on` shows Plan Studio account saving and its pages; leave unset until the founder asks, DS-075 and DS-076) |
| `edge`, `edge-admin` | `PORT=8080`, `API_UPSTREAM=api.railway.internal:4000`, `WEB_UPSTREAM=web.railway.internal:3000` |

## First deploy of an environment

1. Create the services and the bucket, set the variables, deploy. The first `api` deploy runs migrations `0001` to `0006` and the seeds.
2. The least-privilege login roles are created by the same pre-deploy step (`cli.js roles`, D-RW-05): `tatva_api` and `tatva_worker_svc`, with the passwords in the `api` variables `TATVA_API_DB_PASSWORD` and `TATVA_WORKER_DB_PASSWORD`. Changing a password variable rotates the role on the next deploy; an unchanged password is left alone, because setting it again makes a new stored secret that a connection pooler has not seen, and the first login after the release is refused. The `api` and `worker` `DATABASE_URL`s reference the same variables, so no manual database step is needed.
3. Bootstrap the founder's staff account and deliver the one-time link privately:

   ```bash
   railway ssh --service api -- node dist/cli/staff-bootstrap.js --email <founder email> --name "<name>"
   ```

4. Check `https://<public host>/api/v1/health/ready`, `/healthz`, and the HSTS header on the admin host.

## Images and moderation

- Every file sits in the private bucket. The app and the console get 5-minute signed links (D-RW-03). Railway Buckets have no public access and no CDN; how public photos are served: P8 added the checked 302 route (D-P8-21); MB-2 adds the cacheable streamed route below.
- Every profile and portfolio image waits in the console's **Image review** queue until ops approve it (`MODERATION_PROVIDER=staff_review`, D-RW-04). Nothing is shown to others before that.

## Public image delivery (MB-2, OD-04 option A)

- **What changed.** Approved public photos and covers can be served as bytes, not only as 302s to signed links. `GET /api/v1/public/images/{fileId}/{variant}/{v}` answers the image with `Cache-Control: public, max-age=31536000, immutable` and an `ETag` (304 on `If-None-Match`). The web proxies it at `/images/{fileId}/{variant}/{v}` with the same headers. The versionless addresses keep working: `w400` and `w800` redirect (no-store) to the versioned path; `display` and `thumb` keep the P8 302 to a signed link while `settings.media.public_delivery.legacy_302_for` lists them (the seed does).
- **Version segment.** `v` is the first 8 hex characters of SHA-256 over the served derivative's `variants_meta` entry and the file row's `updated_at` (epoch ms). A re-encode, a new crop or any change to the row gives a new address; the old one answers 404, so a cached copy can never be wrong for long (D-MB2-08).
- **Every request re-checks eligibility.** A photo that is hidden, held, unpublished, or whose professional is no longer public answers 404 on the next uncached request. Under D-RW-03 objects stay in the private bucket and `files.visibility` stays `private`; "public" means the eligibility rule in `visibility.ts` (D-MB2-10).
- **Rollback without a deploy.** Set `settings.media.public_delivery` to `{"mode":"redirect","legacy_302_for":["display","thumb"]}`: every variant goes back to the P8 302 (versioned addresses then 302 too, after checking the version). Turn the new J-12 steps off with `settings.media.features.enabled = false`; files keep processing as before and J-33 fills the gaps later.
- **Caddy.** `infra/railway/Caddyfile` proxies `/api/*` and the web unchanged; `encode zstd gzip` applies Caddy's default text-like type list, which does not include `image/webp` or `image/jpeg`, so image bytes, `Cache-Control` and `ETag` pass through. Verified on staging with `curl -sI https://<edge-staging>/images/<id>/w400/<v>` once MB-2 is merged and deployed (pending).
- **Cloudflare (founder ops step, not automated).** Put the public host behind Cloudflare: proxied (orange cloud), cache level Standard, respect origin cache headers, and no "cache everything" rule on `/api/*` or on the console host. Cloudflare then keeps `/images/.../{v}` for a year. A privacy takedown of a formerly public image needs a Cloudflare purge by URL (the origin already answers 404); MB-6 removal requests will carry that step.
- **When to move to option B (Cloudflare R2).** Revisit when measured origin egress or API CPU for images becomes material, using the triggers in `TATVA-DOCS/21-AI-MOODBOARD-PLAN/09_INFRASTRUCTURE_AND_GPU_REQUIREMENTS.md` section 4. Option B adds the R2 origin to `IMAGE_ORIGINS`; option A needs no new origin.

## AI platform (MB-8, fake adapter only)

- **Off by default.** `settings.features.ai` is `{"enabled": false}` and `ai.routes` names only `fake`. With the flag off every `/api/v1/ai/*` route except `GET /ai/status` answers 503 `AI_DISABLED`, and the app registers no AI screens. Rollback is the flag; the migration (`0020_ai_platform`) is additive.
- **Queue `ai`.** J-30 (`j30-ai-run`, one job per run, attempts 1, the run retries inside itself at 5, 20 and 60 s), J-31 (`j31-ai-retention`, daily) and J-32 (`j32-ai-usage-reset`, daily) and the tag-suggest skeleton (`ai-tag-suggest`, only while `ai.tagging.enabled`) all run on `ai` in the `worker` service with concurrency 4 in total (D-MB8-12). Pausing: set `ai.kill_switch` to true; in-flight jobs finish or time out and nothing new starts.
- **ARD 03A (23 Nov 2026).** J-30 now enforces `ai.concurrency` per capability (a full capability moves its job to delayed for 3 s; the run stays `queued`), counts a use once (not again on a stalled re-run), signs input links for every provider attempt, and writes an untagged private master (`ai_master`, never served) beside each tagged output. **J-42** (`j42-ai-reaper`, every 5 minutes on the maintenance queue) ends runs that stopped moving for `ai.reaper.stale_minutes` (15) as `failed STALE_RUN` and returns their use. J-31 and J-15 skip any file a saved room, redesign, version or workspace row owns (`ai_file_is_owned_by_project`). Migration 0067 grants `tatva_worker` INSERT on `ai_run_outputs` (D-ARD-23) and `redesign_versions`; the per-member active-run index is now per capability (`ai_runs_one_active_per_cap_uq`) with the gateway cap `ai.max_active_runs_per_user` (3).
- **ARD 03B (23 Nov 2026), provider keys (names only).** Optional Railway variables, each registering one adapter only where it is set: `ANTHROPIC_API_KEY` (`anthropic`), `GEMINI_API_KEY` (`gemini`, default model `gemini-nano-banana-2.1`), `OPENAI_API_KEY` (`openai-image`, GPT Image edits; OpenAI may first require API Organization Verification, until then calls answer 403 and the feature shows "not set up"), `FAL_KEY` (`fal`, SAM 3 segmentation; member photos are never sent to it while its terms allow training on inputs). Set each on **both** `worker` (the adapter runs there) and `api` (preflight and the console Feature status page read presence only), then `railway redeploy` both. Seed 055 points `room_edit` at `openai-image` (fallback `gemini`), `room_segment` at `fal`, and moves `room_redesign` off the deprecated `gemini-2.5-flash-image` only when it still names that model. Capability switches stay off.
- **Variables (ARD 13, 25 Nov 2026: corrected; names only, never values).** The code reads exactly `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY` and `FAL_KEY` (`packages/ai/src/adapters.ts`); each registers one adapter only where it is set. `OPENAI_ORG_ID` and `OPENAI_PROJECT_ID` are not read by the code today and need not be set. There is no Vertex path: the old `AI_ANTHROPIC_API_KEY`, `AI_GEMINI_PROJECT`, `AI_GEMINI_LOCATION` and `AI_GEMINI_CREDENTIALS` names are read by nothing and must not be set (they remain only as comments in `apps/worker/.env.example`). **Both `api` and `worker` build the AI registry** (`apps/api/src/modules/ai/ai.module.ts`, `apps/worker/src/main.ts`): the API runs inline Claude steps (room reading intake, design spec, chat planning, prompt Improve) and reads presence for the console, the worker runs J-30 image steps. So `ANTHROPIC_API_KEY` is needed on both; `GEMINI_API_KEY`, `OPENAI_API_KEY` and `FAL_KEY` are needed on `worker` for image work and on `api` so the console and preflight show "set up". `DATABASE_URL_AI` (worker, optional) is a login in the `tatva_ai` group (migration 0013); empty falls back to `DATABASE_URL`. Rotating a key is replacing the variable and `railway redeploy` of each service that holds it; nothing caches a key on disk. The staff console AI settings page shows "Set up" or "Not set up" per adapter, never a value.
- **Geometry previews (AHS-P02.4, AHS-P02.9).** `geom-eval` runs on `ai` behind `features.part_model`. `geometry.executor_enabled` (seed 129, false everywhere) decides the executor: false builds "Simplified 3D" previews with `ts-box` and never starts the Manifold child; true uses Manifold. To stop every preview, add `geom_eval` to `ai.paused_capabilities` (or set `ai.kill_switch`); `part_model` there stops only Tatva AI proposal previews. The whole job is bounded by `ai.timeouts_ms.geom_eval` (10,000 ms when absent, an estimate). On `maintenance`, `geom-reaper` (every 5 minutes) fails rows left running past twice their timeout and `geom-cache-sweep` (daily) deletes failed or cancelled rows after 180 days and preview files unused for 30 days (estimates).
- **Staff controls.** No CLI: a super admin changes `ai.kill_switch`, `ai.paused_capabilities`, `ai.envelope_paise_month`, `ai.limits`, `ai.routes` and `ai.providers` through `POST /api/v1/admin/ai/settings` with an `X-Action-Reason` header; each change writes an `ai.settings_update` audit row. `GET /api/v1/admin/ai/runs` lists provenance; `include=output` needs `X-Access-Reason` and writes `ai.read_output`.
- **ARD 13 staff AI console (25 Nov 2026).** Console pages AI runs (with a run detail page: events timeline and request ids), AI metrics, AI settings and AI prompts. `POST /api/v1/admin/ai/settings` (super admin, `X-Action-Reason`, one transaction, audit `ai.settings_update` with before and after) now also takes `routes`, `providers`, `capabilities` and `prompt_activation`; `GET /admin/ai/settings`, `GET /admin/ai/prompts`, `GET /admin/ai/runs/:id` and `GET /admin/ai/metrics` are ops and super admin reads. The API settings cache is `SETTINGS_CACHE_MS` (invalidated on each write in that process); the worker reads AI settings at the start of every job, so a change reaches the next job without a restart. New prompt text is still added only through a seed reviewed in git. Every AI image output now goes through the configured `MODERATION_PROVIDER` (staging: `staff_review`, so outputs wait in the console image queue and cannot be shared, sent or exported until approved).
- **Spend.** `infra/load/sql/ai-cost.sql` (read-only) gives month spend by capability, provider and model and the envelope position. The envelope alert rule in Sentry is MB-11.

## Content library jobs (Track C Part 3, TC3.4)

- **J-35 `library-expiry-sweep`.** Hourly on the `maintenance` queue in the `worker` service, whatever `features.licensed_content` says: a published library asset whose own or licence expiry has passed moves to `expired` and its Studio design is hidden in the same transaction (D-TC-50). Nothing to configure.
- **J-34 `licence-review-sweep`.** Daily, unchanged schedule; still exits at once while `features.licensed_content` is off. When on, it also sends library assets on a licence past `review_due_at` back to `under_review`.
- **J-36 `j36-library-import`.** On demand from `POST /api/v1/admin/studio/library/import` (super admin, `X-Action-Reason`), one attempt, on `maintenance`. It refuses in production (`APP_ENV`, `RAILWAY_ENVIRONMENT_NAME` or `NODE_ENV`) and while `features.licensed_content` is off, on every environment in this Part. No real provider adapter exists and none is wired, so a run that passes the other gates ends `no_adapter`; each run writes one `library.import_run` audit row. Cap `library.import.max_per_run`, pace `limits.rate.library_import_per_hour` (both PROPOSED).
- **Provider keys: staging and local only, and not set.** `PIXABAY_API_KEY` and `OPENVERSE_TOKEN` are the names the licence dry run reads (`scripts/content/licence-dry-run.mjs`). No service reads them in this Part; do not set them on any Railway service, and never on production.

### Staging library pilot (Track C Part 3, TC3.5; D-TC-56)

`cli.js library-pilot` publishes one Tatva-owned test design so the walk shows the "Tatva editorial" label and the attribution footer without a staff sign-in. Run it once after the deploy that carries 0030, 0031 and seed 023, on the staging `api` service, as the migration owner (the same login the pre-deploy command uses):

```sh
railway ssh --service api --environment staging -- 'DATABASE_URL="$MIGRATE_DATABASE_URL" node node_modules/@tatva/db/dist/cli.js library-pilot'
```

It refuses before any read or write unless `APP_ENV=staging`, `RAILWAY_ENVIRONMENT_NAME=staging`, every host in `ADMIN_ORIGINS` is `edge-admin-staging-990c.up.railway.app` and `PUBLIC_WEB_URL`, when set, is `edge-staging-32ac.up.railway.app`. It makes the source "Tatva editorial", a `tatva-assignment` licence with the attribution text "Photo for Tatva (staging test image)", and one asset (`provider_asset_id = staging-pilot-1`) over a holder-owned copy of the repo's sample photo `balcony-plants-view`, then walks the core graph to `published` as the system actor with a reason on each move; the design is `is_seed`. It reads the photo from the image, never fetches anything and prints only row ids and counts. A second run changes nothing. Pass the remote command as one quoted string, as above: through `railway ssh`, a `sh -c '...'` wrapper loses its command and exits 0 with no output (found in TC3.6). Rollback: move the asset to `removed` in the console (Studio, Library), which hides its design.

## Studio search jobs (Track C Part 4b, TC4.3 and TC4.4)

- **J-37 `studio-search-popular`.** Daily on the `maintenance` queue in the `worker` service (D-TC-66, D-TC-67). It reads only the chip keys of `search_chips_used` events in `studio.search.popular_window_days`, drops keys below `studio.search.min_count` (the privacy floor, 5 in seed 024), writes the top `popular_limit` to `studio.search.popular` with counts rounded down to 10, and rebuilds `search_chip_pairs`, both in one transaction. Nothing to configure. To fill popular chips at once after a deploy, queue it once on the worker (TC4.7 staging smoke, job 5818).
- **J-38 `studio-colour-families`.** Hourly on the `maintenance` queue in the `worker` service, whatever `features.studio_facets` says (D-TC-69): measures colour families for the files of published Studio designs into `file_colour_families`, keeping families at or above `studio.facets.colour_min_share` (0.25 in seed 024), in batches of 500 files (PROPOSED). Nothing to configure.
- **Facet switch.** `features.studio_facets` is off in seed 024 and is on in staging only, through the api's `STAGING_FEATURES` (TC4-Q6 default). Production stays off until the founder answers it.

## Staff CLI (P14 7.5; MVP-D-110, MVP-D-119)

Functions without a console screen run as audited commands in the `api` service (locally: `pnpm --filter @tatva/api data:list ...` after a build). Every command takes `--by <staff email or id>` (an active staff member with the role shown) and, where shown, `--reason "<text>"` (C2 means at least 10 characters). Each prints a plain result; a refusal prints `CODE: message` and exits 1. Nothing personal is printed.

```bash
railway ssh --service api -- node dist/cli/data.js list --by <email> [--kind deletion] [--view in_grace|due|exceptions|stale_exports|failed]
railway ssh --service api -- node dist/cli/data.js resolve --by <email> --id <request id> --resolution resume|legal_hold|cancelled|completed_manually --reason "<text>" [--note "<text>"]
railway ssh --service api -- node dist/cli/data.js restore --by <email> --user <user id> --reason "<text>"
railway ssh --service api -- node dist/cli/audit.js --by <email> --reason "<text>" [--actor <id>] [--action user.suspend|report.*] [--entity user:<id>] [--from <ISO>] [--to <ISO>] [--limit 50] [--json]
railway ssh --service api -- node dist/cli/settings.js get --by <email> [--key moderation.sla_hours]
railway ssh --service api -- node dist/cli/settings.js set --by <email> --key <key> --value '<JSON>' --reason "<text>"
```

| Command | Who | Reason | Audit |
|---|---|---|---|
| `data:list` | Ops, Super admin | none | `data_request.list` |
| `data:resolve` | Ops: `resume` of a report-caused exception, `legal_hold` on an existing exception; Super admin: all | C1 `resume`; C2 the rest | `data_request.exception_resolve`, `data_request.cancel`, `data_request.complete_manual` |
| `account:restore` | Support, Ops, Super admin, inside the grace period | C1 | `deletion.restored_by_staff` |
| `audit:query` | Super admin | R | `audit.query` |
| `settings:get` | Ops, Super admin | none | none |
| `settings:set` | Super admin; `ai.*` keys use `POST /admin/ai/settings` | C2 for `maintenance`, `limits.*`, `verification.requirements`, `deletion.grace_days`; else C1 | `settings.update` |

The older commands keep their own scripts: `staff:cli`, `verification:cli` (revoke and reinstate), `safety:cli` and `notify-update:cli`. The maintenance switch is also on the console (`PUT /admin/settings/maintenance`, Super admin, C2). Running API processes read a changed setting within 60 seconds.

## Plan Studio beginner screens (BF-180)

The Plan Studio's switches live on the `web` service and are read by the server on each request, so a change needs only the redeploy that Railway starts when a variable changes (no rebuild).

| Variable (web) | staging (20 Nov 2026) | production | Effect |
|---|---|---|---|
| `PLAN_STUDIO` | `on` | unset (off) | The Plan Studio at `/studio/plan`; "not found" without it |
| `PLAN_STUDIO_SIMPLE` | `on` (BF-180, the founder's ask) | unset (off) | The beginner screens: "What would you like to build?", the conversation, the design cards, Simple mode |
| `PLAN_GENERATOR_V2` | unset (the registry default: on in staging, off in production, D-EC-01) | unset | Generator v2 |
| `PLAN_STUDIO_FURNITURE`, `PLAN_STUDIO_MODEL_PATH`, `WEB_MEMBER_SIGNIN` | unset (off) | unset (off) | Furniture (SD-28), the model path (MVP-D-003) and web sign-in stay off |

Smoke test: `node scripts/plan-beginner-staging-smoke.mjs --host edge-staging-32ac.up.railway.app` (refuses any other host, prints no header values). The browser journey against staging: `cd apps/web && PLAN_STUDIO_E2E=on PLAN_BEGINNER_E2E=on PLAN_E2E_BASE_URL=https://edge-staging-32ac.up.railway.app npx playwright test --project=plan-beginner-desktop --project=plan-beginner-phone plan-beginner-journey` (no local server starts; the journey saves only in the browser).

Rollback:
1. Back to the earlier Plan Studio screens: `railway variables --service web --environment staging --set PLAN_STUDIO_SIMPLE=off` (or delete the variable in the dashboard). Railway redeploys `web`; the smoke's `home-heading` step then fails, which is expected.
2. Hide the Plan Studio entirely: also set `PLAN_STUDIO=off`. `/studio/plan` answers "not found".

Neither step touches members' plans saved in their browsers, or any table. Never drop tables or delete versions to roll back.

## Realtime canvas service (G-16): proposed, not created

D-G-06 is decided as the default under master plan section 8.1, which also says that no new Railway service is created or deployed without the founder. The code is in `apps/realtime` and is tested locally. Nothing below is applied. Before applying it, write the note that section 13 of the G-16 prompt asks for: what runs, the measured memory, the hosting plan, and how to turn it off.

| Service | Built from | Start | Health check | Variables |
|---|---|---|---|---|
| `realtime` (proposed) | `infra/compose/Dockerfile.node` with `APP=realtime` (to be checked: the package is ESM) | `node dist/main.js` | `/healthz` | `PORT`, `API_INTERNAL_URL=http://api.railway.internal:4000`, `REALTIME_SECRET` (the same value as on `api`; `openssl rand -base64 32`), `PUBLIC_ORIGINS` (the web origins), `SENTRY_DSN`, optionally `REALTIME_MAX_MESSAGE_BYTES`, `REALTIME_MAX_CONNECTIONS_PER_DOCUMENT`, `REALTIME_IDLE_DISCONNECT_SECONDS` |

The `web` service needs `REALTIME_ORIGIN` (the service's `wss://` origin) so its Content-Security-Policy allows the connection. The `api` service also needs `REALTIME_SECRET` and `REALTIME_PUBLIC_URL` (for example `wss://<edge domain>/realtime`). Without both, `POST /api/v1/realtime/tickets` answers 503 and the canvas uses the save path.

The edge route, prepared but not added to `infra/railway/Caddyfile` (an unset upstream would stop the edge from starting):

```
handle_path /realtime* {
	reverse_proxy {$REALTIME_UPSTREAM}
}
```

To turn it off: switch `features.canvas_realtime` off, or unset `REALTIME_PUBLIC_URL` on `api`. Canvases fall back to the save path with no data loss, because Postgres holds every element.

Locally, after `infra/local/up.sh`: set `REALTIME_SECRET` and `REALTIME_PUBLIC_URL=ws://127.0.0.1:1234` for the API, and `API_INTERNAL_URL=http://127.0.0.1:4000` with the same secret in `apps/realtime/.env`, then run `pnpm --filter @tatva/realtime build` and `pnpm --filter @tatva/realtime dev`.

## Rollback

In Railway, open the service's Deployments and redeploy the previous successful deployment. For a code rollback across services, revert on `main` (staging) or move `production` back to the earlier commit.

## Restore

Postgres point-in-time recovery restores into a new service next to the source (Railway Backups tab); swap the connection variables to cut over. The timed restore drill (Q5) records how long this takes against the 4-hour target.

## Worker health check (G-26, prepared, not applied)

The worker can answer `GET /healthz` on an internal port: set `WORKER_HEALTH_PORT` (for example `8080`) on the worker service. It answers 200 with `{"status":"ready"}` when Valkey and the database answer, 503 with `degraded` otherwise, and the last heartbeat time (written to Valkey every 30 s). To use it as Railway's health check, set the service's health check path to `/healthz` and the port to the same value. Neither the variable nor the health check is set on Railway yet; the founder applies them when wanted.

## Manual deploy while CI is off

GitHub Actions does not run on this account (TD-69), so Railway skips the automatic deploys. Deploy a pushed commit by hand from a clean export:

1. `git archive <commit> | tar -x -C /tmp/deploy-<commit>` (a clean copy, nothing uncommitted).
2. In that folder, for each service: `railway link --project <project id> --environment <staging|production> --service <api|worker|web>`, then `railway up --service <service> --environment <env> --detach`.
3. Wait for each deployment to show SUCCESS (`railway deployment list --json`).
4. Check `/api/v1/health/ready` and `/api/v1/app/features` through the edge host, then the changed pages. Staging first, then production.

Never run `railway domain`: it creates a public domain.
