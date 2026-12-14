#!/usr/bin/env bash
# Local rehearsal of the production deployment on this machine, with no VPS and no Cloudflare account involved:
# builds every image, starts compose.prod.yml together with compose.rehearsal.yml (Floci stands in for R2), checks the
# health endpoints through Caddy TLS, takes a backup, restores it twice (scratch database and over the live one),
# applies the lifecycle rules, deploys release B with an extra migration, rolls back to A and restores the pre-deploy
# dump over the migrated schema (tier-2 rollback), scans every image for secrets and tears everything down.
# Usage: bash tests/rehearsal.sh        (from anywhere; needs docker, openssl, curl)
# Environment: REHEARSAL_PROJECT (default adintel-ops003), REHEARSAL_HTTP_PORT (18480), REHEARSAL_HTTPS_PORT (18443),
# DEPLOY_PULL_BASE_IMAGES=1 pulls base images before building, REHEARSAL_KEEP=1 keeps the stack and the env file.
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="${REHEARSAL_PROJECT:-adintel-ops003}"
HTTP_PORT="${REHEARSAL_HTTP_PORT:-18480}"
HTTPS_PORT="${REHEARSAL_HTTPS_PORT:-18443}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/adintel-rehearsal.XXXXXX")"
ENV_FILE="$WORK/.env.prod"
TAG_A="rehearsal-a"
TAG_B="rehearsal-b"
SERVICES=(web api workers data-core migrate backup)
BASE="https://localhost:$HTTPS_PORT"
FAILURES=0

export ENV_FILE
export COMPOSE_FILES="$DEPLOY_DIR/compose.prod.yml:$DEPLOY_DIR/compose.rehearsal.yml"
export COMPOSE_PROJECT_NAME="$PROJECT"
export DEPLOY_STATE_DIR="$WORK/state"
export DEPLOY_PULL_BASE_IMAGES="${DEPLOY_PULL_BASE_IMAGES:-0}"

step() { printf '\n== %s\n' "$*"; }
pass() { printf 'PASS  %s\n' "$*"; }
fail() {
  printf 'FAIL  %s\n' "$*"
  FAILURES=$((FAILURES + 1))
}

check() {
  local description="$1"
  shift
  if "$@" >/dev/null 2>&1; then pass "$description"; else fail "$description"; fi
}

env_value() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }

set_var() {
  local key="$1" value="$2" next="$ENV_FILE.next"
  awk -v key="$key" -v value="$value" 'BEGIN { FS = OFS = "=" } $1 == key { print key "=" value; next } { print }' \
    "$ENV_FILE" >"$next"
  mv "$next" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
}

current_tag() { cat "$DEPLOY_STATE_DIR/current"; }

compose() {
  ADINTEL_TAG="${ADINTEL_TAG:-$(current_tag)}" docker compose --env-file "$ENV_FILE" -p "$PROJECT" \
    -f "$DEPLOY_DIR/compose.prod.yml" -f "$DEPLOY_DIR/compose.rehearsal.yml" "$@"
}

deploy() { bash "$DEPLOY_DIR/scripts/deploy.sh" "$@"; }

psql_value() {
  compose exec -T postgres \
    sh -c 'psql --no-psqlrc --quiet --tuples-only --no-align -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$0"' "$1" |
    tr -d '[:space:]'
}

edge_code() {
  curl --silent --show-error --insecure --max-time 15 --output /dev/null --write-out '%{http_code}' "$@"
}

edge_body() {
  curl --silent --show-error --insecure --max-time 15 "$BASE$1"
}

edge_has() {
  edge_body "$1" | grep -q -- "$2"
}

