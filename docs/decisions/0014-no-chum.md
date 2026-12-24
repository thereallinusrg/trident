# 0014 — Not in SailfishOS:Chum

## Context

Chum is the community repository built on OBS (`build.sailfishos.org`). Unlike Harbour (0013), it has no rule against
a second executable, systemd user units or scriptlets. It does build every package from source and allows no binary
blobs.

## Decision

Trident is not published in Chum. A Chum build would have to compile Node, a current Rust with the wasm32 target and
the whole backend from source on OBS, with every npm and cargo dependency vendored into the source archive. That
source package would be far too big, and it would have to be rebuilt by hand on every upstream bump, which moves the
Node and Rust versions. Releases stay on GitHub Releases and later OpenRepos.

## Evidence

Checked 2026-12-24:

- **Chum's rules** (`github.com/sailfishos-chum/main`, Maintainer.md): "no binary blobs, such as precompiled
  libraries, applications or other executable files, are part of the package submission." Our bundled official Node
  tarball (0002) is such a blob. Packages are built "directly from its source code" on OBS.
- **5.2 aarch64 exists:** `repo.sailfishos.org/obs/sailfishos:/chum/5.2_aarch64/` holds 1,155 aarch64 RPMs, updated
  2026-12-23, among them `harbour-amazfish` 3.0.0 (systemd user unit plus daemon), so the background service would be
  accepted.
- **No Node:** no `nodejs`, `npm` or other Node package in Chum's 5.2 `aarch64/` or `noarch/`.
- **Rust too old:** Jolla's 5.2 repo (seen from the 5.2.0.15 SDK target) has `rust`/`cargo` 1.75.0 with std only for
  aarch64 and i686; Chum has none. libthreema pins Rust 1.99 with `wasm32-unknown-unknown`
  (`upstream/threema-desktop/packages/libthreema-wasm/libs/libthreema/rust-toolchain.toml`).
- **Not verified:** whether OBS builds have network access. OBS disables it by default, so the npm (pnpm) and cargo
  dependency trees would have to be vendored.

## Consequences

- Reopen only if Chum gains a current Node and a Rust with wasm32, or if upstream's backend stops needing either.
- Without Chum and Harbour (0013), OpenRepos is the only Sailfish store for Trident.
