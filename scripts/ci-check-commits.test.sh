#!/usr/bin/env bash
# Builds throwaway git repositories and checks that ci-check-commits.sh accepts clean ranges and rejects bad ones.
set -u

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$SCRIPTS_DIR/ci-check-commits.sh"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/ci-commits.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
failures=0

new_repo() {
  local dir="$WORK/$1"
  mkdir -p "$dir"
  git -C "$dir" init -q -b main
  git -C "$dir" config user.name "Test User"
  git -C "$dir" config user.email "test@example.com"
  git -C "$dir" config core.hooksPath /dev/null
  git -C "$dir" commit -q --allow-empty -m "chore: base"
  echo "$dir"
}

commit() {
  git -C "$1" commit -q --allow-empty -m "$2"
}

expect() {
  local want="$1" label="$2" dir="$3"
  local base="${4:-}" head="${5:-}"
  [ -n "$base" ] || base="$(git -C "$dir" rev-parse main)"
  [ -n "$head" ] || head="$(git -C "$dir" rev-parse HEAD)"
  (cd "$dir" && bash "$SCRIPT" "$base" "$head" >"$WORK/out.log" 2>&1)
  local code=$?
  if { [ "$want" = "pass" ] && [ "$code" -eq 0 ]; } || { [ "$want" = "fail" ] && [ "$code" -ne 0 ]; }; then
    echo "ok   $label"
  else
    echo "FAIL $label (exit $code, wanted $want)"
    sed 's/^/     /' "$WORK/out.log"
    failures=$((failures + 1))
  fi
}

repo="$(new_repo clean)"
git -C "$repo" switch -q -c feature
commit "$repo" "feat(data-core): add metrics library"
commit "$repo" "fix(ingest): retry on 429"
expect pass "conventional commits pass" "$repo"

repo="$(new_repo bad-format)"
git -C "$repo" switch -q -c feature
commit "$repo" "feat(data-core): add metrics library"
commit "$repo" "updated some stuff"
expect fail "non conventional commit fails" "$repo"

repo="$(new_repo bad-type)"
git -C "$repo" switch -q -c feature
commit "$repo" "wip: half done"
expect fail "unknown commit type fails" "$repo"

repo="$(new_repo trailer)"
git -C "$repo" switch -q -c feature
git -C "$repo" commit -q --allow-empty -m "feat(api): add route" -m "Co-Authored-By: Someone <a@b.c>"
expect fail "Co-Authored-By trailer fails" "$repo"

repo="$(new_repo ai-word)"
git -C "$repo" switch -q -c feature
commit "$repo" "docs: thanks to ChatGPT for the idea"
expect fail "AI tool name fails" "$repo"

repo="$(new_repo provider)"
git -C "$repo" switch -q -c feature
commit "$repo" "feat(ai): add OpenAI adapter"
expect pass "provider names used as product code pass" "$repo"

repo="$(new_repo merge)"
git -C "$repo" switch -q -c feature
commit "$repo" "feat(api): add route"
git -C "$repo" switch -q main
git -C "$repo" switch -q -c other
commit "$repo" "chore: unrelated"
git -C "$repo" switch -q feature
git -C "$repo" merge -q --no-ff other -m "Merge branch 'other' into feature"
expect pass "merge commits are skipped" "$repo"

repo="$(new_repo empty-range)"
expect pass "empty range passes" "$repo"

repo="$(new_repo unknown-base)"
git -C "$repo" switch -q -c feature
commit "$repo" "updated some stuff"
expect fail "all-zero base sha fails" "$repo" 0000000000000000000000000000000000000000
expect fail "unknown base sha fails" "$repo" deadbeef
expect fail "unknown head sha fails" "$repo" "" deadbeef
expect fail "base that is not a commit fails" "$repo" "HEAD^{tree}"

if [ "$failures" -gt 0 ]; then
  echo "$failures failure(s)"
  exit 1
fi
echo "all ci-check-commits cases passed"
