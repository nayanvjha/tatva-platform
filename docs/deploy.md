# Deploying Tatva

Workflows: `.github/workflows/deploy-staging.yml` and `promote-production.yml`. Both are inert until their repository variable is `true`. No long-lived AWS keys: GitHub OIDC assumes the deploy role Terraform creates.

## Flow

1. A push to `main` runs `ci`. When it is green, `deploy-staging` builds the arm64 images for that commit, tags them with the full commit SHA and pushes them to the staging registry.
2. `.github/scripts/deploy-via-ssm.sh` sends `infra/compose/{compose.yaml,Caddyfile,deploy.sh}` to the box through SSM and runs `deploy.sh <sha>`:
   - env files are written from Secrets Manager (`tatva-<env>/{api,worker,web}`, mode 600); the migration owner's connection is built from the RDS-managed master secret;
   - `docker compose pull`, then `docker compose run --rm migrate`;
   - `docker compose up -d`, then health checks (api and web container health, worker running);
   - on failure the previous release is started again and the job fails.
3. The workflow then checks `https://<public host>/api/v1/health/ready`, `/healthz` and the HSTS header on the admin host.
4. Production: run `promote-production` by hand with a SHA already on staging. The staging images are copied by digest into the production registry (never rebuilt), then deployed the same way. The `production` GitHub environment requires a reviewer.

Migrations are expand-only: a release adds tables and columns and never drops or renames in the same release, so the previous release still runs after a rollback.

## GitHub settings

Repository variables:

| Variable | Value |
|---|---|
| `STAGING_ENABLED` | `true` once staging is applied and its secrets are written |
| `PRODUCTION_ENABLED` | `true` once production is applied |

Environment variables (`staging` and `production` environments), from `terraform output`:

| Variable | Source |
|---|---|
| `ROLE_ARN` | `deploy_role_arn` |
| `INSTANCE_ID` | `instance_id` |
| `ECR_REGISTRY` | `ecr_registry` |
| `IMAGE_PREFIX` | `image_prefix` (`tatva-staging` or `tatva-production`) |
| `SECRET_PREFIX` | same as `IMAGE_PREFIX` |
| `DB_ENDPOINT` | `db_endpoint` |
| `DB_MASTER_SECRET_ARN` | `db_master_secret_arn` |
| `PUBLIC_HOST`, `ADMIN_HOST` | the host names passed to Terraform |
| `SOURCE_IMAGE_PREFIX` | production only: `tatva-staging` |

The `production` environment must have required reviewers and be limited to `main`.

## Secrets (written once per environment, never in the repository)

Each secret is a JSON object of environment variables:

| Secret | Keys |
|---|---|
| `tatva-<env>/api` | `APP_ENV`, `PORT`, `DATABASE_URL` (application role, `sslmode=require`), `LOG_LEVEL`, `TRUST_PROXY_HOPS=1`, `SENTRY_DSN`, `OTP_HMAC_KEY`, `SMS_PROVIDER` (`msg91` only once DLT templates exist), `MSG91_*`, `STAFF_SECRET_KEY`, `STAFF_SECRET_KEY_VERSION`, `ADMIN_ORIGINS`, `S3_REGION=ap-south-1`, `S3_PRIVATE_BUCKET`, `S3_MEDIA_BUCKET` (Terraform outputs `private_bucket`, `media_bucket`; no S3 keys or endpoint: the instance role signs) |
| `tatva-<env>/worker` | `APP_ENV`, `DATABASE_URL`, `LOG_LEVEL`, `SENTRY_DSN`, `S3_REGION=ap-south-1`, `S3_PRIVATE_BUCKET`, `S3_MEDIA_BUCKET`, `MODERATION_PROVIDER=rekognition` |
| `tatva-<env>/web` | `APP_ENV`, `PUBLIC_HOST`, `ADMIN_HOST`, `PUBLIC_INDEXING=off`, `API_INTERNAL_URL=http://api:4000` |

`VALKEY_URL` and `RELEASE` are set by `compose.yaml`. Generate keys with a CSPRNG (`openssl rand -hex 32`, `openssl rand -base64 32`) and never print them.

## First deploy and the founder's admin account

After the first green deploy, run on the box through SSM:

```bash
cd /opt/tatva && docker compose run --rm api node dist/cli/staff-bootstrap.js --email <founder email> --name "<name>"
```

The command prints a one-time setup link; deliver it to the founder privately.

## Rollback by hand

Run `deploy-staging` with `workflow_dispatch` on an older commit, or on the box: `cd /opt/tatva && RELEASE=<sha> docker compose up -d` after exporting the variables in `deploy.env`.
