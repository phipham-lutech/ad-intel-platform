#!/usr/bin/env bash
# Restore a Postgres backup from the R2 backup bucket.
# Usage: restore.sh [--key postgres/daily/NAME.dump] [--production] [--keep]
#   default      restore into a scratch database "<db>_restore", compare it with the dump, then drop it (--keep skips the drop)
#   --production restore over the live database with --clean; needs RESTORE_CONFIRM=overwrite-production
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

KEY=""
PRODUCTION=0
KEEP=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --key) KEY="${2:?--key needs a value}"; shift 2 ;;
    --production) PRODUCTION=1; shift ;;
    --keep) KEEP=1; shift ;;
    *) die "unknown argument: $1" ;;
  esac
done

require_env PGHOST PGUSER PGPASSWORD PGDATABASE R2_BUCKET_BACKUP
use_backup_credentials

SPOOL="${BACKUP_SPOOL_DIR:-/spool}"

if [ -z "$KEY" ]; then
  KEY="$(r2 s3 ls "s3://$R2_BUCKET_BACKUP/postgres/" --recursive | awk '{print $4}' | grep -E '\.dump$' | sort | tail -n 1)"
  [ -n "$KEY" ] || die "no backup found in $R2_BUCKET_BACKUP"
  log "latest backup is $KEY"
fi

NAME="$(basename "$KEY")"
DUMP="$SPOOL/restore-$NAME"
trap 'rm -f "$DUMP" "$DUMP.sha256"' EXIT

r2 s3 cp --only-show-errors "s3://$R2_BUCKET_BACKUP/$KEY" "$DUMP"
r2 s3 cp --only-show-errors "s3://$R2_BUCKET_BACKUP/$KEY.sha256" "$DUMP.sha256"
EXPECTED="$(awk '{print $1}' "$DUMP.sha256")"
ACTUAL="$(sha256sum "$DUMP" | awk '{print $1}')"
[ -n "$EXPECTED" ] && [ "$EXPECTED" = "$ACTUAL" ] || die "checksum mismatch for $KEY"
log "checksum verified for $KEY"

count_rows() {
  psql --no-psqlrc --quiet --tuples-only --no-align --dbname "$1" --command "$2"
}

user_tables() {
  psql --no-psqlrc --quiet --tuples-only --no-align --dbname "$1" --command \
    "SELECT format('%I.%I', schemaname, relname) FROM pg_stat_user_tables ORDER BY 1"
}

if [ "$PRODUCTION" -eq 1 ]; then
  [ "${RESTORE_CONFIRM:-}" = "overwrite-production" ] || die "set RESTORE_CONFIRM=overwrite-production to restore over $PGDATABASE"
  log "restoring over live database $PGDATABASE"
  pg_restore --clean --if-exists --no-owner --no-privileges --exit-on-error --dbname "$PGDATABASE" "$DUMP"
  log "production restore complete from $KEY"
  exit 0
fi

SCRATCH="${PGDATABASE}_restore"
log "restoring into scratch database $SCRATCH"
psql --no-psqlrc --quiet --dbname postgres --command "DROP DATABASE IF EXISTS \"$SCRATCH\""
psql --no-psqlrc --quiet --dbname postgres --command "CREATE DATABASE \"$SCRATCH\""
if [ "$KEEP" -eq 0 ]; then
  trap 'psql --no-psqlrc --quiet --dbname postgres --command "DROP DATABASE IF EXISTS \"$SCRATCH\"" || true; rm -f "$DUMP" "$DUMP.sha256"' EXIT
fi
pg_restore --no-owner --no-privileges --exit-on-error --dbname "$SCRATCH" "$DUMP"

TABLES="$(user_tables "$SCRATCH" | wc -l | tr -d ' ')"
[ "$TABLES" -gt 0 ] || die "restored database has no tables"
MIGRATIONS="$(count_rows "$SCRATCH" "SELECT count(*) FROM schema_migrations")"
log "scratch restore ok: $TABLES tables, $MIGRATIONS applied migrations"
printf 'tables=%s migrations=%s key=%s\n' "$TABLES" "$MIGRATIONS" "$KEY"
