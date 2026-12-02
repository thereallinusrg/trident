#!/usr/bin/env bash
# Typecheck and build trident-backend in build/ (PLAN.md §3). The libthreema wasm is inlined in the bundle.
# Needs scripts/assemble.sh and `pnpm install --frozen-lockfile` in build/ first, and the devShell's tools.
set -euo pipefail

cd "$(dirname "$0")/../build"
pnpm exec turbo run lint:tsc build --filter trident-backend --ui stream
