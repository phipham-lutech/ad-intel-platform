#!/usr/bin/env bash
# Verifies the local dev stack: Postgres, Redis, R2 emulator bucket and dbmate.
set -u

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-}"
if [ -z "$ENV_FILE" ]; then
  if [ -f "$BACKEND_DIR/.env" ]; then ENV_FILE="$BACKEND_DIR/.env"; else ENV_FILE="$BACKEND_DIR/.env.example"; fi
fi

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$BACKEND_DIR/docker-compose.yml")
FAILURES=0

report() {
  if [ "$1" -eq 0 ]; then
    echo "OK    $2"
  else
    echo "FAIL  $2"
    FAILURES=$((FAILURES + 1))
  fi
}

check_postgres() {
  "${COMPOSE[@]}" exec -T postgres pg_isready -U "${POSTGRES_USER:-adintel}" -d "${POSTGRES_DB:-adintel}" >/dev/null 2>&1
}

check_redis() {
  [ "$("${COMPOSE[@]}" exec -T redis redis-cli ping 2>/dev/null | tr -d '\r')" = "PONG" ]
}

list_buckets() {
  if command -v aws >/dev/null 2>&1; then
    AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
      AWS_DEFAULT_REGION="${R2_REGION:-us-east-1}" aws s3 ls --endpoint-url "$R2_ENDPOINT" 2>/dev/null
  else
    curl -fsS --aws-sigv4 "aws:amz:${R2_REGION:-us-east-1}:s3" --user "$R2_ACCESS_KEY_ID:$R2_SECRET_ACCESS_KEY" \
      "$R2_ENDPOINT/" 2>/dev/null
  fi
}

check_bucket() {
  list_buckets | grep -q "$R2_BUCKET_RAW"
}

check_dbmate() {
  "${COMPOSE[@]}" --profile migrate run --rm dbmate status >/dev/null 2>&1
}

check_postgres
report $? "postgres accepts connections (pg_isready)"
check_redis
report $? "redis answers PONG"
check_bucket
report $? "bucket $R2_BUCKET_RAW visible at $R2_ENDPOINT"
check_dbmate
report $? "dbmate status runs against the empty migrations directory"

if [ "$FAILURES" -gt 0 ]; then
  echo "$FAILURES check(s) failed"
  exit 1
fi
echo "all checks passed"
