#!/usr/bin/env bash
# Update app/translations/*.ts from the qsTr/tr strings in app/src and app/qml, with the SDK's lupdate (Qt 5.6, the
# same Qt as the phone) (#71). Then translate the new entries (Qt Linguist, or by hand). CI runs this and fails
# when it changes anything, so commit the result with the strings.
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

# No source locations: they change with every edit and would make the CI check noisy.
"${container[@]}" run --rm --user 0 -e HOME=/home/mersdk -v "$ROOT/app:/home/mersdk/app" -w /home/mersdk/app "$IMAGE" \
    bash -euc '
    owner="$(stat -c %u:%g .)"
    sb2 /usr/lib64/qt5/bin/lupdate -noobsolete -locations none src qml -target-language de -ts translations/harbour-trident-de.ts
    chown -R "$owner" translations
'