http_redirects() {
  [ "$(edge_code "http://localhost:$HTTP_PORT/")" = "308" ]
}

hsts_present() {
  curl --silent --insecure --max-time 15 --head "$BASE/" | grep -qi '^strict-transport-security:'
}

running_image_has_tag() {
  docker ps --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" \
    --format '{{.Image}}' | grep -q ":$2\$"
}

service_status() {
  docker ps --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" \
    --format '{{.Status}}'
}

published_services() {
  docker ps --filter "label=com.docker.compose.project=$PROJECT" \
    --format '{{.Label "com.docker.compose.service"}} {{.Ports}}' | grep -- '->' | awk '{print $1}' | sort -u |
    tr '\n' ' '
}

r2_in_backup_container() {
  compose run --rm --no-deps backup bash -c ". /opt/backup/lib.sh; use_backup_credentials; $1"
}

cleanup() {
  if [ "${REHEARSAL_KEEP:-0}" = "1" ]; then
    echo "keeping stack $PROJECT and $WORK (REHEARSAL_KEEP=1)"
    return
  fi
  step "tear down"
  ADINTEL_TAG="$TAG_A" compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  local service tag
  docker image rm "adintel/leaky:$TAG_A" >/dev/null 2>&1 || true
  for tag in "$TAG_A" "$TAG_B"; do
    for service in "${SERVICES[@]}"; do
      docker image rm "adintel/$service:$tag" >/dev/null 2>&1 || true
    done
  done
  rm -rf "$WORK"
}
trap cleanup EXIT

step "prepare env file in $WORK"
cp "$DEPLOY_DIR/prod.env.example" "$ENV_FILE"
chmod 600 "$ENV_FILE"
set_var COMPOSE_PROJECT_NAME "$PROJECT"
set_var SITE_ADDRESS localhost
set_var ACME_EMAIL rehearsal@example.com
set_var CADDY_HTTP_PORT "$HTTP_PORT"
set_var CADDY_HTTPS_PORT "$HTTPS_PORT"
set_var POSTGRES_PASSWORD "$(openssl rand -hex 24)"
set_var REDIS_PASSWORD "$(openssl rand -hex 24)"
set_var R2_ENDPOINT http://floci:4566
set_var R2_ACCOUNT_ID rehearsal-account
set_var R2_REGION us-east-1
set_var R2_ACCESS_KEY_ID "rehearsal$(openssl rand -hex 6)"
set_var R2_SECRET_ACCESS_KEY "$(openssl rand -hex 24)"
set_var R2_BACKUP_ACCESS_KEY_ID "$(env_value R2_ACCESS_KEY_ID)"
set_var R2_BACKUP_SECRET_ACCESS_KEY "$(env_value R2_SECRET_ACCESS_KEY)"
set_var R2_BUCKET_RAW adintel-raw-rehearsal
set_var R2_BUCKET_BACKUP adintel-backup-rehearsal
set_var CREDENTIAL_ENCRYPTION_KEY "$(openssl rand -base64 32)"
set_var DATA_CORE_INTERNAL_TOKEN "$(openssl rand -hex 24)"
set_var TWO_FACTOR_ENCRYPTION_KEY "$(openssl rand -base64 32)"
placeholders_left() { grep -v '^#' "$ENV_FILE" | grep -q CHANGE_ME; }
if placeholders_left; then
  fail "env file still has a CHANGE_ME value"
else
  pass "env file has no CHANGE_ME value left"
fi

step "release A: deploy.sh up on an empty host (first install)"
ADINTEL_RELEASE_TAG="$TAG_A" deploy up

step "every service is healthy and only caddy publishes ports"
for service in postgres redis api workers data-core web caddy backup floci; do
  state="$(service_status "$service")"
  case "$state" in
    *"(healthy)"*) pass "$service is healthy" ;;
    *) fail "$service is not healthy: ${state:-not running}" ;;
  esac
done
published="$(published_services)"
check "only caddy publishes host ports (published: $published)" test "$published" = "caddy "

step "edge: TLS, routing and the /internal block"
check "GET /healthz through Caddy TLS answers api status ok" edge_has /healthz '"status":"ok"'
check "GET / serves the web shell" edge_has / '<div id="root">'
check "deep link falls back to the web shell" edge_has /campaigns/123 '<div id="root">'
check "/internal/analytics/overview is not reachable from the edge" \
  test "$(edge_code -X POST "$BASE/internal/analytics/overview")" = "404"
