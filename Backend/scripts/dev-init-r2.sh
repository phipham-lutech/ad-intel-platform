#!/usr/bin/env bash
# Creates the raw payload bucket on the R2 emulator (Floci). Idempotent; safe to run repeatedly.
# Runs inside the r2-init compose service, or on the host with R2_* exported.
set -eu

: "${R2_ENDPOINT:?R2_ENDPOINT is required}"
: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is required}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is required}"
: "${R2_BUCKET_RAW:?R2_BUCKET_RAW is required}"

export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="${R2_REGION:-us-east-1}"

s3() {
  aws s3 "$@" --endpoint-url "$R2_ENDPOINT"
}

attempts=0
until s3 ls >/dev/null 2>&1; do
  attempts=$((attempts + 1))
  if [ "$attempts" -ge 30 ]; then
    echo "R2 emulator not reachable at $R2_ENDPOINT" >&2
    exit 1
  fi
  sleep 1
done

if s3 ls "s3://$R2_BUCKET_RAW" >/dev/null 2>&1; then
  echo "bucket $R2_BUCKET_RAW already exists"
else
  s3 mb "s3://$R2_BUCKET_RAW"
  echo "bucket $R2_BUCKET_RAW created"
fi
