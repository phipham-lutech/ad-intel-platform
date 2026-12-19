#!/usr/bin/env bash
# Host development on top of compose.local.yml: Docker keeps Postgres, Redis, Floci, migrations and data-core; api,
# workers and the web run on this machine, so a code change needs no image build. Only the web reloads on save.
# Usage: dev.sh infra | backend | web | data-core | migrate | status
# infra     starts the Docker services above and stops the api, workers, web and edge containers, so the host processes
#           are the only ones consuming the queues. `local.sh up` brings the full Docker stack back.
# backend   builds the packages and apps, then runs api (:3102) and workers (:3001). No reload on save: Ctrl+C and run
#           it again to apply a change.
# web       runs Vite against the host api (http://localhost:5173), with the MSW mocks off.
# data-core stops the data-core container and runs it with cargo, for work on the Rust crate.
# migrate   rebuilds the migrations image and applies new migrations.
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$(cd "$DEPLOY_DIR/.." && pwd)"
FRONTEND_DIR="$(cd "$BACKEND_DIR/../Frontend" && pwd)"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/.env.local}"
HOST_ENV="$DEPLOY_DIR/host-dev.env"
# Real credentials stay in this untracked file; it is read after HOST_ENV, so its values win.
HOST_ENV_LOCAL="$DEPLOY_DIR/host-dev.env.local"
WAIT_TIMEOUT="${LOCAL_WAIT_TIMEOUT:-900}"
DRY_RUN="${LOCAL_DRY_RUN:-0}"
INFRA_SERVICES=(postgres redis floci r2-init migrate data-core)
APP_CONTAINERS=(api workers web edge)
TS_PACKAGES=(--filter './packages/*' --filter @adintel/api --filter @adintel/workers)

usage() {
  sed -n '2,11p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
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

cmd_backend() {
  cd "$BACKEND_DIR"
  run pnpm "${TS_PACKAGES[@]}" run build
  if [ "$DRY_RUN" = "1" ]; then
    printf '+ node --env-file=%s --env-file-if-exists=%s apps/%s/dist/main.js\n' "$HOST_ENV" "$HOST_ENV_LOCAL" api "$HOST_ENV" "$HOST_ENV_LOCAL" workers
    return 0
  fi
  trap 'kill 0' EXIT
  trap 'exit 130' INT TERM
  node --env-file="$HOST_ENV" --env-file-if-exists="$HOST_ENV_LOCAL" apps/api/dist/main.js &
  node --env-file="$HOST_ENV" --env-file-if-exists="$HOST_ENV_LOCAL" apps/workers/dist/main.js &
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
    printf '+ cargo run -p data-core -- --role=all (env from %s)\n' "$HOST_ENV"
    return 0
  fi
  # The container comes back however cargo ends (Ctrl+C, a compile error, a crash), so the api never loses data-core.
  trap 'echo "starting the data-core container again"; compose start data-core' EXIT
  trap 'exit 130' INT TERM
  (
    set -a
    # shellcheck disable=SC1090
    . "$HOST_ENV"
    if [ -f "$HOST_ENV_LOCAL" ]; then . "$HOST_ENV_LOCAL"; fi
    set +a
    exec cargo run -p data-core -- --role=all
  ) || true
}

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
