#!/usr/bin/env bash
# Checks that check-generated-drift.sh fails when a generator changes committed files and passes otherwise.
set -u

SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$SCRIPTS_DIR/check-generated-drift.sh"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/ci-drift.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
failures=0

new_repo() {
  local dir="$WORK/$1"
  mkdir -p "$dir/Backend/contracts" "$dir/Frontend"
  git -C "$dir" init -q -b main
  git -C "$dir" config user.name "Test User"
  git -C "$dir" config user.email "test@example.com"
  echo "$dir"
}

write_package() {
  local dir="$1" gen="$2"
  printf '{"name":"fixture","private":true,"scripts":{"contracts:gen":"%s"}}\n' "$gen" >"$dir/Backend/package.json"
  printf '{"name":"fixture-frontend","private":true,"scripts":{}}\n' >"$dir/Frontend/package.json"
}

commit_all() {
  git -C "$1" add -A
  git -C "$1" commit -q -m "chore: snapshot"
}

expect() {
  local want="$1" label="$2" dir="$3"
  (cd "$dir" && DRIFT_TARGETS="Backend:contracts:gen Frontend:api:gen" bash "$SCRIPT") \
    >"$WORK/out.log" 2>&1
  local code=$?
  if { [ "$want" = "pass" ] && [ "$code" -eq 0 ]; } || { [ "$want" = "fail" ] && [ "$code" -ne 0 ]; }; then
    echo "ok   $label"
  else
    echo "FAIL $label (exit $code, wanted $want)"
    sed 's/^/     /' "$WORK/out.log"
    failures=$((failures + 1))
  fi
}

repo="$(new_repo in-sync)"
write_package "$repo" "echo stable > contracts/out.txt"
echo stable >"$repo/Backend/contracts/out.txt"
commit_all "$repo"
expect pass "generator output equal to committed files passes" "$repo"

repo="$(new_repo stale)"
write_package "$repo" "echo fresh > contracts/out.txt"
echo stale >"$repo/Backend/contracts/out.txt"
commit_all "$repo"
expect fail "schema changed without regenerating fails" "$repo"

repo="$(new_repo untracked)"
write_package "$repo" "echo fresh > contracts/new.txt"
commit_all "$repo"
expect fail "generator producing an uncommitted new file fails" "$repo"

repo="$(new_repo no-script)"
printf '{"name":"fixture","private":true,"scripts":{}}\n' >"$repo/Backend/package.json"
printf '{"name":"fixture-frontend","private":true,"scripts":{}}\n' >"$repo/Frontend/package.json"
commit_all "$repo"
expect pass "missing generator scripts are skipped" "$repo"

repo="$(new_repo dirty-start)"
write_package "$repo" "echo stable > contracts/out.txt"
echo stable >"$repo/Backend/contracts/out.txt"
commit_all "$repo"
echo local >"$repo/Backend/contracts/local-change.txt"
expect fail "dirty working tree before generation fails" "$repo"

if [ "$failures" -gt 0 ]; then
  echo "$failures failure(s)"
  exit 1
fi
echo "all check-generated-drift cases passed"