check "/api/export/cost is proxied to data-core (not a 502)" test "$(edge_code "$BASE/api/export/cost")" != "502"
check "HTTP redirects to HTTPS" http_redirects
check "HSTS header is set" hsts_present

step "migrations ran"
migrations="$(psql_value 'SELECT count(*) FROM schema_migrations')"
check "schema_migrations has rows ($migrations)" test "${migrations:-0}" -gt 0

step "backup, then restore into a scratch database"
psql_value "INSERT INTO apps (bundle_id, os, name, monetization)
  VALUES ('com.rehearsal.app', 'android', 'Rehearsal', 'iaa')" >/dev/null
backup_output="$(deploy backup)"
printf '%s\n' "$backup_output" | tail -n 3
key="$(printf '%s\n' "$backup_output" | tail -n 1 | tr -d '[:space:]')"
check "backup printed an object key ($key)" bash -c "[[ '$key' == postgres/daily/*.dump ]]"
scratch_output="$(deploy restore --key "$key")"
printf '%s\n' "$scratch_output" | tail -n 2
check "scratch restore reports tables and migrations" grep -q 'tables=' <<<"$scratch_output"
check "scratch database is dropped afterwards" \
  test "$(psql_value "SELECT count(*) FROM pg_database WHERE datname LIKE '%_restore'")" = "0"

step "restore over the live database"
psql_value "DELETE FROM apps" >/dev/null
check "live data is gone before the restore" test "$(psql_value 'SELECT count(*) FROM apps')" = "0"
deploy restore --key "$key" --production
check "restored row is back" \
  test "$(psql_value "SELECT count(*) FROM apps WHERE bundle_id = 'com.rehearsal.app'")" = "1"
check "stack is healthy again after the restore" edge_has /healthz '"status":"ok"'

step "R2 lifecycle rules"
R2_ADMIN_ACCESS_KEY_ID="$(env_value R2_ACCESS_KEY_ID)" R2_ADMIN_SECRET_ACCESS_KEY="$(env_value R2_SECRET_ACCESS_KEY)" \
  deploy lifecycle
lifecycle="$(r2_in_backup_container 'r2 s3api get-bucket-lifecycle-configuration --bucket "$R2_BUCKET_RAW"')"
check "raw bucket expires objects after 180 days" grep -Eq '"Days": ?180' <<<"$lifecycle"

step "release B, then rollback to A"
ADINTEL_RELEASE_TAG="$TAG_B" deploy up
check "release B is running" running_image_has_tag api "$TAG_B"
predeploy="$(r2_in_backup_container 'r2 s3 ls "s3://$R2_BUCKET_BACKUP/postgres/predeploy/"')"
check "the pre-deploy backup was written" grep -q "before-$TAG_B" <<<"$predeploy"
default_restore="$(deploy restore | tail -n 1)"
check "restore without --key picks the newest dump, the pre-deploy one ($default_restore)" \
  grep -q "key=postgres/predeploy/.*before-$TAG_B" <<<"$default_restore"
predeploy_key="$(r2_in_backup_container 'r2 s3 ls "s3://$R2_BUCKET_BACKUP/postgres/" --recursive | latest_backup_key' |
  tail -n 1 | tr -d '[:space:]')"
check "pre-deploy key resolved ($predeploy_key)" bash -c "[[ '$predeploy_key' == postgres/predeploy/*.dump ]]"

step "release B migration that the pre-deploy dump does not know about"
psql_value "CREATE TABLE rehearsal_newer (id bigint PRIMARY KEY, app_id uuid NOT NULL REFERENCES apps (id));
  INSERT INTO rehearsal_newer SELECT 1, id FROM apps LIMIT 1;
  INSERT INTO schema_migrations (version) VALUES ('29991231000000')" >/dev/null
