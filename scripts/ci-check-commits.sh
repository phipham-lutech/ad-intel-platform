#!/usr/bin/env bash
# Validates every non-merge commit in <base>..<head> with commitlint and the AI trace guard.
# Run from inside the git repository being checked; commitlint and its config come from the repo holding this script.
set -u

if [ "$#" -ne 2 ]; then
  echo "usage: ci-check-commits.sh <base-sha> <head-sha>" >&2
  exit 2
fi

BASE="$1"
HEAD_SHA="$2"
SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLING_ROOT="$(cd "$SCRIPTS_DIR/.." && pwd)"
MSG_FILE="$(mktemp "${TMPDIR:-/tmp}/ci-commit-msg.XXXXXX")"
trap 'rm -f "$MSG_FILE"' EXIT

for ref in "$BASE" "$HEAD_SHA"; do
  if ! git rev-parse --quiet --verify "$ref^{commit}" >/dev/null; then
    echo "FAIL  cannot resolve commit '$ref'; fetch more history (fetch-depth: 0) or check the base sha" >&2
    exit 2
  fi
done

if ! revs="$(git rev-list --no-merges --reverse "$BASE..$HEAD_SHA")"; then
  echo "FAIL  cannot list commits in $BASE..$HEAD_SHA" >&2
  exit 2
fi

failures=0
count=0
for sha in $revs; do
  count=$((count + 1))
  git log -1 --format=%B "$sha" >"$MSG_FILE"
  subject="$(git log -1 --format='%h %s' "$sha")"
  if ! (cd "$TOOLING_ROOT" && pnpm exec commitlint --edit "$MSG_FILE") >/dev/null 2>"$MSG_FILE.err"; then
    echo "FAIL  commitlint: $subject" >&2
    sed 's/^/        /' "$MSG_FILE.err" >&2
    failures=$((failures + 1))
    continue
  fi
  if ! bash "$SCRIPTS_DIR/check-no-ai-trace.sh" "$MSG_FILE" >"$MSG_FILE.err" 2>&1; then
    echo "FAIL  banned content: $subject" >&2
    sed 's/^/        /' "$MSG_FILE.err" >&2
    failures=$((failures + 1))
    continue
  fi
  echo "ok    $subject"
done
rm -f "$MSG_FILE.err"

if [ "$failures" -gt 0 ]; then
  echo "$failures of $count commit(s) violate the commit rules" >&2
  exit 1
fi
echo "checked $count commit(s)"
