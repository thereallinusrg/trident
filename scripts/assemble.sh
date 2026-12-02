#!/usr/bin/env bash
# Create build/: upstream copy + patches/*.patch + backend/ as apps/trident-backend (PLAN.md §2, §4 task 3).
# Re-runnable: node_modules survive, everything else is reset to the sources.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
UPSTREAM=$ROOT/upstream/threema-desktop
BUILD=$ROOT/build

mkdir -p "$BUILD"
rsync -a --delete --exclude node_modules --exclude /apps/trident-backend/ "$UPSTREAM/" "$BUILD/"

# Patches are relative to the upstream root (git diff a/ b/ prefixes), applied in name order.
shopt -s nullglob
for p in "$ROOT"/patches/*.patch; do
    echo "applying $(basename "$p")"
    patch -p1 --forward --batch -d "$BUILD" < "$p"
done

rsync -a --delete --exclude node_modules "$ROOT/backend/" "$BUILD/apps/trident-backend/"

# Our lockfile covers upstream's workspace plus trident-backend.
if [ -f "$ROOT/pnpm-lock.yaml" ]; then
    cp "$ROOT/pnpm-lock.yaml" "$BUILD/pnpm-lock.yaml"
fi

echo "assembled $BUILD"
