#!/usr/bin/env bash
# Runs the whole AdIntel stack on this machine with compose.local.yml (no VPS, no Cloudflare account).
# Usage: local.sh up | down | reset | ps | logs [SERVICE] | admin EMAIL NAME | config
# up builds every image and waits until all services are healthy; the app is then on http://localhost:8080.
# admin creates the first admin user; it reads the password from ADMIN_PASSWORD or asks for it.
# reset stops the stack and deletes its volumes (Postgres, Redis, Floci data). Optional overrides: ENV_FILE
# (default deploy/.env.local when it exists), LOCAL_HTTP_PORT, LOCAL_POSTGRES_PORT, LOCAL_REDIS_PORT.
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$DEPLOY_DIR/compose.local.yml"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/.env.local}"
WAIT_TIMEOUT="${LOCAL_WAIT_TIMEOUT:-900}"
DRY_RUN="${LOCAL_DRY_RUN:-0}"

usage() {
  sed -n '2,7p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

compose() {
  local args=(-f "$COMPOSE_FILE")
  if [ -f "$ENV_FILE" ]; then
    args+=(--env-file "$ENV_FILE")
  fi
  if [ "$DRY_RUN" = "1" ]; then
    printf '+ docker compose %s\n' "$*"
    return 0
  fi
  docker compose "${args[@]}" "$@"
}

cmd_admin() {
  [ "$#" -eq 2 ] || usage
  local env_args=()
  if [ -n "${ADMIN_PASSWORD:-}" ]; then
    env_args=(-e ADMIN_PASSWORD)
  fi
  compose run --rm --no-deps ${env_args[@]+"${env_args[@]}"} api \
    node dist/modules/iam/auth/cli/create-admin.cli.js --email "$1" --name "$2"
}

COMMAND="${1:-}"
if [ "$#" -gt 0 ]; then
  shift
fi
case "$COMMAND" in
  up)
    compose up -d --build --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT"
    compose ps
    printf '\nAdIntel is up on http://localhost:%s\n' "${LOCAL_HTTP_PORT:-8080}"
    ;;
  down) compose down --remove-orphans ;;
  reset) compose down --remove-orphans --volumes ;;
  ps) compose ps ;;
  logs) compose logs --tail 200 -f "$@" ;;
  config) compose config ;;
  admin) cmd_admin "$@" ;;
  *) usage ;;
esac
