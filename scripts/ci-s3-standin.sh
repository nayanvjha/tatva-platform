#!/usr/bin/env bash
# S3 stand-in for the file tests in CI (SeaweedFS; the same test-only identities as local).
set -euo pipefail
IMAGE=chrislusf/seaweedfs:4.48
# Docker Hub sometimes answers 500 for a while; retry the pull before failing the job.
for attempt in 1 2 3 4 5; do
  docker pull -q "$IMAGE" && break
  [ "$attempt" = 5 ] && { echo "could not pull $IMAGE after 5 attempts" >&2; exit 1; }
  sleep $((attempt * 10))
done
docker run -d --name s3 -p 9002:8333 \
  -v "$PWD/infra/local/s3-identities.json:/etc/s3-identities.json:ro" \
  "$IMAGE" server -s3 -s3.config=/etc/s3-identities.json \
  -volume.max=100 -master.volumeSizeLimitMB=64
for _ in $(seq 1 60); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:9002/)" != 000 ] && exit 0
  sleep 1
done
docker logs s3
exit 1
