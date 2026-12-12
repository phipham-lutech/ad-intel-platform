#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
script="$here/check-no-ai-trace.sh"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/adintel-trace.XXXXXX")" || exit 2
trap 'rm -rf "$tmp"' EXIT

reject=(
  $'feat: x\n\nCo-Authored-By: Someone <a@b.c>'
  $'feat: x\n\nco-authored-by: Someone <a@b.c>'
  $'fix: y\n\nGenerated with some tool'
  "chore: Claude wrote this"
  "chore: CLAUDE wrote this"
  "docs: from ChatGPT"
  "feat: copilot suggestion"
  "feat: 🤖 auto"
  "fix: AI-generated patch"
  "chore: thanks Anthropic"
  $'feat: ok header\n\nbody mentions claude here'
  "docs: see .claude/skills and ask Claude"
  $'feat: x\n\n# Co-Authored-By: Claude <noreply@example.com>'
  "feat: built with ClaudeCode"
  "chore: GitHubCopilot hint"
  "feat: claude_code helper"
  "chore: anthropics sdk"
  "fix: x via.claude bot"
)
accept=(
  "feat(ai): add OpenAI adapter"
  "feat(ai): add Gemini client"
  "chore: update .claude/skills/visual-qa"
  "fix(ingest): retry on 429"
  $'feat: x\n\n# ------------------------ >8 ------------------------\n+docs mention Claude in staged diff'
  "chore: ignore .claude/worktrees"
)

fail=0
total=0
run_case() {
  local expected="$1" msg="$2" file="$tmp/msg"
  printf '%s\n' "$msg" >"$file"
  total=$((total + 1))
  bash "$script" "$file" >/dev/null 2>&1
  local code=$?
  if [ "$code" -ne "$expected" ]; then
    fail=$((fail + 1))
    printf 'FAIL (expected exit %s, got %s): %s\n' "$expected" "$code" "$msg"
  fi
}

for m in "${reject[@]}"; do run_case 1 "$m"; done
for m in "${accept[@]}"; do run_case 0 "$m"; done

out="$(printf 'feat: x\n\nCo-Authored-By: A <a@b.c>\n' >"$tmp/msg"; bash "$script" "$tmp/msg" 2>&1)"
total=$((total + 1))
case "$out" in
  *"Co-Authored-By"*) ;;
  *) fail=$((fail + 1)); echo "FAIL: violation line not printed" ;;
esac

passed=$((total - fail))
echo "$passed/$total passed"
[ "$fail" -eq 0 ]
