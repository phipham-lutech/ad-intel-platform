#!/usr/bin/env bash
# Restore a Postgres backup from the R2 backup bucket, or a dump file piped in by `deploy.sh restore --file`.
# Usage: restore.sh [--key postgres/daily/NAME.dump | --stdin NAME] [--production] [--keep]
#   --stdin      read the dump from standard input: plain SQL or custom format, gzipped or not; NAME is for the log
#   default      restore into a scratch database "<db>_restore", report it, then drop it (--keep skips the drop)
#   --production restore into "<db>_incoming", then swap it in for the live database, which is kept as
#                "<db>_pre_restore"; needs RESTORE_CONFIRM=overwrite-production. A failed restore leaves the live
#                database untouched.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

KEY=""
STDIN_NAME=""
PRODUCTION=0
KEEP=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --key) KEY="${2:?--key needs a value}"; shift 2 ;;
    --stdin) STDIN_NAME="${2:?--stdin needs a file name}"; shift 2 ;;
    --production) PRODUCTION=1; shift ;;
    --keep) KEEP=1; shift ;;
    *) die "unknown argument: $1" ;;
  esac
done

[ -z "$KEY" ] || [ -z "$STDIN_NAME" ] || die "use either --key or --stdin"
require_env PGHOST PGUSER PGPASSWORD PGDATABASE
[[ "$PGDATABASE" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "database name $PGDATABASE must be a plain identifier"

if [ "$PRODUCTION" -eq 1 ] && [ "${RESTORE_CONFIRM:-}" != "overwrite-production" ]; then
  die "set RESTORE_CONFIRM=overwrite-production to restore over $PGDATABASE"
fi

SPOOL="${BACKUP_SPOOL_DIR:-/spool}"

if [ -n "$STDIN_NAME" ]; then
  KEY="$(basename "$STDIN_NAME")"
else
  require_env R2_BUCKET_BACKUP
  use_backup_credentials
fi

if [ -z "$KEY" ]; then
  KEY="$(r2 s3 ls "s3://$R2_BUCKET_BACKUP/postgres/" --recursive | latest_backup_key)"
  [ -n "$KEY" ] || die "no backup found in $R2_BUCKET_BACKUP"
  log "latest backup is $KEY"
fi

NAME="$(basename "$KEY")"
DUMP="$SPOOL/restore-$NAME"
TARGET=""
cleanup() {
  rm -f "$DUMP" "$DUMP.sha256" "$DUMP.unpacked"
  if [ -n "$TARGET" ]; then
    admin "DROP DATABASE IF EXISTS \"$TARGET\"" || true
  fi
}
trap cleanup EXIT

admin() {
  psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname postgres --command "$1"
}

query() {
  psql --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --dbname "$1" --command "$2"
}

FORMAT="custom"
if [ -n "$STDIN_NAME" ]; then
  cat >"$DUMP"
  FORMAT="$(dump_format "$DUMP")"
  if [ "$FORMAT" = "gzip" ]; then
    gunzip -c <"$DUMP" >"$DUMP.unpacked"
    mv "$DUMP.unpacked" "$DUMP"
    FORMAT="$(dump_format "$DUMP")"
  fi
  log "$NAME is a $FORMAT dump"
  if [ "$FORMAT" = "sql" ]; then
    check_sql_dump "$DUMP"
  fi
else
  r2 s3 cp --only-show-errors "s3://$R2_BUCKET_BACKUP/$KEY" "$DUMP"
  r2 s3 cp --only-show-errors "s3://$R2_BUCKET_BACKUP/$KEY.sha256" "$DUMP.sha256"
  EXPECTED="$(awk '{print $1}' "$DUMP.sha256")"
  ACTUAL="$(sha256sum "$DUMP" | awk '{print $1}')"
  [ -n "$EXPECTED" ] && [ "$EXPECTED" = "$ACTUAL" ] || die "checksum mismatch for $KEY"
  log "checksum verified for $KEY"
fi

# Restores into a brand new database in one transaction, so objects that only exist in the live schema (for example
# tables added by a migration newer than the dump) can neither block the restore nor survive it.
restore_into() {
  TARGET="$1"
  log "restoring $KEY into new database $TARGET"
  admin "DROP DATABASE IF EXISTS \"$TARGET\""
  admin "CREATE DATABASE \"$TARGET\""
  if [ "$FORMAT" = "sql" ]; then
    psql --no-psqlrc --quiet --output /dev/null --set ON_ERROR_STOP=1 --single-transaction \
      --dbname "$TARGET" --file "$DUMP"
  else
    pg_restore --no-owner --no-privileges --exit-on-error --single-transaction --dbname "$TARGET" "$DUMP"
  fi
  TABLES="$(query "$TARGET" "SELECT count(*) FROM pg_stat_user_tables")"
  [ "$TABLES" -gt 0 ] || die "restored database has no tables"
  MIGRATIONS="$(query "$TARGET" "SELECT count(*) FROM schema_migrations")"
  log "restored $TABLES tables, $MIGRATIONS applied migrations"
}

if [ "$PRODUCTION" -eq 0 ]; then
  restore_into "${PGDATABASE}_restore"
  if [ "$KEEP" -eq 1 ]; then
    TARGET=""
  fi
  printf 'tables=%s migrations=%s key=%s\n' "$TABLES" "$MIGRATIONS" "$KEY"
  exit 0
fi

INCOMING="${PGDATABASE}_incoming"
PREVIOUS="${PGDATABASE}_pre_restore"
restore_into "$INCOMING"
admin "DROP DATABASE IF EXISTS \"$PREVIOUS\""

# Both renames run in one transaction: either the restored database is live, or nothing changed. A rename fails while
# another session is connected, so connections to the live database are closed first and the swap is retried.
SWAPPED=0
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  admin "SELECT pg_terminate_backend(pid) FROM pg_stat_activity
         WHERE datname = '$PGDATABASE' AND pid <> pg_backend_pid()" >/dev/null
  if admin "ALTER DATABASE \"$PGDATABASE\" RENAME TO \"$PREVIOUS\";
            ALTER DATABASE \"$INCOMING\" RENAME TO \"$PGDATABASE\";" 2>/dev/null; then
    SWAPPED=1
    break
  fi
  log "live database still in use, retrying the swap ($attempt/10)"
  sleep 1
done
[ "$SWAPPED" -eq 1 ] || die "could not swap $INCOMING in for $PGDATABASE; the live database is unchanged"
TARGET=""
log "production restore complete from $KEY; the replaced database is kept as $PREVIOUS"
printf 'tables=%s migrations=%s key=%s previous=%s\n' "$TABLES" "$MIGRATIONS" "$KEY" "$PREVIOUS"
