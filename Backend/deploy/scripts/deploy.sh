#!/usr/bin/env bash
# Deploys the AdIntel stack with compose.prod.yml on one host.
# Usage: deploy.sh up [--no-backup] | rollback [TAG] | down | ps | logs [SERVICE] | backup | lifecycle
#        deploy.sh restore [--key K | --file DUMP] [--production]   (DUMP on this host: .sql, .sql.gz or .dump)
#        deploy.sh create-admin EMAIL NAME (password from ADMIN_PASSWORD or prompt)
#        deploy.sh cost-consumer create --name N --ip IP[,IP] --store ID[,ID] | list | revoke --name N
# Environment: ENV_FILE (default Backend/.env, mode 600), ADINTEL_RELEASE_TAG (default: short git commit),
# COMPOSE_FILES (colon separated, default compose.prod.yml), DEPLOY_STATE_DIR,
# DEPLOY_PULL_BASE_IMAGES=0 (offline build), DEPLOY_DRY_RUN=1 (print, do not run).
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ENV_FILE:-$DEPLOY_DIR/../.env}"
COMPOSE_FILES="${COMPOSE_FILES:-$DEPLOY_DIR/compose.prod.yml}"
STATE_DIR="${DEPLOY_STATE_DIR:-${XDG_STATE_HOME:-${HOME:-$DEPLOY_DIR}/.local/state}/adintel-deploy}"
DRY_RUN="${DEPLOY_DRY_RUN:-0}"
WAIT_TIMEOUT="${DEPLOY_WAIT_TIMEOUT:-420}"
PULL_BASE_IMAGES="${DEPLOY_PULL_BASE_IMAGES:-1}"

usage() {
  sed -n '2,9p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

fail() {
  printf 'deploy: %s\n' "$*" >&2
  exit 1
}

file_mode() {
  stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"
}

preflight() {
  [ -f "$ENV_FILE" ] || fail "env file $ENV_FILE not found; copy .env.example to .env and fill it in"
  case "$(file_mode "$ENV_FILE")" in
    600 | 400) ;;
    *) fail "env file $ENV_FILE must not be readable by group or others; run: chmod 600 $ENV_FILE" ;;
  esac
}

env_value() {
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

compose() {
  local args=(--env-file "$ENV_FILE") file project
  project="${COMPOSE_PROJECT_NAME:-$(env_value COMPOSE_PROJECT_NAME)}"
  if [ -n "$project" ]; then
    args+=(-p "$project")
  fi
  local -a files
  IFS=: read -ra files <<<"$COMPOSE_FILES"
  for file in "${files[@]}"; do
    args+=(-f "$file")
  done
  if [ "$DRY_RUN" = "1" ]; then
    printf '+ ADINTEL_TAG=%s docker compose %s\n' "$ADINTEL_TAG" "$*"
    return 0
  fi
  ADINTEL_TAG="$ADINTEL_TAG" docker compose "${args[@]}" "$@"
}

release_tag() {
  if [ -n "${ADINTEL_RELEASE_TAG:-}" ]; then
    printf '%s' "$ADINTEL_RELEASE_TAG"
    return
  fi
  git -C "$DEPLOY_DIR" rev-parse --short=12 HEAD 2>/dev/null ||
    fail "set ADINTEL_RELEASE_TAG, this is not a git checkout"
}

read_state() {
  cat "$STATE_DIR/$1" 2>/dev/null || true
}

write_state() {
  if [ "$DRY_RUN" = "1" ]; then
    return 0
  fi
  mkdir -p "$STATE_DIR"
  printf '%s\n' "$2" >"$STATE_DIR/$1"
}

postgres_running() {
  if [ "$DRY_RUN" = "1" ]; then
    [ "${DEPLOY_DRY_RUN_POSTGRES_UP:-0}" = "1" ]
    return
  fi
  compose ps --status running --services 2>/dev/null | grep -x postgres >/dev/null
}

record_release() {
  local current
  current="$(read_state current)"
  if [ -n "$current" ] && [ "$current" != "$1" ]; then
    write_state previous "$current"
  fi
  write_state current "$1"
}

cmd_up() {
  local backup=1
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --no-backup) backup=0 ;;
      *) usage ;;
    esac
    shift
  done
  ADINTEL_TAG="$(release_tag)"
  compose config --quiet
  if [ "$DRY_RUN" != "1" ]; then
    ENV_FILE="$ENV_FILE" COMPOSE_FILES="$COMPOSE_FILES" bash "$DEPLOY_DIR/scripts/check-ports.sh" --quiet
  fi
  if [ "$PULL_BASE_IMAGES" = "1" ]; then
    compose build --pull
  else
    compose build
  fi
  if [ "$backup" -eq 0 ]; then
    echo "deploy: --no-backup given, skipping the pre-deploy backup; the restore point is the last backup on R2"
  elif postgres_running; then
    compose run --rm --no-deps backup /opt/backup/backup.sh --kind predeploy --label "before-$ADINTEL_TAG"
  else
    echo "deploy: postgres is not running yet, skipping the pre-deploy backup (first install)"
  fi
  compose up -d --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT"
  record_release "$ADINTEL_TAG"
  compose ps
}