check "the extra migration is applied" test "$(psql_value 'SELECT count(*) FROM rehearsal_newer')" = "1"
psql_value "INSERT INTO apps (bundle_id, os, name, monetization)
  VALUES ('com.rehearsal.after', 'android', 'After', 'iaa')" >/dev/null

step "a failed production restore leaves the live database and the stack as they were"
if deploy restore --key postgres/predeploy/missing.dump --production >/dev/null 2>&1; then
  fail "restore of a missing dump reported success"
else
  pass "restore of a missing dump fails"
fi
check "stack is healthy again after the failed restore" edge_has /healthz '"status":"ok"'
check "live data untouched by the failed restore" \
  test "$(psql_value "SELECT count(*) FROM apps WHERE bundle_id = 'com.rehearsal.after'")" = "1"

step "tier-2 rollback: image back to A, then the pre-deploy dump over the migrated schema"
deploy rollback
check "rollback runs release A again" running_image_has_tag api "$TAG_A"
check "data survived the release switch" \
  test "$(psql_value "SELECT count(*) FROM apps WHERE bundle_id = 'com.rehearsal.app'")" = "1"
deploy restore --key "$predeploy_key" --production
check "the table from the newer migration is gone" \
  test "$(psql_value "SELECT count(*) FROM pg_tables WHERE tablename = 'rehearsal_newer'")" = "0"
check "the newer migration is no longer recorded" \
  test "$(psql_value "SELECT count(*) FROM schema_migrations WHERE version = '29991231000000'")" = "0"
check "rows written after the pre-deploy backup are gone" \
  test "$(psql_value "SELECT count(*) FROM apps WHERE bundle_id = 'com.rehearsal.after'")" = "0"
check "rows from before the deploy are back" \
  test "$(psql_value "SELECT count(*) FROM apps WHERE bundle_id = 'com.rehearsal.app'")" = "1"
check "the replaced database is kept for inspection" \
  test "$(psql_value "SELECT count(*) FROM pg_database WHERE datname LIKE '%_pre_restore'")" = "1"
check "api is healthy after the tier-2 rollback" edge_has /healthz '"status":"ok"'
ADINTEL_RELEASE_TAG="$TAG_B" deploy up
check "release B deploys again on the restored schema (migration re-runs cleanly)" running_image_has_tag api "$TAG_B"
deploy rollback

step "secret scanner negative control: an image that leaked a secret in a deleted layer must be caught"
leak_dir="$WORK/leak"
mkdir -p "$leak_dir"
printf 'DATA_CORE_INTERNAL_TOKEN=%s\n' "$(env_value DATA_CORE_INTERNAL_TOKEN)" >"$leak_dir/leak.cfg"
printf 'FROM alpine:3.22.8\nCOPY leak.cfg /etc/leak.cfg\nRUN rm /etc/leak.cfg\n' >"$leak_dir/Dockerfile"
docker build --quiet --tag "adintel/leaky:$TAG_A" "$leak_dir" >/dev/null
if bash "$DEPLOY_DIR/scripts/check-image-secrets.sh" --env-file "$ENV_FILE" "adintel/leaky:$TAG_A" >/dev/null 2>&1
then
  fail "scanner missed a secret that a later layer deleted"
else
  pass "scanner catches a secret hidden in a deleted layer"
fi
docker image rm "adintel/leaky:$TAG_A" >/dev/null 2>&1 || true

step "no secret inside any image"
images=()
for service in "${SERVICES[@]}"; do images+=("adintel/$service:$TAG_A"); done
if bash "$DEPLOY_DIR/scripts/check-image-secrets.sh" --env-file "$ENV_FILE" "${images[@]}"; then
  pass "no secret found in any image"
else
  fail "secret scan reported findings"
fi

step "result"
if [ "$FAILURES" -gt 0 ]; then
  echo "$FAILURES check(s) failed"
  exit 1
fi
echo "all rehearsal checks passed"
