#!/usr/bin/env bash
# Healthy while the last successful daily backup is at most 26 hours old. A new container gets one window from its
# start time before the first backup is due.
set -euo pipefail

SPOOL="${BACKUP_SPOOL_DIR:-/spool}"
STATUS_FILE="${BACKUP_STATUS_FILE:-$SPOOL/status}"
MAX_AGE_SECONDS=$((26 * 3600))
NOW="${NOW_EPOCH:-$(date +%s)}"

LAST_SUCCESS=""
if [ -f "$STATUS_FILE" ]; then
  LAST_SUCCESS="$(sed -n 's/^last_success_epoch=//p' "$STATUS_FILE" | tail -n 1)"
fi

if [ -n "$LAST_SUCCESS" ]; then
  REFERENCE="$LAST_SUCCESS"
else
  REFERENCE="${BACKUP_STARTED_EPOCH:-}"
  if [ -z "$REFERENCE" ] && [ -f "$SPOOL/started" ]; then
    REFERENCE="$(cat "$SPOOL/started")"
  fi
  REFERENCE="${REFERENCE:-$NOW}"
fi

AGE=$((NOW - REFERENCE))
if [ "$AGE" -gt "$MAX_AGE_SECONDS" ]; then
  echo "last successful backup is $AGE seconds old (limit $MAX_AGE_SECONDS)" >&2
  exit 1
fi
