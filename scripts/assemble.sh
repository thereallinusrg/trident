#!/usr/bin/env bash
# Create build/: upstream copy, unmodified, + backend/ as apps/trident-backend (PLAN.md §2, §4 task 3).
# Re-runnable: node_modules survive, everything else is reset to the sources.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
UPSTREAM=$ROOT/upstream/threema-desktop
BUILD=$ROOT/build

mkdir -p "$BUILD"
# Keeps the outputs of build-addons.sh, build-app.sh and build-rpm.sh.
rsync -a --delete --exclude node_modules --exclude /apps/trident-backend/ \
    --exclude /native-addons/ --exclude /app/ --exclude /rpm/ "$UPSTREAM/" "$BUILD/"

rsync -a --delete --exclude node_modules "$ROOT/backend/" "$BUILD/apps/trident-backend/"

# Our lockfile covers upstream's workspace plus trident-backend.
if [ -f "$ROOT/pnpm-lock.yaml" ]; then
    cp "$ROOT/pnpm-lock.yaml" "$BUILD/pnpm-lock.yaml"
fi

echo "assembled $BUILD"
