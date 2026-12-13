#!/usr/bin/env bash
# Applies the R2 lifecycle rules: Raw Payload objects expire after RAW_RETENTION_DAYS (180, spec 9.4) and database
# backups after BACKUP_RETENTION_DAYS. Idempotent. Applying needs an R2 token with bucket administration rights,
# given as R2_ADMIN_ACCESS_KEY_ID and R2_ADMIN_SECRET_ACCESS_KEY (never stored in the env file).
# `--print raw|backup` only prints.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

positive_integer() {
  local name="$1" value="$2"
  if ! [[ "$value" =~ ^[1-9][0-9]*$ ]]; then
    die "$name must be a positive integer, got '$value'"
  fi
}

RAW_DAYS="${RAW_RETENTION_DAYS:-180}"
BACKUP_DAYS="${BACKUP_RETENTION_DAYS:-30}"
positive_integer RAW_RETENTION_DAYS "$RAW_DAYS"
positive_integer BACKUP_RETENTION_DAYS "$BACKUP_DAYS"

raw_rules() {
  cat <<JSON
{
  "Rules": [
    {
      "ID": "expire-raw-payloads",
      "Status": "Enabled",
      "Filter": { "Prefix": "" },
      "Expiration": { "Days": $RAW_DAYS },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
    }
  ]
}
JSON
}

backup_rules() {
  cat <<JSON
{
  "Rules": [
    {
      "ID": "expire-postgres-backups",
      "Status": "Enabled",
      "Filter": { "Prefix": "postgres/" },
      "Expiration": { "Days": $BACKUP_DAYS },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
    }
  ]
}
JSON
}

if [ "${1:-}" = "--print" ]; then
  case "${2:-}" in
    raw) raw_rules ;;
    backup) backup_rules ;;
    *) die "usage: apply-lifecycle.sh --print raw|backup" ;;
  esac
  exit 0
fi

require_env R2_ENDPOINT R2_BUCKET_RAW R2_BUCKET_BACKUP
if [ -n "${R2_ADMIN_ACCESS_KEY_ID:-}" ] && [ -n "${R2_ADMIN_SECRET_ACCESS_KEY:-}" ]; then
  export AWS_ACCESS_KEY_ID="$R2_ADMIN_ACCESS_KEY_ID"
  export AWS_SECRET_ACCESS_KEY="$R2_ADMIN_SECRET_ACCESS_KEY"
  export AWS_DEFAULT_REGION="${R2_REGION:-auto}"
else
  log "R2_ADMIN_* not set, trying the backup key (R2 may reject bucket configuration with it)"
  use_backup_credentials
fi

apply() {
  local bucket="$1" document="$2"
  r2 s3api put-bucket-lifecycle-configuration --bucket "$bucket" --lifecycle-configuration "$document"
  log "lifecycle applied to $bucket"
}

apply "$R2_BUCKET_RAW" "$(raw_rules)"
apply "$R2_BUCKET_BACKUP" "$(backup_rules)"
