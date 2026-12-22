#!/usr/bin/env bash
# Host development on top of compose.local.yml: Docker keeps Postgres, Redis, migrations and data-core; api,
# workers and the web run on this machine, so a code change needs no image build. Only the web reloads on save.
# Usage: dev.sh infra | backend | web | data-core | migrate | status
# infra     starts the Docker services above and stops the api, workers, web and edge containers, so the host processes
#           are the only ones consuming the queues. `local.sh up` brings the full Docker stack back.
# backend   builds the packages and apps, then runs api (:3102) and workers (:3001). No reload on save: Ctrl+C and run
#           it again to apply a change. Ctrl+C waits until both have exited: the workers stop taking jobs and give
#           the job in flight SHUTDOWN_GRACE_SECONDS (default 20) before closing by force, and BullMQ hands that job
#           to the next worker. A second Ctrl+C, or LOCAL_STOP_TIMEOUT seconds (default 60), kills them. It will not
#           start while api or workers of this checkout are still running from an earlier run.
# web       runs Vite against the host api (http://localhost:5173), with the MSW mocks off.
# data-core stops the data-core container and runs it with cargo, for work on the Rust crate.
# migrate   rebuilds the migrations image and applies new migrations.
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
FRONTEND_DIR="$(cd "$BACKEND_DIR/../Frontend" && pwd)"
# One env file for every process and for compose: Backend/.env (gitignored). Nothing else is read.
ENV_FILE="${ENV_FILE:-$BACKEND_DIR/.env}"
WAIT_TIMEOUT="${LOCAL_WAIT_TIMEOUT:-900}"
DRY_RUN="${LOCAL_DRY_RUN:-0}"
INFRA_SERVICES=(postgres redis migrate data-core)
APP_CONTAINERS=(api workers web edge)
TS_PACKAGES=(--filter './packages/*' --filter @adintel/api --filter @adintel/workers)
STOP_TIMEOUT="${LOCAL_STOP_TIMEOUT:-60}"
BACKEND_PIDS=()
STOP_FORCE=0

