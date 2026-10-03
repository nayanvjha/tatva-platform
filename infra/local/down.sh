#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@16/bin}"
"$PG_BIN/pg_ctl" -D "$ROOT/.local/pg16" -m fast stop >/dev/null 2>&1 || true
valkey-cli -p 6380 shutdown nosave >/dev/null 2>&1 || true
pkill -f "weed server -dir=" >/dev/null 2>&1 || true
echo "stopped"
