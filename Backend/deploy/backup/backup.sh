#!/usr/bin/env bash
# One Postgres backup: pg_dump (custom format), verify the archive, upload dump and checksum to the R2 backup bucket.
# Usage: backup.sh [--kind daily|predeploy] [--label NAME]
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

KIND="daily"
LABEL=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --kind) KIND="${2:?--kind needs a value}"; shift 2 ;;
    --label) LABEL="${2:?--label needs a value}"; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done
case "$KIND" in
  daily | predeploy) ;;
  *) die "kind must be daily or predeploy" ;;
esac
if [ -n "$LABEL" ] && ! [[ "$LABEL" =~ ^[A-Za-z0-9._-]+$ ]]; then
  die "label may only contain letters, digits, dot, underscore and dash"
fi

require_env PGHOST PGUSER PGPASSWORD PGDATABASE R2_BUCKET_BACKUP
use_backup_credentials

SPOOL="${BACKUP_SPOOL_DIR:-/spool}"
STATUS_FILE="${BACKUP_STATUS_FILE:-$SPOOL/status}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
NAME="$PGDATABASE-$STAMP${LABEL:+-$LABEL}.dump"
DUMP="$SPOOL/$NAME"
KEY="postgres/$KIND/$NAME"
trap 'rm -f "$DUMP" "$DUMP.sha256"' EXIT

log "dumping database $PGDATABASE to $NAME"
pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="$DUMP"

TABLE_OF_CONTENTS="$(pg_restore --list "$DUMP" | wc -l)"
[ "$TABLE_OF_CONTENTS" -gt 0 ] || die "dump is empty or unreadable"

(cd "$SPOOL" && sha256sum "$NAME" >"$NAME.sha256")
SIZE="$(wc -c <"$DUMP")"

log "uploading $KEY ($SIZE bytes) to $R2_BUCKET_BACKUP"
r2 s3 cp --only-show-errors "$DUMP" "s3://$R2_BUCKET_BACKUP/$KEY"
r2 s3 cp --only-show-errors "$DUMP.sha256" "s3://$R2_BUCKET_BACKUP/$KEY.sha256"

REMOTE_SIZE="$(r2 s3api head-object --bucket "$R2_BUCKET_BACKUP" --key "$KEY" --query ContentLength --output text)"
[ "$REMOTE_SIZE" = "$SIZE" ] || die "uploaded size $REMOTE_SIZE differs from local size $SIZE"

if [ "$KIND" = "daily" ]; then
  printf 'last_success_epoch=%s\nlast_key=%s\n' "$(date +%s)" "$KEY" >"$STATUS_FILE"
fi
log "backup complete: $KEY"
printf '%s\n' "$KEY"
