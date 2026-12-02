#!/usr/bin/env bash
# Build app/ for Sailfish aarch64 in the SDK image from docker/Dockerfile.sfos (docs/PLAN.md §4 task 10).
# Output: build/app/harbour-trident. The RPM comes with scripts/build-rpm.sh (task 11).
#
# Environment: CONTAINER and IMAGE as in scripts/build-addons.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_VERSION="$(cat "$ROOT/upstream/threema-desktop/.nvmrc")"
NODE_VERSION="${NODE_VERSION#v}"
read -r -a container <<<"${CONTAINER:-podman}"

if [[ -z "${IMAGE:-}" ]]; then
    IMAGE="trident-sfos:node-$NODE_VERSION"
    "${container[@]}" build --build-arg "NODE_VERSION=$NODE_VERSION" -t "$IMAGE" -f "$ROOT/docker/Dockerfile.sfos" "$ROOT/docker"
fi

mkdir -p "$ROOT/build/app"
# sb2 shares /home with the SDK side, so the sources go there.
"${container[@]}" run --rm --user 0 -e HOME=/home/mersdk \
    -v "$ROOT/app:/home/mersdk/app:ro" -v "$ROOT/build/app:/home/mersdk/build" -w /home/mersdk/build "$IMAGE" bash -euc '
    sb2 -t "$SFOS_TARGET" qmake ../app/harbour-trident.pro
    sb2 -t "$SFOS_TARGET" make -j "$(nproc)"
    chown -R "$(stat -c %u:%g .)" .
'
file "$ROOT/build/app/harbour-trident"
