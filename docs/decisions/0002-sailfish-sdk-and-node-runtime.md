# 0002 — Community SDK target, bundled official Node, native addons built in the target

## Context

The app targets the Jolla Phone (2026) on Sailfish OS 5.2.x, aarch64, Qt 5.6. The backend needs a Node runtime of
the version upstream pins (`upstream/threema-desktop/.nvmrc`) and two native addons, Threema's forks of
`better-sqlcipher` and `argon2`, which upstream builds for Electron's ABI.

## Decision

- **SDK:** the community image `coderus/sailfishos-platform-sdk-aarch64:5.2.0.15` (`docker/Dockerfile.sfos`). There
  is no official 5.2 target (#6: newest official 5.1.0.11); the community one works and can be rebuilt for 5.2.0.20
  from Jolla's public repos.
- **Node:** bundle the official linux-arm64 tarball of the `.nvmrc` version in `/usr/share/harbour-trident/node`; don't
  depend on the OpenRepos nodejs package.
- **Native addons:** built for plain Node's ABI inside the SDK's aarch64 target (sb2), against Sailfish's glibc and
  libstdc++ (`scripts/build-addons.sh`), never on a generic arm64 runner. Rebuilt on every Node bump.

## Evidence

- Sailfish 5.2 ships glibc 2.41, GCC/libstdc++ 13.4.0, Qt 5.6.3 (#6). Rootless podman needs a subuid range ≥524288;
  CI runs it with `--privileged`.
- The official Node 22.17.0 tarball runs unmodified on the Jolla Phone (Sailfish 5.2.0.22, glibc 2.41, kernel 6.12.38;
  #7): fs, `worker_threads`, wasm, a Unix socket and a TLS WebSocket work, with and without the sandbox. Since the
  bump to upstream v2.0-beta68 it is Node 24.22.1 (`docs/upstream-changes.md`).
- The addons built in the 5.2.0.15 target load on the Jolla Phone (5.2.0.22) and need at most GLIBC_2.38 /
  GLIBCXX_3.4.31 (task 9).

## Consequences

- Addon/Node mismatches show only on the device. Every Node bump means `build-addons.sh` again and a test on the phone.
- The toolchain pins come from the subtree (`flake.nix`, PLAN §3).
