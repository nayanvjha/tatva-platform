#!/usr/bin/env bash
# Starts local development services without Docker:
#   PostgreSQL 16 on 127.0.0.1:5433 (project-local cluster in .local/pg16, trust auth, loopback only)
#   Valkey on 127.0.0.1:6380 (data in .local/valkey)
#   SeaweedFS S3 on port 9002 as the local S3 stand-in (data in .local/seaweed; test-only
#   credentials in s3-identities.json; listens on all interfaces so a phone or emulator on this
#   machine's network can upload). MinIO's open-source server was archived in 2025 (D-P5-05).
# CI uses the postgres:16 and valkey service containers instead (.github/workflows/ci.yml).
set -euo pipefail
# macOS: the postmaster refuses to start without a valid locale in the environment.
export LC_ALL="${LC_ALL:-en_US.UTF-8}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@16/bin}"
PGDATA="$ROOT/.local/pg16"
VK_DIR="$ROOT/.local/valkey"
S3_DIR="$ROOT/.local/seaweed"
mkdir -p "$ROOT/.local" "$VK_DIR" "$S3_DIR"

if [ ! -f "$PGDATA/PG_VERSION" ]; then
  "$PG_BIN/initdb" -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 --locale=C >/dev/null
  {
    echo "listen_addresses = '127.0.0.1'"
    echo "port = 5433"
    echo "timezone = 'UTC'"
    echo "unix_socket_directories = '$PGDATA'"
  } >> "$PGDATA/postgresql.conf"
fi
if ! "$PG_BIN/pg_isready" -h 127.0.0.1 -p 5433 >/dev/null 2>&1; then
  "$PG_BIN/pg_ctl" -D "$PGDATA" -l "$ROOT/.local/pg16.log" -w start >/dev/null
fi
"$PG_BIN/psql" -h 127.0.0.1 -p 5433 -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='tatva'" | grep -q 1 \
  || "$PG_BIN/createdb" -h 127.0.0.1 -p 5433 -U postgres tatva

if ! valkey-cli -p 6380 ping >/dev/null 2>&1; then
  valkey-server --port 6380 --bind 127.0.0.1 --dir "$VK_DIR" --daemonize yes \
    --logfile "$ROOT/.local/valkey.log" --save "" --appendonly no >/dev/null
fi
for _ in $(seq 1 25); do valkey-cli -p 6380 ping >/dev/null 2>&1 \&\& break; sleep 0.2; done
s3_up() { [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:9002/)" != 000 ]; }
if ! s3_up; then
  # Double fork so the server outlives this script's shell (weed has no daemon flag).
  (nohup weed server -dir="$S3_DIR" -ip=127.0.0.1 -ip.bind=0.0.0.0 -master.port=9333 \
    -volume.port=8085 -filer.port=8888 -s3 -s3.port=9002 \
    -volume.max=100 -master.volumeSizeLimitMB=64 \
    -s3.config="$ROOT/infra/local/s3-identities.json" > "$ROOT/.local/seaweed.log" 2>&1 &)
  for _ in $(seq 1 60); do s3_up && break; sleep 0.5; done
fi
echo "postgres: postgres://postgres@127.0.0.1:5433/tatva"
echo "valkey:   redis://127.0.0.1:6380"
echo "s3:       http://127.0.0.1:9002 (SeaweedFS; buckets are created by the API on boot in local)"
