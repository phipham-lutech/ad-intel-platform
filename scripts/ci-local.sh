#!/usr/bin/env bash
# Runs the jobs of .github/workflows/ci.yml on this machine: all of them, or only the ones named as arguments.
#   bash scripts/ci-local.sh [job...]
# It tests the commit at HEAD in its own checkout, never the working tree, so uncommitted changes are not covered.
# Postgres and Redis run in throwaway containers on free ports; the dev stack is not touched.
#   CI_LOCAL_DIR    checkout, build cache and logs (default ~/.cache/adintel-ci-local)
#   CI_LOCAL_BASE   the commits job checks CI_LOCAL_BASE..HEAD (default origin/development)
# A command added to ci.yml must be added here too: scripts/ci-workflow.test.mjs compares the two files.
set -u
# Every background step becomes its own process group, so an interrupted run can stop all of its children.
set -m

JOBS="commits repo-tooling backend rust frontend frontend-e2e generated-files db-migrations db-fact"

usage() {
  echo "usage: ci-local.sh [job...]"
  echo "jobs:  $JOBS"
}

SELECTED="$JOBS"
if [ "$#" -gt 0 ]; then
  for name in "$@"; do
    case "$name" in
      -h | --help)
        usage
        exit 0
        ;;
    esac
    case " $JOBS " in
      *" $name "*) ;;
      *)
        echo "unknown job: $name" >&2
        usage >&2
        exit 2
        ;;
    esac
  done
  SELECTED="$*"
fi

selected() {
  local name
  for name in "$@"; do
    case " $SELECTED " in *" $name "*) return 0 ;; esac
  done
  return 1
}

fail() {
  echo "FAIL  $*" >&2
  exit 1
}

# Git sets these inside a hook, and they would point the checkout's git commands at the wrong repository.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
# Settings of the caller's shell that would make a test run against something else than the containers below.
for name in $(compgen -e); do
  case "$name" in
    *DATABASE_URL | *REDIS_URL | R2_* | REQUIRE_INTEGRATION | ENV_FILE | KEEP_STACK | SKIP_SAMPLE | E2E_BASE_URL)
      unset "$name"
      ;;
  esac
done
export CI=true

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="${CI_LOCAL_DIR:-$HOME/.cache/adintel-ci-local}"
CHECKOUT="$WORK/checkout"
LOGS="$WORK/logs"
LOCK="$WORK/lock"
# Outside the checkout: ESLint walks Backend/target and fails when cargo removes a file under it.
export CARGO_TARGET_DIR="$WORK/target"
RUN_ID="adintel-ci-local-$$"
STARTED="$(date +%s)"
PIDS=""
OWNS_LOCK=0

# The test scripts remove their own stack. This is for a run stopped halfway, where `down` leaves `run` containers.
remove_stack() {
  docker ps -aq --filter "label=com.docker.compose.project=$1" | xargs -n 1 docker rm -fv >/dev/null 2>&1
  docker compose -p "$1" down -v >/dev/null 2>&1
}

cleanup() {
  local pid
  trap - EXIT INT TERM
  for pid in $PIDS; do kill -TERM -- "-$pid" 2>/dev/null; done
  [ -z "$PIDS" ] || wait
  if selected backend rust; then
    docker rm -fv "$RUN_ID-postgres" "$RUN_ID-redis" >/dev/null 2>&1
  fi
  if selected db-migrations; then remove_stack "$RUN_ID-catalog"; fi
  if selected db-fact; then remove_stack "$RUN_ID-fact"; fi
  [ "$OWNS_LOCK" -eq 0 ] || rm -rf "$LOCK"
}

for tool in git node pnpm; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is not installed"
done
if selected rust && ! command -v cargo >/dev/null 2>&1; then fail "cargo is not installed"; fi
if selected backend rust db-migrations db-fact && ! docker info >/dev/null 2>&1; then
  fail "docker is not running; backend, rust, db-migrations and db-fact need it"
fi

HEAD_SHA="$(git -C "$ROOT" rev-parse --verify HEAD)" || fail "cannot resolve HEAD in $ROOT"
if selected commits; then
  BASE_REF="${CI_LOCAL_BASE:-origin/development}"
  BASE_SHA="$(git -C "$ROOT" rev-parse --quiet --verify "$BASE_REF^{commit}")" || fail "cannot resolve $BASE_REF"
fi

