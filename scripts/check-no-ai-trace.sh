#!/usr/bin/env bash
set -u

if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
  echo "usage: check-no-ai-trace.sh <commit-msg-file>" >&2
  exit 2
fi

# Substring matches on purpose: compound forms such as "ClaudeCode" or "claude_code" must be rejected too.
patterns=(
  'co-authored-by:'
  'generated with'
  'claude'
  'anthropic'
  'chatgpt'
  'copilot'
  'ai-generated'
  '🤖'
)

status=0
lineno=0
while IFS= read -r line || [ -n "$line" ]; do
  lineno=$((lineno + 1))
  # git drops everything after the scissors line (commit -v diff); "#" lines are checked because "git commit -m" keeps them.
  case "$line" in
    '# '*'>8'*) break ;;
  esac
  lower="$(printf '%s' "$line" | LC_ALL=en_US.UTF-8 tr '[:upper:]' '[:lower:]')"
  # The only allowed mention is the repository path ".claude/".
  lower="$(printf '%s' "$lower" | sed -E 's#(^|[[:space:]`"(])\.claude/[^[:space:]`")]*#\1#g')"
  for p in "${patterns[@]}"; do
    if printf '%s\n' "$lower" | grep -Eq -- "$p"; then
      printf 'commit message rejected (line %s): AI trace or forbidden trailer: %s\n' "$lineno" "$line" >&2
      status=1
      break
    fi
  done
done <"$1"

exit "$status"