usage() {
  sed -n '2,14p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

run() {
  if [ "$DRY_RUN" = "1" ]; then
    printf '+ %s\n' "$*"
    return 0
  fi
  "$@"
}

compose() {
  local args=(-f "$DEPLOY_DIR/compose.local.yml" -f "$DEPLOY_DIR/compose.dev.yml")
  if [ -f "$ENV_FILE" ]; then
    args+=(--env-file "$ENV_FILE")
  fi
  run docker compose "${args[@]}" "$@"
}

cmd_infra() {
  compose up -d --wait --wait-timeout "$WAIT_TIMEOUT" "${INFRA_SERVICES[@]}"
  compose stop "${APP_CONTAINERS[@]}"
  compose ps
}

# Working directory of a process, or nothing when it cannot be read.
cwd_of() {
  local pid="$1"
  if [ -d "/proc/$pid" ]; then
    readlink "/proc/$pid/cwd" 2>/dev/null || true
  else
    lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' || true
  fi
}

# PIDs of api and workers started from this checkout (cwd is Backend/) that are still alive.
backend_pids_running() {
  local app pid
  for app in api workers; do
    for pid in $(pgrep -f "apps/$app/dist/main\.js" 2>/dev/null || true); do
      if [ "$(cwd_of "$pid")" = "$BACKEND_DIR" ]; then
        echo "$pid"
      fi
    done
  done
}

# A worker that was stopped keeps draining its job in flight, and a second set would take jobs from the same queues
# with the old code, so a new run waits for the old one instead of racing it.
refuse_if_backend_running() {
  local running
  running="$(backend_pids_running | tr '\n' ' ')"
  if [ -n "${running// /}" ]; then
    echo "api or workers of an earlier run are still running (PID ${running% })," >&2
    echo "probably finishing the job in flight. Wait for them to exit, or stop them with: kill ${running% }" >&2
    return 1
  fi
}

# Sends SIGTERM to the given PIDs and returns once none is left. The workers close their queues gracefully, which
# takes as long as the job in flight, so this waits instead of leaving them behind. A second Ctrl+C, or STOP_TIMEOUT
# seconds, sends SIGKILL to what is still alive.
stop_processes() {
  [ "$#" -gt 0 ] || return 0
  local pid waited=0 alive
  STOP_FORCE=0
  trap 'STOP_FORCE=1' INT TERM HUP
  for pid in "$@"; do
    kill -TERM "$pid" 2>/dev/null || true
  done
  while :; do
    alive=()
    for pid in "$@"; do
      if kill -0 "$pid" 2>/dev/null; then
        alive+=("$pid")
      fi
    done
    if [ "${#alive[@]}" -eq 0 ]; then
      return 0
    fi
    if [ "$STOP_FORCE" = "1" ] || [ "$waited" -ge "$STOP_TIMEOUT" ]; then
      echo "killing what is still running (PID ${alive[*]})" >&2
      kill -KILL "${alive[@]}" 2>/dev/null || true
      sleep 1
      return 0
    fi
    if [ "$waited" -gt 0 ] && [ $((waited % 10)) -eq 0 ]; then
      echo "waiting for PID ${alive[*]} to exit (finishing the job in flight); Ctrl+C again to kill" >&2
    fi
    sleep 1
    waited=$((waited + 1))
  done
}

stop_backend() {
  trap - EXIT
  stop_processes "${BACKEND_PIDS[@]}"
}

cmd_backend() {
  cd "$BACKEND_DIR"
  if [ "$DRY_RUN" != "1" ]; then
    refuse_if_backend_running || exit 1
  fi
  run pnpm "${TS_PACKAGES[@]}" run build
  if [ "$DRY_RUN" = "1" ]; then
    printf '+ node --env-file=%s apps/%s/dist/main.js\n' "$ENV_FILE" api "$ENV_FILE" workers
    return 0
  fi
  trap stop_backend EXIT
  # HUP is what closing the terminal sends: the script stays to wait for the workers instead of dying before them.
  trap 'exit 130' INT TERM HUP
  node --env-file="$ENV_FILE" apps/api/dist/main.js &
  BACKEND_PIDS+=("$!")
  node --env-file="$ENV_FILE" apps/workers/dist/main.js &
  BACKEND_PIDS+=("$!")
  wait
}

cmd_web() {
  cd "$FRONTEND_DIR"
  run env VITE_USE_MOCKS=false pnpm dev
}

# Homebrew's rustup is keg-only, so its cargo is often missing from PATH; look there and in ~/.cargo/bin too.
find_cargo() {
  local dir
  for dir in "" /opt/homebrew/opt/rustup/bin /usr/local/opt/rustup/bin "$HOME/.cargo/bin"; do
    if [ -z "$dir" ] && command -v cargo >/dev/null 2>&1; then
      return 0
    fi
    if [ -n "$dir" ] && [ -x "$dir/cargo" ]; then
      PATH="$dir:$PATH"
      return 0
    fi
  done
  return 1
}

cmd_data_core() {
  # Checked before the container stops, so a missing toolchain never leaves data-core down.
  if [ "$DRY_RUN" != "1" ] && ! find_cargo; then
    echo "cargo not found: install Rust (brew install rustup && rustup default stable) or add cargo to PATH" >&2
    exit 1
  fi
  compose stop data-core
  cd "$BACKEND_DIR"
  if [ "$DRY_RUN" = "1" ]; then
    printf '+ cargo run -p data-core -- --role=all (env from %s)\n' "$ENV_FILE"
    return 0
  fi
  # The container comes back however cargo ends (Ctrl+C, a compile error, a crash), so the api never loses data-core.
  trap 'echo "starting the data-core container again"; compose start data-core' EXIT
  trap 'exit 130' INT TERM
  (
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
    exec cargo run -p data-core -- --role=all
  ) || true
}

# Sourcing the file (the tests do) defines the functions without running a command.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  COMMAND="${1:-}"
  case "$COMMAND" in
    infra) cmd_infra ;;
    backend) cmd_backend ;;
    web) cmd_web ;;
    data-core) cmd_data_core ;;
    migrate) compose up --build --no-deps migrate ;;
    status) compose ps ;;
    *) usage ;;
  esac
fi
