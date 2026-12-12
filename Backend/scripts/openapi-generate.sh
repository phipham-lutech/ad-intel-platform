#!/usr/bin/env bash
# Regenerates contracts/openapi.yaml from the NestJS api code.
set -euo pipefail

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$BACKEND_DIR"

pnpm --filter "@adintel/api..." --silent build
node apps/api/dist/openapi/cli.js "$@"
