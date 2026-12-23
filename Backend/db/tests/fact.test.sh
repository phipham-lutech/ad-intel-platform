#!/usr/bin/env bash
# Applies every migration on a throwaway Postgres 17, runs fact.test.sql, loads about 1M sample rows and checks the
# Cost Export plan (fact.explain.sql), rolls every migration back, checks the schema is empty, then applies and tests
# again. Uses its own compose project and volume.
#   COMPOSE_PROJECT_NAME   compose project (default adintel-fact-test)
#   POSTGRES_HOST_PORT     host port for postgres (default 55433)
#   KEEP_STACK=1           leave the stack running afterwards
#   SKIP_SAMPLE=1          skip the 1M row load and the plan check
set -euo pipefail

TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$(cd "$TESTS_DIR/../.." && pwd)"
TEST_PROJECT="${COMPOSE_PROJECT_NAME:-adintel-fact-test}"
TEST_PORT="${POSTGRES_HOST_PORT:-55433}"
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
  psql_run -o /dev/null <"$TESTS_DIR/fact.test.sql"
}

migration_count() {
  find "$BACKEND_DIR/db/migrations" -maxdepth 1 -name '*.sql' | wc -l | tr -d ' '
}

wait_ready() {
  for _ in $(seq 1 60); do
    if psql_run -At -c "SELECT 1" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "FAIL: postgres is not accepting connections" >&2
  return 1
}

migrate_with_retry() {
  local attempt
  for attempt in 1 2 3; do
    if "${MIGRATE[@]}" "$@" >/dev/null; then
      return 0
    fi
    echo "retry: migrate $* failed (attempt $attempt), waiting for postgres" >&2
    wait_ready
  done
  "${MIGRATE[@]}" "$@"
}

user_table_count() {
  psql_run -At -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'"
}

"${COMPOSE[@]}" up -d --wait postgres

echo "== up =="
"${MIGRATE[@]}" up
echo "== schema checks =="
run_checks
echo "OK    fact schema checks"

if [ "${SKIP_SAMPLE:-0}" != "1" ]; then
  echo "== sample data (about 1M rows) =="
  psql_run <"$TESTS_DIR/fact.sample.sql"
  echo "== cost export plan =="
  psql_run <"$TESTS_DIR/fact.explain.sql"
fi

# The 1M row load leaves checkpoint and autovacuum work behind; wait until postgres accepts connections again.
wait_ready
echo "== down all ($(migration_count) migrations) =="
for _ in $(seq 1 "$(migration_count)"); do
  migrate_with_retry down
done
remaining="$(user_table_count)"
if [ "$remaining" != "0" ]; then
  echo "FAIL: $remaining tables left after rolling back every migration" >&2
  exit 1
fi
leftover="$(psql_run -At -c "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'")"
if [ "$leftover" != "0" ]; then
  echo "FAIL: $leftover functions left after rolling back every migration" >&2
  exit 1
fi
echo "OK    full rollback leaves no tables or functions"

echo "== up again =="
"${MIGRATE[@]}" up
run_checks
echo "OK    up, test, down, up cycle"
