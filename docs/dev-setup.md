# Dev setup (NixOS laptop)

Two parts: a system change for podman and aarch64 emulation, and the repo's Nix devShell.

## 1. NixOS system config

Add this to the NixOS system config (nixos-config, the host module; not mlenv, which is only a Home Manager module), replacing `linusrg` with your user name, then `nixos-rebuild switch`:

```nix
{
  virtualisation.podman.enable = true;

  # aarch64 emulation. Static qemu registers with the F flag, so it also works inside containers.
  boot.binfmt.emulatedSystems = [ "aarch64-linux" ];
  boot.binfmt.preferStaticEmulators = true;

  # The Sailfish SDK image has files owned by UID 500000, so the default 65536 range is too small.
  users.users.linusrg = {
    autoSubUidGidRange = false;
    subUidRanges = [ { startUid = 100000; count = 1000000; } ];
    subGidRanges = [ { startGid = 100000; count = 1000000; } ];
  };
}
```

After the switch:

```sh
podman system migrate                 # picks up the new subuid range
grep linusrg /etc/subuid              # expect linusrg:100000:1000000
cat /proc/sys/fs/binfmt_misc/aarch64-linux | grep flags   # expect F among the flags
podman run --rm --platform linux/arm64 docker.io/library/alpine uname -m   # expect aarch64
```

Without the system change, the SDK image still runs with
`--storage-opt overlay.ignore_chown_errors=true --user 0 -e HOME=/home/mersdk`.

## 2. devShell

```sh
nix develop
```

Needs the upstream subtree (PLAN §4 step 2): the flake reads every version from it.

| Tool | Version source |
| --- | --- |
| Node | `upstream/threema-desktop/.nvmrc` (official binary from nodejs.org) |
| pnpm | `packageManager` in `package.json`, via corepack. Run pnpm only inside `build/`; outside a project corepack picks a pnpm it can't run. |
| Rust + wasm32 target | libthreema's `rust-toolchain.toml` (rust-overlay) |
| wasm-bindgen | libthreema's `Cargo.lock` (nixpkgs `wasm-bindgen-cli_<version>`) |
| wasm-opt (binaryen) | `_BINARYEN_VERSION` in upstream `.devcontainer/start.sh` |
| protoc | `pins.protoc` in `packages/protocol/package.json` |

Node, binaryen and protoc are downloaded binaries whose hashes live in `flake.nix`. After an upstream bump
changes one of them, `nix develop` stops with "no hash for ...". Fix with `nix store prefetch-file <url>`
(for protoc, which is unpacked, put a fake hash and copy the `got:` hash from the error). If nixpkgs lacks
the new wasm-bindgen version, run `nix flake update nixpkgs`.

## 3. Native addons for the phone

`scripts/build-addons.sh` cross-builds `better-sqlcipher` and `argon2` for Sailfish aarch64 in the SDK image
from `docker/Dockerfile.sfos` (about 3 GB to pull, 5 minutes to build). It needs `build/` assembled and
installed first, and writes `build/native-addons/out/*.node`.

```sh
scripts/build-addons.sh
# Without the system change from section 1 (no podman installed, small subuid range):
nix shell nixpkgs#podman nixpkgs#file -c env \
  CONTAINER="podman --storage-opt overlay.ignore_chown_errors=true" scripts/build-addons.sh
```

Without `/etc/containers`, podman also needs a signature policy, e.g. `CONTAINERS_POLICY_JSON` pointing to
`{"default":[{"type":"insecureAcceptAnything"}]}`; the base image is pinned by digest.

## 4. RPM

Full order after a fresh checkout (each step needs the ones before it; `assemble.sh` keeps the outputs of
the container builds, but deletes the backend bundle):

```sh
scripts/assemble.sh
nix develop -c sh -c 'cd build && pnpm install --frozen-lockfile'
nix develop -c scripts/build-backend.sh
nix develop -c scripts/build-addons.sh        # CONTAINER=… as in section 3; needs `file` from the devShell
nix develop -c env VERSION=0.1.0 scripts/build-rpm.sh   # → build/rpm/out/harbour-trident-0.1.0-1.aarch64.rpm
```

On the phone (`DEVICE`, default `defaultuser@jolla`; devel-su asks for the developer-mode password):

```sh
scripts/deploy.sh          # install the RPM from build/rpm/out
scripts/deploy.sh --qml    # QML-only change: copy app/qml/ over the installed app, no rebuild
```

`.github/workflows/release.yml` runs the same steps; on a `v*` tag it publishes the RPM and a source tarball as
a GitHub release. Launcher icons: edit `app/icons/harbour-trident.svg`, then `nix shell nixpkgs#librsvg -c
scripts/render-icons.sh`.

## 5. App tests without a phone

```sh
nix develop -c scripts/build-app.sh      # the app and its Qt Tests (app/tests), in the SDK image
scripts/test-pages.sh                    # every page against the fake backend; any QML warning fails (#121)
```

`test-pages.sh` runs the app's real window and pages on the real Silica in the aarch64 target, without a window
system (`app/tests/pages/`: `main.cpp` sets up the app's C++ objects, `Driver.qml` opens each page of `Pages.js` and
every context menu on it). A new page goes into `Pages.js`; the test fails until it is. Warnings a page is meant to
cause go in its `expect`.

The fake backend (`backend/test/fake-backend.mjs`) serves RPC v1 with made-up chats, contacts and a group; the backend
tests check its answers against `rpc-schema/v1.ts`. It also works for screenshots on the phone, so they show no real
data: copy it to the phone, run it with the bundled Node and, with Trident quit, start the app against it:

```sh
node fake-backend.mjs /tmp/fake.sock [ready|locked|unlinked|linking|error]
TRIDENT_SOCKET=/tmp/fake.sock harbour-trident
```
