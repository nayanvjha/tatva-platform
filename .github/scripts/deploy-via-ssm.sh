#!/bin/bash
# Sends infra/compose (compose.yaml, Caddyfile, deploy.sh) to the box through SSM and runs
# deploy.sh for one release, then waits for the result and prints the remote output.
# Required env: AWS_REGION INSTANCE_ID RELEASE ECR_REGISTRY IMAGE_PREFIX SECRET_PREFIX
#               DB_ENDPOINT DB_MASTER_SECRET_ARN PUBLIC_HOST ADMIN_HOST
set -euo pipefail

for v in AWS_REGION INSTANCE_ID RELEASE ECR_REGISTRY IMAGE_PREFIX SECRET_PREFIX DB_ENDPOINT \
  DB_MASTER_SECRET_ARN PUBLIC_HOST ADMIN_HOST; do
  [ -n "${!v:-}" ] || { echo "missing $v" >&2; exit 1; }
done

bundle=$(tar -C infra/compose -czf - compose.yaml Caddyfile deploy.sh | base64 -w0)
settings=$(printf 'AWS_REGION=%q\nECR_REGISTRY=%q\nIMAGE_PREFIX=%q\nSECRET_PREFIX=%q\nDB_ENDPOINT=%q\nDB_MASTER_SECRET_ARN=%q\nPUBLIC_HOST=%q\nADMIN_HOST=%q\n' \
  "$AWS_REGION" "$ECR_REGISTRY" "$IMAGE_PREFIX" "$SECRET_PREFIX" "$DB_ENDPOINT" "$DB_MASTER_SECRET_ARN" "$PUBLIC_HOST" "$ADMIN_HOST" | base64 -w0)

params=$(jq -n --arg b "$bundle" --arg s "$settings" --arg r "$RELEASE" '{commands: [
  "set -euo pipefail",
  "install -d -m 750 /opt/tatva /opt/tatva/env",
  ("echo " + $b + " | base64 -d | tar -xz -C /opt/tatva"),
  ("echo " + $s + " | base64 -d > /opt/tatva/deploy.env"),
  "chmod 600 /opt/tatva/deploy.env",
  ("/opt/tatva/deploy.sh " + $r)
], executionTimeout: ["1800"]}')

id=$(aws ssm send-command --region "$AWS_REGION" --instance-ids "$INSTANCE_ID" \
  --document-name AWS-RunShellScript --comment "tatva deploy $RELEASE" \
  --parameters "$params" --query Command.CommandId --output text)
echo "SSM command $id"

while true; do
  sleep 10
  status=$(aws ssm get-command-invocation --region "$AWS_REGION" --command-id "$id" \
    --instance-id "$INSTANCE_ID" --query Status --output text 2>/dev/null || echo Pending)
  case "$status" in
    Pending | InProgress | Delayed) continue ;;
    *) break ;;
  esac
done

aws ssm get-command-invocation --region "$AWS_REGION" --command-id "$id" --instance-id "$INSTANCE_ID" \
  --query '[StandardOutputContent, StandardErrorContent]' --output text
[ "$status" = Success ]
