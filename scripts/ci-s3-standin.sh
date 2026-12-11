#!/usr/bin/env bash
# S3 stand-in for the file tests in CI (SeaweedFS; the same test-only identities as local).
set -euo pipefail
docker run -d --name s3 -p 9002:8333 \
  -v "$PWD/infra/local/s3-identities.json:/etc/s3-identities.json:ro" \
  chrislusf/seaweedfs:4.48 server -s3 -s3.config=/etc/s3-identities.json \
  -volume.max=100 -master.volumeSizeLimitMB=64
for _ in $(seq 1 60); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:9002/)" != 000 ] && exit 0
  sleep 1
done
docker logs s3
exit 1