mkdir -p "$WORK" || fail "cannot write to $WORK"
if ! mkdir "$LOCK" 2>/dev/null; then
  owner="$(cat "$LOCK/pid" 2>/dev/null)"
  if [ -z "$owner" ] || kill -0 "$owner" 2>/dev/null; then
    fail "another run (pid ${owner:-unknown}) uses $WORK; if there is none, delete $LOCK"
  fi
fi
echo "$$" >"$LOCK/pid"
OWNS_LOCK=1
trap cleanup EXIT
trap 'echo "interrupted" >&2; exit 130' INT TERM

rm -rf "$LOGS"
mkdir -p "$LOGS"

# step <job> <name> <directory> <command>: runs in the background when the job is selected, logs to <job>.<name>.log.
step() {
  local job="$1" id="$1.$2" dir="$3" command="$4"
  selected "$job" || return 0
  (
    begun="$(date +%s)"
    cd "$dir" && bash -ec "$command"
    code=$?
    echo "$code" >"$LOGS/$id.exit"
    [ "$code" -eq 0 ] && verdict="ok  " || verdict="FAIL"
    printf '%s  %-28s %4ss\n' "$verdict" "$id" "$(($(date +%s) - begun))" >&3
  ) 3>&1 >"$LOGS/$id.log" 2>&1 </dev/null &
  PIDS="$PIDS $!"
}

finish_steps() {
  [ -z "$PIDS" ] || wait
  PIDS=""
}

# Steps every later one depends on: stop at the first failure.
prepare() {
  local label="$1"
  shift
  if ! "$@" >"$LOGS/prepare.$label.log" 2>&1 </dev/null; then
    tail -n 30 "$LOGS/prepare.$label.log" >&2
    fail "prepare $label, see $LOGS/prepare.$label.log"
  fi
}

# Below the range the system hands out for outgoing connections, which could take the port before Docker binds it.
free_port() {
  node -e 'const attempt = () => {
    const port = 20000 + Math.floor(Math.random() * 12000);
    const server = require("net").createServer();
    server.once("error", attempt);
    server.listen(port, "0.0.0.0", () => server.close(() => console.log(port)));
  };
  attempt();'
}

# One directory kept between runs, so node_modules and the cargo target directory stay warm.
update_checkout() {
  [ -d "$CHECKOUT/.git" ] || git init -q "$CHECKOUT" || return 1
  git -C "$CHECKOUT" fetch -q --no-tags "$ROOT" HEAD &&
    git -C "$CHECKOUT" checkout -q --force --detach "$HEAD_SHA" &&
    git -C "$CHECKOUT" clean -fdq
}

install_packages() {
  (cd "$CHECKOUT/$1" && pnpm install --frozen-lockfile --prefer-offline)
}

start_services() {
  docker run -d --name "$RUN_ID-postgres" -p 127.0.0.1::5432 \
    -e POSTGRES_USER=adintel -e POSTGRES_PASSWORD=adintel_ci_password -e POSTGRES_DB=adintel postgres:17 &&
    docker run -d --name "$RUN_ID-redis" -p 127.0.0.1::6379 redis:7 || return 1
  # Over TCP: while the image initialises, its temporary server answers on the socket only.
  for _ in $(seq 1 60); do
    docker exec "$RUN_ID-postgres" pg_isready -h 127.0.0.1 -U adintel -d adintel && return 0
    sleep 1
  done
  return 1
}

migrate_test_database() {
  docker run --rm --network "container:$RUN_ID-postgres" -v "$CHECKOUT/Backend/db:/db" amacneil/dbmate:2.39.0 \
    --url "postgres://adintel:adintel_ci_password@127.0.0.1:5432/adintel_test?sslmode=disable" \
    --migrations-dir /db/migrations --no-dump-schema --wait up
}

echo "commit $(git -C "$ROOT" log -1 --format='%h %s' "$HEAD_SHA")"
if [ -n "$(git -C "$ROOT" status --porcelain)" ]; then
  echo "note   the working tree has uncommitted changes; they are not tested"
fi
if [ "$(node -p 'process.versions.node.split(".")[0]')" != "$(cat "$ROOT/.nvmrc")" ]; then
  echo "note   node $(node -v) differs from .nvmrc ($(cat "$ROOT/.nvmrc"))"
fi
echo "logs   $LOGS"

prepare checkout update_checkout
if selected commits repo-tooling; then prepare install-root install_packages .; fi
if selected backend generated-files; then prepare install-backend install_packages Backend; fi
if selected frontend frontend-e2e generated-files; then prepare install-frontend install_packages Frontend; fi
if selected frontend-e2e; then
  prepare chromium bash -c 'cd "$1" && pnpm exec playwright install chromium' _ "$CHECKOUT/Frontend"
