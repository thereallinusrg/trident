#!/usr/bin/env bash
# Cross-build the native addons (better-sqlcipher, argon2) for Sailfish aarch64 and the Node ABI from .nvmrc
# (docs/PLAN.md §4 task 9). Output: build/native-addons/out/*.node
#
# Needs scripts/assemble.sh and `pnpm install --frozen-lockfile` in build/ first (for the addon sources), and a
# container runtime. Environment:
#   CONTAINER   container command (default: podman). Rootless podman with a subuid range below 524288 needs
#               CONTAINER="podman --storage-opt overlay.ignore_chown_errors=true" (see docs/dev-setup.md).
#   IMAGE       a prebuilt docker/Dockerfile.sfos image; built here if unset.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$ROOT/build"
OUT="$BUILD/native-addons"
NODE_VERSION="$(cat "$ROOT/upstream/threema-desktop/.nvmrc")"
NODE_VERSION="${NODE_VERSION#v}"
read -r -a container <<<"${CONTAINER:-podman}"

if [[ -z "${IMAGE:-}" ]]; then
    IMAGE="trident-sfos:node-$NODE_VERSION"
    "${container[@]}" build --build-arg "NODE_VERSION=$NODE_VERSION" -t "$IMAGE" -f "$ROOT/docker/Dockerfile.sfos" "$ROOT/docker"
fi

# Fresh copies of the sources pnpm installed (links resolved, the x86_64 build output removed).
rm -rf "$OUT"
mkdir -p "$OUT/out"
for addon in better-sqlcipher argon2; do
    source="$(find "$BUILD/node_modules/.pnpm" -mindepth 3 -maxdepth 3 -type d -path "*/node_modules/$addon" | head -n 1)"
    [[ -n "$source" ]] || { echo "build-addons.sh: $addon not installed in build/" >&2; exit 1; }
    cp -rL "$source" "$OUT/$addon"
    rm -rf "$OUT/$addon/build"
    # Both binding.gyp files ask node-addon-api for its include dir (better-sqlcipher since 13, upstream v2.0-beta68).
    # pnpm puts each addon's own version next to it.
    [[ -d "$source/../node-addon-api" ]] || { echo "build-addons.sh: no node-addon-api next to $addon" >&2; exit 1; }
    mkdir -p "$OUT/$addon/node_modules"
    cp -rL "$source/../node-addon-api" "$OUT/$addon/node_modules/"
done

# Everything runs in the aarch64 target (sb2), with the arm64 Node the image put there and npm's node-gyp. sb2 maps most paths
# into the target; /home is shared with the SDK side.
"${container[@]}" run --rm --user 0 -e HOME=/home/mersdk -v "$OUT:/home/mersdk/addons" -w /home/mersdk/addons "$IMAGE" bash -euc '
    for addon in better-sqlcipher argon2; do
        # NODE_PATH: better-sqlcipher unpacks its bundled sources with `tar`; npm ships one.
        (cd "$addon" && sb2 env PATH="/opt/node/bin:$PATH" \
            NODE_PATH=/opt/node/lib/node_modules/npm/node_modules \
            sh -c "node /opt/node/lib/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js configure --release --nodedir=/opt/node \
                && make -C build BUILDTYPE=Release -j $(nproc)")
    done
    cp better-sqlcipher/build/Release/better_sqlcipher.node argon2/build/Release/argon2.node out/
    chown -R "$(stat -c %u:%g .)" .
'
file "$OUT"/out/*.node
