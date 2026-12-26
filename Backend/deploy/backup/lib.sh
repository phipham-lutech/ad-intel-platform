# Shared helpers for the backup scripts. Sourced, never executed, so it does not change shell options.

log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"
}

die() {
  log "ERROR: $*" >&2
  exit 1
}

require_env() {
  local name
  for name in "$@"; do
    if [ -z "${!name:-}" ]; then
      die "environment variable $name is required"
    fi
  done
}

# Backup and restore use the backup-only R2 key; the lifecycle script overrides it with an admin key.
use_backup_credentials() {
  require_env R2_ENDPOINT R2_BACKUP_ACCESS_KEY_ID R2_BACKUP_SECRET_ACCESS_KEY
  export AWS_ACCESS_KEY_ID="$R2_BACKUP_ACCESS_KEY_ID"
  export AWS_SECRET_ACCESS_KEY="$R2_BACKUP_SECRET_ACCESS_KEY"
  export AWS_DEFAULT_REGION="${R2_REGION:-auto}"
}

r2() {
  aws --endpoint-url "$R2_ENDPOINT" "$@"
}

# Seconds from NOW (HH:MM:SS, default the current local time) until the next TARGET (HH:MM). A target equal to now
# means tomorrow, so a run that finishes inside its own minute does not start again immediately.
seconds_until() {
  local target="$1"
  local now="${2:-$(date +%H:%M:%S)}"
  if ! [[ "$target" =~ ^([01][0-9]|2[0-3]):([0-5][0-9])$ ]]; then
    printf 'invalid time of day: %s (expected HH:MM)\n' "$target" >&2
    return 1
  fi
  local target_seconds=$((10#${BASH_REMATCH[1]} * 3600 + 10#${BASH_REMATCH[2]} * 60))
  local h m s
  IFS=: read -r h m s <<<"$now"
  local now_seconds=$((10#$h * 3600 + 10#$m * 60 + 10#${s:-0}))
  local delta=$((target_seconds - now_seconds))
  if [ "$delta" -le 0 ]; then
    delta=$((delta + 86400))
  fi
  printf '%s\n' "$delta"
}

# Prints custom, gzip or sql from the first bytes of a dump. File names are no guide: GUI clients save custom-format
# dumps as .sql.
dump_format() {
  case "$(head -c 5 "$1" | od -An -tx1 | tr -d ' \n')" in
    5047444d50) echo custom ;;
    1f8b*) echo gzip ;;
    *) echo sql ;;
  esac
}

# A plain SQL dump has no checksum, so pg_dump's closing line is the proof that the file is whole: psql commits a file
# cut short inside COPY data without an error. A \connect would leave the new database and write to the live one.
check_sql_dump() {
  if grep -qE '^\\(c|connect)([[:space:]]|$)' "$1"; then
    die "the SQL dump switches database with \\connect; dump one database with pg_dump, without --create or pg_dumpall"
  fi
  tail -n 20 "$1" | grep '^-- PostgreSQL database dump complete' >/dev/null ||
    die "the SQL dump is incomplete: the closing line of pg_dump is missing"
}

# Newest dump in an `aws s3 ls --recursive` listing (date time size key) read from stdin, ordered by the UTC timestamp
# backup.sh puts in every file name. Plain text order of the keys would rank every predeploy/ dump above daily/.
latest_backup_key() {
  local _date _time _size key stamp best="" best_stamp=""
  local pattern='-([0-9]{8}T[0-9]{6}Z)(-[A-Za-z0-9._-]+)?\.dump$'
  while read -r _date _time _size key || [ -n "${key:-}" ]; do
    [[ "$key" =~ $pattern ]] || continue
    stamp="${BASH_REMATCH[1]}"
    if [[ "$stamp" > "$best_stamp" ]] || { [ "$stamp" = "$best_stamp" ] && [[ "$key" > "$best" ]]; }; then
      best="$key"
      best_stamp="$stamp"
    fi
  done
  if [ -n "$best" ]; then
    printf '%s\n' "$best"
  fi
}
