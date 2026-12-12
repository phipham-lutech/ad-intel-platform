#!/usr/bin/env bash
# Fails when the generated contract types (TS and Rust) do not match contracts/schemas, or when the generated Rust is
# not rustfmt clean. Fix with `pnpm contracts:gen` and commit the result.
set -euo pipefail

BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

node "$BACKEND_DIR/packages/contracts-ts/codegen/cli.mts" --check

if ! command -v rustfmt >/dev/null 2>&1; then
  echo "rustfmt not found; install the Rust toolchain to check the generated Rust" >&2
  exit 1
fi
rustfmt --check --edition 2024 --config-path "$BACKEND_DIR/rustfmt.toml" \
  "$BACKEND_DIR"/crates/contracts/src/generated/*.rs
