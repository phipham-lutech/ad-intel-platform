#!/usr/bin/env bash
# Fails when contracts/openapi.yaml does not match what the NestJS api code generates.
set -euo pipefail

exec "$(dirname "${BASH_SOURCE[0]}")/openapi-generate.sh" --check
