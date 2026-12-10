#!/usr/bin/env bash
# The QML test (#121, PLAN task 45): builds app/tests/pages in the SDK image, starts the fake backend
# (backend/test/fake-backend.mjs) and opens every page of the real app on the real Silica, without a window system.
# Fails on any QML warning. Everything runs in the aarch64 target (sb2, through qemu), like the Qt Tests in
# scripts/build-app.sh.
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

mkdir -p "$ROOT/build/pages"
"${container[@]}" run --rm --user 0 -e HOME=/home/mersdk \
    -v "$ROOT/app:/home/mersdk/app:ro" -v "$ROOT/backend/test:/home/mersdk/fake:ro" \
    -v "$ROOT/build/pages:/home/mersdk/build" -w /home/mersdk/build "$IMAGE" bash -euc '
    # The layout main.cpp expects: the QML as installed, the driver beside it.
    rm -rf qml tests && cp -r ../app/qml qml && mkdir tests && cp ../app/tests/pages/*.qml ../app/tests/pages/*.js tests/
    # The icon About shows, where the RPM installs it.
    sb2 -m sdk-install install -D -m 644 ../app/icons/172x172/harbour-trident.png \
        /usr/share/icons/hicolor/172x172/apps/harbour-trident.png
    sb2 qmake ../app/tests/pages/tst_pages.pro >/dev/null
    sb2 make -s -j "$(nproc)" >/dev/null
    socket=$PWD/fake.sock
    rm -f "$socket"
    sb2 /opt/node/bin/node ../fake/fake-backend.mjs "$socket" > fake.log 2>&1 &
    fake=$!
    for _ in $(seq 1 120); do [[ -S "$socket" ]] && break; sleep 0.5; done
    [[ -S "$socket" ]] || { cat fake.log; echo "test-pages.sh: the fake backend did not start" >&2; exit 1; }
    status=0
    QT_QPA_PLATFORM=minimal QT_LOGGING_TO_CONSOLE=1 sb2 ./tst_pages "$PWD/qml" "$socket" || status=$?
    kill "$fake" 2>/dev/null || :
    chown -R "$(stat -c %u:%g .)" .
    exit "$status"
'
