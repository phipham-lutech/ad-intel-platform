#!/usr/bin/env bash
set -u

if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
  echo "usage: check-no-ai-trace.sh <commit-msg-file>" >&2
  exit 2
fi

patterns=(
  '^[[:space:]]*co-authored-by:'
  'generated with'
  '(^|[^.[:alnum:]_])claude([^[:alnum:]_]|$)'
  '(^|[^[:alnum:]_])anthropic([^[:alnum:]_]|$)'
  '(^|[^[:alnum:]_])chatgpt([^[:alnum:]_]|$)'
  '(^|[^[:alnum:]_])copilot([^[:alnum:]_]|$)'
  'ai-generated'
  '🤖'
)

status=0
lineno=0
while IFS= read -r line || [ -n "$line" ]; do
  lineno=$((lineno + 1))
  case "$line" in
    '#'*) continue ;;
  esac
  lower="$(printf '%s' "$line" | LC_ALL=en_US.UTF-8 tr '[:upper:]' '[:lower:]')"
  for p in "${patterns[@]}"; do
    if printf '%s\n' "$lower" | grep -Eq -- "$p"; then
      printf 'commit message rejected (line %s): AI trace or forbidden trailer: %s\n' "$lineno" "$line" >&2
      status=1
      break
    fi
  done
done <"$1"

exit "$status"
