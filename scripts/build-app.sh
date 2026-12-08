#!/usr/bin/env bash
# Build app/ for Sailfish aarch64 in the SDK image from docker/Dockerfile.sfos (docs/PLAN.md §4 task 10).
# Output: build/app/harbour-trident; also builds and runs the Qt Tests in app/tests. The RPM comes with
# scripts/build-rpm.sh (task 11).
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
    sb2 qmake ../app/harbour-trident.pro
    sb2 make -j "$(nproc)"
    # The model tests (app/tests), run under sb2.
    mkdir -p tests
    (cd tests && sb2 qmake ../../app/tests/tst_models.pro && sb2 make -j "$(nproc)" && sb2 ./tst_models)
    chown -R "$(stat -c %u:%g .)" .
'
file "$ROOT/build/app/harbour-trident"
