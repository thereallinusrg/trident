#!/usr/bin/env bash
# Update app/translations/*.ts from the qsTr/tr strings in app/src and app/qml, with the SDK's lupdate (Qt 5.6, the
# same Qt as the phone) (#71): German, and Swiss German, which falls back to German where it has no text. Then
# translate the new entries (Qt Linguist, or by hand). CI runs this and fails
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

# harbour-trident-gsw.ts says language="de_CH": Qt 5.6 has no plural rules for gsw, and Swiss German's are
# German's (two forms). Which language loads it is decided by its file name (app/src/language.cpp).
# No source locations: they change with every edit and would make the CI check noisy.
"${container[@]}" run --rm --user 0 -e HOME=/home/mersdk -v "$ROOT/app:/home/mersdk/app" -w /home/mersdk/app "$IMAGE" \
    bash -euc '
    owner="$(stat -c %u:%g .)"
    sb2 /usr/lib64/qt5/bin/lupdate -noobsolete -locations none src qml -ts translations/harbour-trident-de.ts translations/harbour-trident-gsw.ts
    chown -R "$owner" translations
'
