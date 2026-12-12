#!/usr/bin/env bash
# Runs every generator script that exists, then fails if the working tree differs from the committed files.
# Targets are "<dir>:<package script>" pairs; override with DRIFT_TARGETS (space separated).
# A target whose package.json has no such script is skipped, so the check starts working as soon as a task adds it.
set -u

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 2
TARGETS="${DRIFT_TARGETS:-Backend:contracts:gen Backend:openapi:gen Frontend:api:gen}"

if ! command -v node >/dev/null 2>&1; then
  echo "FAIL: node is required to read package.json scripts" >&2
  exit 2
fi

has_script() {
  node -e '
    const pkg = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit(pkg.scripts && pkg.scripts[process.argv[2]] ? 0 : 1);
  ' "$1/package.json" "$2" 2>/dev/null
}

if [ -n "$(git status --porcelain)" ]; then
  echo "FAIL: working tree is not clean before generation, cannot tell drift from local edits" >&2
  git status --short >&2
  exit 1
fi

ran=0
for target in $TARGETS; do
  dir="${target%%:*}"
  script="${target#*:}"
  if [ ! -f "$ROOT/$dir/package.json" ] || ! has_script "$ROOT/$dir" "$script"; then
    echo "skip  $dir: no \"$script\" script yet"
    continue
  fi
  echo "run   $dir: pnpm run $script"
  if ! (cd "$ROOT/$dir" && pnpm run "$script"); then
    echo "FAIL: $dir \"$script\" exited with an error" >&2
    exit 1
  fi
  ran=$((ran + 1))
done

if [ -n "$(git status --porcelain)" ]; then
  echo "FAIL: generated files are out of date. Run the generators above and commit the result:" >&2
  git status --short >&2
  git --no-pager diff --stat >&2
  exit 1
fi
echo "OK    generated files match the committed files ($ran generator(s) run)"
