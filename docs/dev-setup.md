# Dev setup (NixOS laptop)

Two parts: a system change for podman and aarch64 emulation, and the repo's Nix devShell.

## 1. NixOS system config

Add this to the NixOS config (in mlenv), replacing `linusrg` with your user name, then `nixos-rebuild switch`:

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
