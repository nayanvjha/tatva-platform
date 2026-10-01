#!/bin/bash
# Runs ON the box (sent by .github/scripts/deploy-via-ssm.sh through SSM; never by hand over SSH,
# which does not exist). Usage: deploy.sh <release-sha>. Reads non-secret settings from
# /opt/tatva/deploy.env (written by the same SSM command) and secrets from Secrets Manager.
#
# Order: env files from Secrets Manager -> pull -> migrate (one-off) -> up -d -> health checks.
# On a failed health check the previous release is started again and the script exits 1.
# Migrations are expand-only (columns and tables are added, never dropped or renamed in the same
# release), so the previous release still runs against the migrated schema.
set -euo pipefail

RELEASE="${1:?release sha required}"
cd /opt/tatva
# shellcheck disable=SC1091
source ./deploy.env # AWS_REGION ECR_REGISTRY IMAGE_PREFIX SECRET_PREFIX DB_ENDPOINT DB_MASTER_SECRET_ARN PUBLIC_HOST ADMIN_HOST

umask 077
secret() { aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$1" --query SecretString --output text; }

for name in api worker web; do
  secret "$SECRET_PREFIX/$name" | jq -r 'to_entries[] | "\(.key)=\(.value)"' > "env/$name.env"
done

# The migration owner connection is built from the RDS-managed master secret (rotated by RDS),
# so the owner password is never copied into a second secret.
owner=$(secret "$DB_MASTER_SECRET_ARN")
user=$(jq -r '.username' <<<"$owner")
pass=$(jq -r '.password | @uri' <<<"$owner")
printf 'DATABASE_URL=postgres://%s:%s@%s:5432/tatva?sslmode=require\n' "$user" "$pass" "$DB_ENDPOINT" > env/migrate.env
unset owner pass

aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$ECR_REGISTRY" >/dev/null

PREVIOUS=$(cat release 2>/dev/null || true)
export ECR_REGISTRY IMAGE_PREFIX PUBLIC_HOST ADMIN_HOST
export RELEASE

docker compose pull api worker web
docker compose run --rm migrate

healthy() {
  for _ in $(seq 1 30); do
    api=$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q api)" 2>/dev/null || echo none)
    web=$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q web)" 2>/dev/null || echo none)
    worker=$(docker inspect --format '{{.State.Running}}' "$(docker compose ps -q worker)" 2>/dev/null || echo false)
    if [ "$api" = healthy ] && [ "$web" = healthy ] && [ "$worker" = true ]; then return 0; fi
    sleep 4
  done
  return 1
}

docker compose up -d --remove-orphans
if healthy; then
  echo "$RELEASE" > release
  docker image prune -f >/dev/null
  echo "deployed $RELEASE"
  exit 0
fi

echo "release $RELEASE failed its health checks" >&2
docker compose logs --tail 80 api web worker >&2 || true
if [ -n "$PREVIOUS" ] && [ "$PREVIOUS" != "$RELEASE" ]; then
  RELEASE="$PREVIOUS"
  export RELEASE
  docker compose up -d --remove-orphans
  if healthy; then echo "rolled back to $PREVIOUS" >&2; else echo "rollback to $PREVIOUS also unhealthy" >&2; fi
fi
exit 1
