# Deploying Tatva (Railway)

Tatva runs on Railway in the Southeast Asia (Singapore) region (D-RW-01). The AWS design (Terraform, EC2 with Docker Compose, ECR, SSM, Rekognition, CloudFront) was retired on 15 Oct 2026; it stays in git history before that date.

## Shape

One Railway project, `tatva`, with two environments, `staging` and `production`. Each environment has:

| Service | Built from | What it does |
|---|---|---|
| `edge` | `infra/railway/edge.json` (Caddy) | The only public service. Gets the public and admin domains. Sends `/api/*` to `api` and everything else to `web` over Railway's private network (D-RW-02) |
| `api` | `infra/railway/api.json` (`infra/compose/Dockerfile.node`, build variable `APP=api`) | NestJS API. Its pre-deploy command runs migrations and seeds as the database owner before the new release starts |
| `worker` | `infra/railway/worker.json` (`Dockerfile.node`, `APP=worker`) | BullMQ jobs: J-09, J-10, J-12, J-15 |
| `web` | `infra/railway/web.json` (`infra/compose/Dockerfile.web`) | Public profile pages and the admin console, chosen by `Host` |
| `Postgres` | Railway Postgres template, image pinned to `postgres-ssl:16` (the template defaults to 18) | No public address. Switch on point-in-time recovery in the Backups tab |
| `Redis` | Railway Redis template (Redis 8.2, password required, no `maxmemory`, so nothing is evicted) | Queues, rate limits, session cache. `VALKEY_URL` points at it |
| `files` bucket | Railway Bucket | Private object storage for every file, both the private and media roles (D-RW-03) |

Staging was created on 15 Oct 2026: project `tatva`, environment `staging` with `Postgres`, `Redis` and the `files` bucket, all in Singapore. In each service's settings, set "Config file path" to its `infra/railway/<service>.json`. The files pin the region (`asia-southeast1-eqsg3a`), health checks and restart policy.

## Flow

1. A push to `main` runs `ci` and `images` in GitHub Actions.
2. The `staging` environment is connected to `main` with "Wait for CI" on, so Railway builds and deploys only after the checks pass. Railway builds each service from its Dockerfile in the repository.
3. The `api` pre-deploy command migrates and seeds. If it fails, the deploy stops and the previous release keeps serving.
4. Health checks: `api` on `/api/v1/health/ready`, `web` on `/healthz`. A release that fails its health check never receives traffic.
5. Production is connected to the `production` branch [PROPOSED, D-RW-06]. Promote by fast-forwarding `production` to a commit already proven on staging: `git push origin <sha>:production`.

Migrations stay expand-only: a release adds tables and columns and never drops or renames in the same release, so a rollback to the previous deployment still runs.

## Variables per environment

Set in Railway (sealed for secrets). Use variable references for anything Railway provides, for example `${{Postgres.DATABASE_URL}}`, `${{files.ENDPOINT}}`. Generate keys with a CSPRNG (`openssl rand -hex 32`, `openssl rand -base64 32`) and never print them.

| Service | Variables |
|---|---|
| `api` | `APP=api` (build), `APP_ENV`, `PORT=4000`, `DATABASE_URL` (login role `tatva_api`, `sslmode=require`), `MIGRATE_DATABASE_URL` (the Postgres owner, used only by the pre-deploy command), `VALKEY_URL`, `TRUST_PROXY_HOPS=2` (Railway proxy, then the edge), `SENTRY_DSN` (required in production; optional on staging until a Sentry project exists), `OTP_HMAC_KEY`, `SMS_PROVIDER` (`msg91` once DLT templates exist; until then staging uses `disabled` and members cannot sign in, D-RW-08), `MSG91_*`, `STAFF_SECRET_KEY`, `STAFF_SECRET_KEY_VERSION`, `ADMIN_ORIGINS` (`https://<admin host>`), `S3_PROVIDER=railway`, `S3_REGION=auto`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PRIVATE_BUCKET` and `S3_MEDIA_BUCKET` (both the bucket's `BUCKET` value) |
| `worker` | `APP=worker` (build), `APP_ENV`, `DATABASE_URL` (login role `tatva_worker_svc`), `VALKEY_URL`, `SENTRY_DSN`, `MODERATION_PROVIDER=staff_review`, the same `S3_*` as `api` |
| `web` | `APP_ENV`, `PORT=3000`, `PUBLIC_HOST`, `ADMIN_HOST`, `PUBLIC_INDEXING=off`, `API_INTERNAL_URL=http://api.railway.internal:4000`, `IMAGE_ORIGINS=https://*.storageapi.dev` (the bucket host that serves signed image links) |
| `edge` | `API_UPSTREAM=api.railway.internal:4000`, `WEB_UPSTREAM=web.railway.internal:3000` |

## First deploy of an environment

1. Create the services and the bucket, set the variables, deploy. The first `api` deploy runs migrations `0001` to `0006` and the seeds.
2. Create the least-privilege login roles once (D-RW-05). The database has no public address, so run `psql` inside the Postgres container. Generate two passwords, store them as variables on the Postgres service (`TATVA_API_DB_PASSWORD`, `TATVA_WORKER_DB_PASSWORD`), copy the contents of `infra/railway/bootstrap-roles.sql` into the session, and run:

   ```bash
   railway ssh --service Postgres
   psql -U "$PGUSER" -d "$PGDATABASE" -v api_password="$TATVA_API_DB_PASSWORD" -v worker_password="$TATVA_WORKER_DB_PASSWORD"
   ```

   Then set `api` `DATABASE_URL` to `postgresql://tatva_api:${{Postgres.TATVA_API_DB_PASSWORD}}@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}?sslmode=require` and `worker` likewise with `tatva_worker_svc`.
3. Bootstrap the founder's staff account and deliver the one-time link privately:

   ```bash
   railway ssh --service api -- node dist/cli/staff-bootstrap.js --email <founder email> --name "<name>"
   ```

4. Check `https://<public host>/api/v1/health/ready`, `/healthz`, and the HSTS header on the admin host.

## Images and moderation

- Every file sits in the private bucket. The app and the console get 5-minute signed links (D-RW-03). Railway Buckets have no public access and no CDN; public profile photos (P6, P8) will use longer signed links or a cache in front, decided when P6 is built.
- Every profile and portfolio image waits in the console's **Image review** queue until ops approve it (`MODERATION_PROVIDER=staff_review`, D-RW-04). Nothing is shown to others before that.

## Rollback

In Railway, open the service's Deployments and redeploy the previous successful deployment. For a code rollback across services, revert on `main` (staging) or move `production` back to the earlier commit.

## Restore

Postgres point-in-time recovery restores into a new service next to the source (Railway Backups tab); swap the connection variables to cut over. The timed restore drill (Q5) records how long this takes against the 4-hour target.
