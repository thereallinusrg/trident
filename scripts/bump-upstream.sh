#!/usr/bin/env bash
# Move the vendored upstream to another release tag (docs/PLAN.md §2, §4 task 12):
#   scripts/bump-upstream.sh <tag>      e.g. v2.0-beta68
#
# 1. git subtree pull --squash, and UPSTREAM's tag and commit.
# 2. flake.nix gets hashes for new Node, binaryen and protoc versions.
# 3. Dependencies that backend/package.json shares with upstream's apps/desktop/package.json (argon2,
#    better-sqlcipher, …) take upstream's version.
# 4. pnpm-lock.yaml is regenerated.
# Each step that changes something is one commit. Needs a clean working tree and nix. Prints "already up to
# date" and changes nothing if <tag> is the current one.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
TAG="${1:?usage: scripts/bump-upstream.sh <tag>}"
PREFIX=upstream/threema-desktop
REPO="$(sed -n 's/^repo=//p' UPSTREAM)"
CURRENT="$(sed -n 's/^tag=//p' UPSTREAM)"

if [[ "$TAG" == "$CURRENT" ]]; then
    echo "already up to date ($CURRENT)"
    exit 0
fi
if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "bump-upstream.sh: commit or stash your changes first" >&2
    exit 1
fi

# 1. Subtree and UPSTREAM.
git subtree pull --prefix "$PREFIX" "$REPO" "$TAG" --squash -m "Upstream: subtree pull $TAG"
commit="$(git ls-remote "$REPO" "refs/tags/$TAG^{}" | cut -f1)"
[[ -n "$commit" ]] || commit="$(git ls-remote "$REPO" "refs/tags/$TAG" | cut -f1)"
sed -i "s/^tag=.*/tag=$TAG/; s/^commit=.*/commit=$commit/" UPSTREAM
git commit -q -m "UPSTREAM: $TAG ($commit)" UPSTREAM

# 2. flake.nix hashes for tool versions it does not know yet (same sources as the flake reads them from).
#    First, because every `nix develop` below needs them.
node_version="$(tr -d '[:space:]' < "$PREFIX/.nvmrc")"
binaryen_version="$(sed -n 's/.*"binaryen": *"\([^"]*\)".*/\1/p' "$PREFIX/packages/libthreema-wasm/package.json" | head -n 1)"
protoc_version="$(sed -n 's/.*"protoc": *"\([^"]*\)".*/\1/p' "$PREFIX/packages/protocol/package.json" | head -n 1)"
add_hash() { # <kind> <version> <url>
    if grep -q "^ *$1\.\"$2\" = " flake.nix; then
        return
    fi
    local hash
    hash="$(nix store prefetch-file --json "$3" | sed -n 's/.*"hash": *"\([^"]*\)".*/\1/p')"
    [[ -n "$hash" ]] || { echo "bump-upstream.sh: could not prefetch $3" >&2; exit 1; }
    sed -i "/^ *hashes = {/a\\        $1.\"$2\" = \"$hash\";" flake.nix
    echo "flake.nix: $1 $2 = $hash"
}
add_hash node "$node_version" "https://nodejs.org/dist/v$node_version/node-v$node_version-linux-x64.tar.xz"
# The arm64 Node that ships in the RPM (docker/node-arm64.sha256, #64).
if ! grep -q "^$node_version " docker/node-arm64.sha256; then
    arm64_sha256="$(curl -fsSL "https://nodejs.org/dist/v$node_version/node-v$node_version-linux-arm64.tar.xz" | sha256sum | cut -d' ' -f1)"
    echo "$node_version $arm64_sha256" >> docker/node-arm64.sha256
    echo "docker/node-arm64.sha256: $node_version = $arm64_sha256"
fi
add_hash binaryen "$binaryen_version" \
    "https://github.com/WebAssembly/binaryen/releases/download/version_$binaryen_version/binaryen-version_$binaryen_version-x86_64-linux.tar.gz"
add_hash protoc "$protoc_version" \
    "https://github.com/protocolbuffers/protobuf/releases/download/v$protoc_version/protoc-$protoc_version-linux-x86_64.zip"
if ! git diff --quiet flake.nix docker/node-arm64.sha256; then
    git commit -q -m "flake.nix, node-arm64.sha256: hashes for the tools of upstream $TAG" flake.nix docker/node-arm64.sha256
fi

# 3. Shared dependency versions.
nix develop -c node -e '
    const fs = require("fs");
    const ours = JSON.parse(fs.readFileSync("backend/package.json", "utf8"));
    const desktop = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const theirs = {...desktop.devDependencies, ...desktop.dependencies};
    for (const field of ["dependencies", "devDependencies"]) {
        for (const [name, spec] of Object.entries(ours[field] ?? {})) {
            const upstream = theirs[name];
            if (upstream === undefined || /^(catalog|workspace):/u.test(spec) || upstream === spec) continue;
            console.log(`${name}: ${spec} -> ${upstream}`);
            ours[field][name] = upstream;
        }
    }
    fs.writeFileSync("backend/package.json", `${JSON.stringify(ours, null, 4)}\n`);
' "$PREFIX/apps/desktop/package.json"
if ! git diff --quiet backend/package.json; then
    git commit -q -m "backend: dependency versions from upstream $TAG" backend/package.json
fi

# 4. Lockfile, resolved in the assembled tree.
scripts/assemble.sh
nix develop -c sh -c 'cd build && pnpm install --lockfile-only'
cp build/pnpm-lock.yaml pnpm-lock.yaml
if ! git diff --quiet pnpm-lock.yaml; then
    git commit -q -m "pnpm-lock.yaml: regenerated for upstream $TAG" pnpm-lock.yaml
fi
echo "bumped $CURRENT -> $TAG"