cmd_rollback() {
  ADINTEL_TAG="${1:-$(read_state previous)}"
  [ -n "$ADINTEL_TAG" ] || fail "no previous release recorded; pass the tag: deploy.sh rollback TAG"
  compose config --quiet
  compose up -d --no-build --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT"
  record_release "$ADINTEL_TAG"
  compose ps
}

cmd_backup() {
  ADINTEL_TAG="$(read_state current)"
  ADINTEL_TAG="${ADINTEL_TAG:-$(release_tag)}"
  compose run --rm --no-deps backup /opt/backup/backup.sh --kind daily
}

cmd_restore() {
  ADINTEL_TAG="$(read_state current)"
  ADINTEL_TAG="${ADINTEL_TAG:-$(release_tag)}"
  local production=0 has_key=0 file=""
  local run_args=(--rm --no-deps) restore_args=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --file)
        [ -n "${2:-}" ] || fail "--file needs the path of a dump file"
        file="$2"
        shift 2
        continue
        ;;
      --key) has_key=1 ;;
      --production) production=1 ;;
    esac
    restore_args+=("$1")
    shift
  done
  if [ -n "$file" ]; then
    [ "$has_key" -eq 0 ] || fail "use either --key (a backup on R2) or --file (a dump on this host)"
    [ -f "$file" ] && [ -r "$file" ] || fail "dump file $file not found or not readable"
    case "$file" in
      *.sql | *.sql.gz | *.dump) ;;
      *) fail "dump file $file must end in .sql, .sql.gz or .dump" ;;
    esac
    # Piped in rather than mounted: the container user could not read a dump that only root may read.
    exec <"$file"
    run_args+=(-T)
    restore_args=(--stdin "$(basename "$file")" ${restore_args[@]+"${restore_args[@]}"})
  fi
  set -- ${restore_args[@]+"${restore_args[@]}"}
  if [ "$production" -eq 1 ]; then
    compose stop api workers data-core
    if ! compose run "${run_args[@]}" -e RESTORE_CONFIRM=overwrite-production backup /opt/backup/restore.sh "$@"; then
      printf 'deploy: restore failed; the live database was not replaced. Restarting the stack on it.\n' >&2
      compose up -d --no-build --wait --wait-timeout "$WAIT_TIMEOUT" ||
        fail "restore failed and the stack did not come back; run: bash scripts/deploy.sh rollback $ADINTEL_TAG"
      fail "restore failed; the stack runs on the unchanged database. Check the restore log above and retry."
    fi
    compose up -d --no-build --wait --wait-timeout "$WAIT_TIMEOUT"
  else
    compose run "${run_args[@]}" backup /opt/backup/restore.sh "$@"
  fi
}

cmd_lifecycle() {
  ADINTEL_TAG="$(read_state current)"
  ADINTEL_TAG="${ADINTEL_TAG:-$(release_tag)}"
  compose run --rm --no-deps -e R2_ADMIN_ACCESS_KEY_ID -e R2_ADMIN_SECRET_ACCESS_KEY backup \
    /opt/backup/apply-lifecycle.sh
}

cmd_create_admin() {
  [ "$#" -eq 2 ] || usage
  ADINTEL_TAG="$(read_state current)"
  ADINTEL_TAG="${ADINTEL_TAG:-$(release_tag)}"
  local env_args=()
  if [ -n "${ADMIN_PASSWORD:-}" ]; then
    env_args=(-e ADMIN_PASSWORD)
  fi
  compose run --rm --no-deps ${env_args[@]+"${env_args[@]}"} api \
    node dist/modules/iam/auth/cli/create-admin.cli.js --email "$1" --name "$2"
}

# Runs in the data-core image, which holds EXPORT_SECRET_KEY and the code that opens the signing secrets.
cmd_cost_consumer() {
  [ "$#" -ge 1 ] || usage
  ADINTEL_TAG="$(read_state current)"
  ADINTEL_TAG="${ADINTEL_TAG:-$(release_tag)}"
  compose run --rm --no-deps data-core cost-consumer "$@"
}

COMMAND="${1:-}"
if [ "$#" -gt 0 ]; then
  shift
fi
case "$COMMAND" in
  up | rollback | down | ps | logs | backup | restore | lifecycle | create-admin | cost-consumer) ;;
  *) usage ;;
esac
preflight

case "$COMMAND" in
  up) cmd_up "$@" ;;
  rollback) cmd_rollback "$@" ;;
  backup) cmd_backup ;;
  restore) cmd_restore "$@" ;;
  lifecycle) cmd_lifecycle ;;
  create-admin) cmd_create_admin "$@" ;;
  cost-consumer) cmd_cost_consumer "$@" ;;
  down | ps | logs)
    ADINTEL_TAG="$(read_state current)"
    ADINTEL_TAG="${ADINTEL_TAG:-$(release_tag)}"
    compose "$COMMAND" "$@"
    ;;
esac
