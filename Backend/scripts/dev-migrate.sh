#!/usr/bin/env bash
# Runs `dbmate up` through compose. An empty migrations directory is treated as success, because dbmate
# exits with "no migration files found" in that case. Extra arguments are passed to dbmate (default: up).
set -u

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-}"
if [ -z "$ENV_FILE" ]; then
  if [ -f "$BACKEND_DIR/.env" ]; then ENV_FILE="$BACKEND_DIR/.env"; else ENV_FILE="$BACKEND_DIR/.env.example"; fi
fi

ARGS=("$@")
if [ "${#ARGS[@]}" -eq 0 ]; then ARGS=(up); fi

if [ "${ARGS[0]}" = "up" ] && ! find "$BACKEND_DIR/db/migrations" -maxdepth 1 -name '*.sql' | grep -q .; then
  echo "no migration files in db/migrations, nothing to apply"
  exit 0
fi

exec docker compose --env-file "$ENV_FILE" -f "$BACKEND_DIR/docker-compose.yml" --profile migrate run --rm dbmate "${ARGS[@]}"
