#!/usr/bin/env bash
# Build the aarch64 RPM (docs/PLAN.md §4 task 11). Output: build/rpm/out/harbour-trident-<version>-1.aarch64.rpm
#
# Needs, in build/: the backend bundle (scripts/build-backend.sh), the aarch64 addons (scripts/build-addons.sh)
# and the pnpm install they came from. Environment: CONTAINER and IMAGE as in scripts/build-addons.sh;
# VERSION (default 0.0.0).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUILD="$ROOT/build"
BACKEND="$BUILD/apps/trident-backend"
RPM="$BUILD/rpm"
STAGE="$RPM/stage"
VERSION="${VERSION:-0.0.0}"
NODE_VERSION="$(cat "$ROOT/upstream/threema-desktop/.nvmrc")"
NODE_VERSION="${NODE_VERSION#v}"
read -r -a container <<<"${CONTAINER:-podman}"

for file in "$BACKEND/dist/index.cjs" "$BUILD/native-addons/out/argon2.node" "$BUILD/native-addons/out/better_sqlcipher.node"; do
    [[ -f "$file" ]] || { echo "build-rpm.sh: missing $file (run build-backend.sh and build-addons.sh)" >&2; exit 1; }
done

rm -rf "$STAGE" "$RPM/out" "$RPM/rpmbuild"
mkdir -p "$STAGE/backend/node_modules" "$STAGE/node/bin" "$STAGE/licenses" "$RPM/out" "$RPM/cache"
# The notices of upstream's dependencies, which the bundle contains (the spec installs it with %license).
cp "$ROOT/upstream/threema-desktop/LICENSE-3RD-PARTY.txt" "$STAGE/licenses/LICENSE-3RD-PARTY-upstream.txt"

# Backend: the bundle, plus the packages it leaves external (see backend/vite.config.ts), without their
# sources and x86_64 build output; the addons are the aarch64 builds.
cp "$BACKEND"/dist/*.cjs "$STAGE/backend/"
package_dir() { # <package> <resolve-from-dir>
    node -e 'const p=require("path"),fs=require("fs");console.log(p.dirname(fs.realpathSync(require.resolve(process.argv[1]+"/package.json",{paths:[process.argv[2]]}))))' "$1" "$2"
}
copy_package() { # <package> <resolve-from-dir>
    local source
    source="$(package_dir "$1" "$2")"
    mkdir -p "$STAGE/backend/node_modules/$1"
    tar -C "$source" --exclude=./node_modules --exclude=./build --exclude=./deps --exclude=./src \
        --exclude=./argon2 --exclude='./*.cpp' -cf - . | tar -C "$STAGE/backend/node_modules/$1" -xf -
}
# The AAC encoder bundled into backend-worker.cjs (#37): its license, and where the FFmpeg code in it comes from.
{
    echo "@mediabunny/aac-encoder (https://github.com/Vanilagy/mediabunny/tree/main/packages/aac-encoder), MPL-2.0."
    echo "It contains a WebAssembly build of FFmpeg's AAC encoder (libavcodec, libavutil; https://ffmpeg.org/),"
    echo "LGPL-2.1-or-later: https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html"
    echo
    cat "$BACKEND/node_modules/@mediabunny/aac-encoder/LICENSE" # its exports hide package.json from package_dir
} > "$STAGE/licenses/LICENSE-aac-encoder.txt"
copy_package undici "$BACKEND"
copy_package better-sqlcipher "$BACKEND"
copy_package argon2 "$BACKEND"
argon2_dir="$(package_dir argon2 "$BACKEND")"
copy_package @phc/format "$argon2_dir"
copy_package node-gyp-build "$argon2_dir"
install -D -m 755 "$BUILD/native-addons/out/better_sqlcipher.node" \
    "$STAGE/backend/node_modules/better-sqlcipher/build/Release/better_sqlcipher.node"
install -D -m 755 "$BUILD/native-addons/out/argon2.node" "$STAGE/backend/node_modules/argon2/build/Release/argon2.node"

# Node runtime: the official linux-arm64 build of the version upstream pins (runs on Sailfish 5.2, #7).
node_tarball="node-v$NODE_VERSION-linux-arm64.tar.xz"
# Checked against the hash committed in docker/node-arm64.sha256 (#64), also when it comes from the cache.
node_sha256="$(awk -v v="$NODE_VERSION" '$1 == v {print $2}' "$ROOT/docker/node-arm64.sha256")"
[[ -n "$node_sha256" ]] || { echo "build-rpm.sh: docker/node-arm64.sha256 has no hash for Node $NODE_VERSION" >&2; exit 1; }
if [[ ! -f "$RPM/cache/$node_tarball" ]]; then
    curl -fsSL -o "$RPM/cache/$node_tarball.part" "https://nodejs.org/dist/v$NODE_VERSION/$node_tarball"
    mv "$RPM/cache/$node_tarball.part" "$RPM/cache/$node_tarball"
fi
echo "$node_sha256  $RPM/cache/$node_tarball" | sha256sum -c - || { rm -f "$RPM/cache/$node_tarball"; exit 1; }
tar -xJf "$RPM/cache/$node_tarball" -C "$STAGE/node" --strip-components 1 \
    "node-v$NODE_VERSION-linux-arm64/bin/node" "node-v$NODE_VERSION-linux-arm64/LICENSE"

if [[ -z "${IMAGE:-}" ]]; then
    IMAGE="trident-sfos:node-$NODE_VERSION"
    "${container[@]}" build --build-arg "NODE_VERSION=$NODE_VERSION" -t "$IMAGE" -f "$ROOT/docker/Dockerfile.sfos" "$ROOT/docker"
fi

# rpmbuild runs in the aarch64 target (sb2), which shares /home with the SDK side.
mkdir -p "$RPM/rpmbuild"
"${container[@]}" run --rm --user 0 -e HOME=/home/mersdk \
    -v "$ROOT/app:/home/mersdk/src/app:ro" -v "$ROOT/packaging:/home/mersdk/src/packaging:ro" \
    -v "$ROOT/LICENSE:/home/mersdk/src/LICENSE:ro" -v "$STAGE:/home/mersdk/stage:ro" \
    -v "$RPM/rpmbuild:/home/mersdk/rpmbuild" -e "VERSION=$VERSION" "$IMAGE" bash -euc '
    sb2 rpmbuild -bb \
        --define "_topdir /home/mersdk/rpmbuild" \
        --define "trident_src /home/mersdk/src" \
        --define "trident_stage /home/mersdk/stage" \
        --define "trident_version $VERSION" \
        /home/mersdk/src/packaging/rpm/harbour-trident.spec
    chown -R "$(stat -c %u:%g /home/mersdk/rpmbuild)" /home/mersdk/rpmbuild
'
find "$RPM/rpmbuild/RPMS" -name '*.rpm' -exec mv {} "$RPM/out/" \;
ls -la "$RPM/out"
