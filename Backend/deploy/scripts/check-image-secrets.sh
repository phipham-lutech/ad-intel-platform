#!/usr/bin/env bash
# Fails when a built image contains a secret. Exports each image with `docker save`, unpacks every layer (so a file
# deleted in a later layer is still found) and the image config (Env, history), then looks for
#   - credential-like files: .env*, *.key, *.p12, id_rsa*, credentials*.json, service-account*.json, *.token.json,
#     *.cert.json (a bare *.pem is a certificate bundle, so *.pem is judged by its content instead)
#   - a PEM private key block (header followed by a base64 body, not the header string that crypto libraries embed)
#     and AWS access key ids (the documented AKIA...EXAMPLE key is ignored). System shared objects (*.so, *.so.*)
#     are skipped for these two patterns because crypto libraries embed PEM test vectors; the check for the actual
#     secret values of the env file still reads every file.
#   - every secret value of --env-file (keys containing PASSWORD, SECRET, TOKEN, ENCRYPTION_KEY or ACCESS_KEY)
# Usage: check-image-secrets.sh [--env-file FILE] IMAGE...
set -euo pipefail

ENV_FILE=""
IMAGES=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file) ENV_FILE="${2:?--env-file needs a value}"; shift 2 ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) IMAGES+=("$1"); shift ;;
  esac
done
if [ "${#IMAGES[@]}" -eq 0 ]; then
  echo "usage: check-image-secrets.sh [--env-file FILE] IMAGE..." >&2
  exit 2
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/image-secrets.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
VALUES="$WORK/values"
: >"$VALUES"

if [ -n "$ENV_FILE" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    key="${line%%=*}"
    value="${line#*=}"
    value="${value#\"}"
    value="${value%\"}"
    if [[ "$key" =~ ^[A-Z][A-Z0-9_]*$ ]] && [[ "$key" =~ (PASSWORD|SECRET|TOKEN|ENCRYPTION_KEY|ACCESS_KEY) ]]; then
      if [ "${#value}" -ge 8 ] && [[ "$value" != CHANGE_ME* ]]; then
        printf '%s\n' "$value" >>"$VALUES"
      fi
    fi
  done <"$ENV_FILE"
  echo "checking for $(wc -l <"$VALUES" | tr -d ' ') secret values from $ENV_FILE"
else
  echo "no --env-file given: checking credential files and key patterns only"
fi

FILE_NAMES=(-name '.env' -o -name '.env.*' -o -name '*.key' -o -name '*.p12' -o -name 'id_rsa*'
  -o -name 'credentials*.json' -o -name 'service-account*.json' -o -name '*.token.json' -o -name '*.cert.json')
SYSTEM_LIBS=(--exclude='*.so' --exclude='*.so.*')
PRIVATE_KEY_BLOCK='-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----[[:space:]]*[A-Za-z0-9+/=]{24,}'
AWS_KEY='AKIA[0-9A-Z]{16}'

unpack() {
  local archive="$1" index=0 blob target
  mkdir -p "$WORK/raw" "$WORK/fs"
  tar -xf "$archive" -C "$WORK/raw"
  while IFS= read -r blob; do
    index=$((index + 1))
    target="$WORK/fs/$index"
    mkdir -p "$target"
    if ! tar -xf "$blob" -C "$target" 2>/dev/null; then
      cp "$blob" "$target/blob.data"
    fi
  done < <(find "$WORK/raw" -type f ! -name index.json ! -name manifest.json ! -name oci-layout ! -name repositories)
}

relative() {
  sed "s#^$WORK/fs/[0-9]*/##" | sort -u
}

report() {
  local image="$1" what="$2" hits="$3"
  if [ -z "$hits" ]; then
    return 0
  fi
  echo "FAIL $image: $what" >&2
  printf '%s\n' "$hits" | sed 's/^/  /' >&2
  return 1
}

scan() {
  local image="$1" status=0 hits
  hits="$(find "$WORK/fs" \( "${FILE_NAMES[@]}" \) -type f 2>/dev/null | relative)"
  report "$image" "credential-like files:" "$hits" || status=1
  hits="$(grep -rlazE "${SYSTEM_LIBS[@]}" -e "$PRIVATE_KEY_BLOCK" "$WORK/fs" 2>/dev/null | relative || true)"
  report "$image" "PEM private key block in:" "$hits" || status=1
  hits="$(grep -raoE "${SYSTEM_LIBS[@]}" -e "$AWS_KEY" "$WORK/fs" 2>/dev/null | grep -v 'EXAMPLE$' | cut -d: -f1 |
    relative || true)"
  report "$image" "AWS access key id in:" "$hits" || status=1
  if [ -s "$VALUES" ]; then
    hits="$(grep -rlaF -f "$VALUES" "$WORK/fs" 2>/dev/null | relative || true)"
    report "$image" "a secret value from the env file is present in:" "$hits" || status=1
  fi
  return "$status"
}

OVERALL=0
for image in "${IMAGES[@]}"; do
  rm -rf "$WORK/raw" "$WORK/fs" "$WORK/image.tar"
  docker save "$image" -o "$WORK/image.tar"
  unpack "$WORK/image.tar"
  if scan "$image"; then
    echo "OK   $image: no secret found in layers, config or history"
  else
    OVERALL=1
  fi
done
exit "$OVERALL"
