#!/usr/bin/env bash
# Local CI on this Mac (W0.01). See scripts/local-ci.mjs for flags.
set -euo pipefail
cd "$(dirname "$0")/.."
exec node scripts/local-ci.mjs "$@"
