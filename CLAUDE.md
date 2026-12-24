# CLAUDE.md — Trident

Trident is a Sailfish OS (Silica/QML) frontend for Threema multi-device. It runs as a **linked secondary
device only**. It reuses upstream threema-desktop's TypeScript backend under plain Node.js.

**Read `docs/PLAN.md` before doing anything.** It contains the architecture, repo layout, ordered task
list (§4) and risks. Work through §4 in order and stop at every ⏸ to report to the human.

## Hard rules

- **Never edit or patch `upstream/threema-desktop/`.** The build uses it unmodified, so its git tree must stay
  identical to the upstream tag in `UPSTREAM`. If a change ever becomes unavoidable, write a decision record first;
  there is no patch mechanism (0001).
- Build in `build/` via `scripts/assemble.sh`. Never run pnpm inside `upstream/`.
- Reuse upstream's `catalog:` dependency versions. New deps must be ≥7 days old (upstream pnpm policy).
- Node version = `upstream/threema-desktop/.nvmrc`. Re-read it; don't hardcode.
- The bridge's JSON-RPC API in `backend/rpc-schema/` is versioned. Bump the version on any breaking change and
  update both `backend/` and `app/` in the same commit.
- No Threema logo or app ID in our app UI or packaging. The name may appear in the app's text (where it helps,
  e.g. "open Threema on your phone"); the About page says Trident is unofficial. The maintainer will present Trident
  to Threema GmbH before publishing. `ClientInfo` keeps upstream's identity (`Threema Desktop`, platform code `Q`)
  for the test build. This is an open question for Threema (issue #4).
- License is AGPL-3.0. Every release must ship a source tarball including the subtree.
- Prefer verifying over assuming. When something in `docs/PLAN.md` §6 is confirmed or disproven, write or update a
  decision record in `docs/decisions/` and remove it from §6. Don't reopen a recorded decision without a written
  reason in its record.

## Commands

```sh
scripts/assemble.sh                 # create build/ from upstream + backend/
cd build && pnpm install --frozen-lockfile
scripts/build-backend.sh            # JS bundle + libthreema .wasm
scripts/build-rpm.sh                # inside the Sailfish SDK container only
scripts/deploy.sh [--qml]           # install on the Jolla over SSH (human runs it: devel-su password)
scripts/bump-upstream.sh <tag>      # move to a new upstream release
```

## Things that need a human

- Linking against a real primary phone (Android/iOS Threema).
- Anything running on the Jolla Phone (install, SSH tests, battery measurements).
- Uploading releases to OpenRepos.
- Contacting Threema.