fi

BACKEND="$CHECKOUT/Backend"
FRONTEND="$CHECKOUT/Frontend"
SERVICES=""
TEST_DATABASES=""
if selected backend rust; then
  prepare services start_services
  postgres="$(docker port "$RUN_ID-postgres" 5432/tcp | head -n 1)"
  redis="$(docker port "$RUN_ID-redis" 6379/tcp | head -n 1)"
  server="postgres://adintel:adintel_ci_password@localhost:${postgres##*:}"
  SERVICES="export DATABASE_URL='$server/adintel?sslmode=disable' REDIS_URL=redis://localhost:${redis##*:};"
  TEST_DATABASES="export TEST_REDIS_URL=redis://localhost:${redis##*:}/1"
  for name in TEST_DATABASE_URL ATTRIBUTES_TEST_DATABASE_URL ENRICHMENT_TEST_DATABASE_URL \
    LLM_GATEWAY_TEST_DATABASE_URL META_PULL_TEST_DATABASE_URL; do
    TEST_DATABASES="$TEST_DATABASES $name='$server/adintel_test?sslmode=disable'"
  done
  TEST_DATABASES="$TEST_DATABASES;"
fi
if selected backend; then
  prepare migrate migrate_test_database
  # dev-stack.test.mjs checks the Backend/.env of this machine, which git does not track. A link keeps its secrets in
  # one place.
  prepare env-link ln -sfn "$ROOT/Backend/.env" "$BACKEND/.env"
fi

# The generators rewrite files in the checkout, so nothing that reads those files runs next to them. The commits are
# read from the real repository: the checkout does not hold the base branch.
step commits check "$ROOT" "bash '$CHECKOUT/scripts/ci-check-commits.sh' ${BASE_SHA:-} $HEAD_SHA"
step repo-tooling format "$CHECKOUT" "pnpm format:check"
step repo-tooling hooks "$CHECKOUT" "pnpm test:hooks"
step repo-tooling ci "$CHECKOUT" "pnpm test:ci"
step generated-files drift "$CHECKOUT" "bash scripts/check-generated-drift.sh"
finish_steps

step backend lint "$BACKEND" "pnpm lint"
step backend typecheck "$BACKEND" "pnpm typecheck"
step backend format "$BACKEND" "pnpm format:check"
step frontend lint "$FRONTEND" "pnpm lint"
step frontend typecheck "$FRONTEND" "pnpm typecheck"
step frontend format "$FRONTEND" "pnpm format:check"
step frontend build "$FRONTEND" "pnpm build"
step rust fmt "$BACKEND" "cargo fmt --all -- --check"
step rust clippy "$BACKEND" "cargo clippy --workspace --all-targets --locked -- -D warnings"
finish_steps

step rust test "$BACKEND" "$SERVICES cargo test --workspace --locked"
step db-migrations test "$CHECKOUT" \
  "export COMPOSE_PROJECT_NAME=$RUN_ID-catalog POSTGRES_HOST_PORT=$(free_port); bash Backend/db/tests/catalog.test.sh"
step db-fact test "$CHECKOUT" \
  "export COMPOSE_PROJECT_NAME=$RUN_ID-fact POSTGRES_HOST_PORT=$(free_port); bash Backend/db/tests/fact.test.sh"
finish_steps

# Apart from the cargo build and from each other: these tests have time limits and fail on a loaded machine.
step frontend test "$FRONTEND" "pnpm test"
finish_steps

step backend test "$BACKEND" "$SERVICES $TEST_DATABASES pnpm test"
step frontend-e2e test "$FRONTEND" "export E2E_PORT=$(free_port); pnpm test:e2e"
finish_steps

failed=""
for log in "$LOGS"/*.log; do
  id="$(basename "$log" .log)"
  case "$id" in prepare.*) continue ;; esac
  if [ "$(cat "$LOGS/$id.exit" 2>/dev/null)" != "0" ]; then
    failed="$failed $id"
    echo
    echo "--- $id: last lines of $log"
    tail -n 40 "$log"
  fi
done

echo
elapsed="$(($(date +%s) - STARTED))s"
if [ -n "$failed" ]; then
  echo "FAIL  in $elapsed:$failed"
  exit 1
fi
echo "OK    in $elapsed: $SELECTED"
