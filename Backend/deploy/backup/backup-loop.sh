#!/usr/bin/env bash
# Long running entrypoint of the backup service: one daily backup at BACKUP_TIME (container time zone).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

BACKUP_TIME="${BACKUP_TIME:-03:30}"
ATTEMPTS="${BACKUP_ATTEMPTS:-3}"
RETRY_SECONDS="${BACKUP_RETRY_SECONDS:-300}"
SPOOL="${BACKUP_SPOOL_DIR:-/spool}"

seconds_until "$BACKUP_TIME" >/dev/null || die "BACKUP_TIME must be HH:MM"
date +%s >"$SPOOL/started"
log "backup service started, daily backup at $BACKUP_TIME ($TZ)"

while true; do
  wait_seconds="$(seconds_until "$BACKUP_TIME")"
  log "next backup in $wait_seconds seconds"
  sleep "$wait_seconds"
  attempt=1
  until "$HERE/backup.sh" --kind daily; do
    if [ "$attempt" -ge "$ATTEMPTS" ]; then
      log "ERROR: backup failed after $attempt attempts; the health check will turn unhealthy"
      break
    fi
    attempt=$((attempt + 1))
    log "backup failed, attempt $attempt of $ATTEMPTS in $RETRY_SECONDS seconds"
    sleep "$RETRY_SECONDS"
  done
done
