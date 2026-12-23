#!/usr/bin/env bash
# Applies every migration on a throwaway Postgres 17, runs catalog.test.sql, rolls every migration back,
# checks the schema is empty, then applies and tests again. Uses its own compose project and volume.
#   COMPOSE_PROJECT_NAME   compose project (default adintel-catalog-test)
#   POSTGRES_HOST_PORT     host port for postgres (default 55432)
#   KEEP_STACK=1           leave the stack running afterwards
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "$TESTS_DIR/../.." && pwd)"
TEST_PROJECT="${COMPOSE_PROJECT_NAME:-adintel-catalog-test}"
TEST_PORT="${POSTGRES_HOST_PORT:-55432}"
export ENV_FILE="${ENV_FILE:-$BACKEND_DIR/.env.example}"

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
# The env file names the dev stack's project and port. The test's own must win, or the cleanup's `down -v` would
# remove the dev database volume.
export COMPOSE_PROJECT_NAME="$TEST_PROJECT"
export POSTGRES_HOST_PORT="$TEST_PORT"

COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$BACKEND_DIR/docker-compose.yml")
MIGRATE=(bash "$BACKEND_DIR/scripts/dev-migrate.sh")

cleanup() {
  if [ "${KEEP_STACK:-0}" != "1" ]; then
    "${COMPOSE[@]}" --profile migrate down -v --remove-orphans >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

psql_run() {
  "${COMPOSE[@]}" exec -T postgres \
    psql -v ON_ERROR_STOP=1 -q -U "${POSTGRES_USER:-adintel}" -d "${POSTGRES_DB:-adintel}" "$@"
}

run_checks() {
  psql_run -o /dev/null <"$TESTS_DIR/catalog.test.sql"
}

migration_count() {
  find "$BACKEND_DIR/db/migrations" -maxdepth 1 -name '*.sql' | wc -l | tr -d ' '
}

user_table_count() {
  psql_run -At -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'"
}

"${COMPOSE[@]}" up -d --wait postgres

echo "== up =="
"${MIGRATE[@]}" up
echo "== schema checks =="
run_checks

echo "== down all ($(migration_count) migrations) =="
for _ in $(seq 1 "$(migration_count)"); do
  "${MIGRATE[@]}" down >/dev/null
done
remaining="$(user_table_count)"
if [ "$remaining" != "0" ]; then
  echo "FAIL: $remaining tables left after rolling back every migration" >&2
  exit 1
fi
echo "OK    full rollback leaves no tables"

echo "== up again =="
"${MIGRATE[@]}" up
run_checks
echo "OK    up, test, down, up cycle"
