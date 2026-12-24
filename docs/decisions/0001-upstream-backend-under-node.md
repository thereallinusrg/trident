# 0001 — Upstream's TypeScript backend under plain Node; only the UI is new

## Context

Upstream is threema-desktop (`https://github.com/threema-ch/threema-desktop`, AGPL-3.0, branch `stable`); baseline at
planning was `v2.0-beta66`. A pure Rust client on libthreema was the alternative:

- Desktop only uses libthreema for device linking (rendezvous), remote secret, identity creation and Work properties.
- The production messaging protocol is roughly 25k lines of TypeScript in `apps/desktop/src/common/network/protocol/`:
  CSP/D2M, reflection, group and contact sync, polls, edits, reactions and more.
- libthreema's incoming-message task still has TODOs for forward-security envelopes and group handling.

## Decision

Trident runs upstream's backend worker unmodified under plain Node.js on the phone and puts a Silica UI in front of
it (architecture: PLAN §1). `backend/src/host/` emulates the Electron renderer worker the backend expects,
`backend/src/bridge/` does the job of upstream's `app.ts` and serves a small versioned JSON-RPC API
(`backend/rpc-schema/`). Upstream is never changed.

**Amended 2026-12-24:** the `patches/` mechanism (numbered patches applied in `build/`, zero as the goal) is removed.
It never held a patch, and without it the claim "unmodified" is checkable in one step: the tree of
`upstream/threema-desktop` equals the tree of the tag in `UPSTREAM`, and `scripts/assemble.sh` copies it as it is. If
a change ever becomes unavoidable (the most likely one: a client identity Threema asks for,
`docs/research/threema-tos.md`), bring the mechanism back with a decision record saying why.

## Evidence

- **Runs under plain Node (#9, Node 22.17.0, x86_64, 0 patches):** the unchanged Electron worker entry runs in a
  `worker_threads` worker behind 5 small shims (`backend/src/host/README.md`) and creates a fresh profile: argon2 key
  storage plus the SQLCipher database with all migrations. `argon2` and `better-sqlcipher` load inside the worker
  thread; `mediabunny` imports without DOM globals.
- **Electron APIs (#8):** the worker imports no `electron` module, but (a) it calls the app-side
  `IFrontendElectronService` proxy (`BackendInit.electronEndpoint`), which the bridge implements, and (b) TLS
  certificate pinning is done by Electron main (`session.setCertificateVerifyProc`); under Node the host adds it via
  an undici global dispatcher (shim 4, #15). libthreema's wasm `fetch(file:)` is no issue (#9): vite's library mode
  inlines the wasm as a `data:` URL.
- **WebSocket (#8, Node 22.17 probes):** Node's global `WebSocket` matches what
  `common/dom/network/transport/websocket.ts` expects: `binaryType='arraybuffer'`, `bufferedAmount`, the protocols
  array and close-code rules behave as in browsers. Rendezvous and mediator accept Node's handshake (no `Origin`
  header, non-browser user agent; #15).
- **Linking (#15, laptop, 0 patches):** upstream's `BackendController` with a terminal linking wizard linked a real
  phone and received a text. wasm-bindgen looks globals up on `self` before `globalThis`, so the worker's `self` shim
  falls back to `globalThis`. The updater asks for a `manual-app-update` dialog on start; the bridge drops it.

## Consequences

- The app↔backend boundary is upstream's internal one, not an API, and upstream may stop allowing Node in the worker
  (DESK-79): PLAN §5 risks 1 and 2. The bridge is typechecked against upstream on every bump.
- Logic that lives in upstream's frontend is reimplemented: unlock and linking (0005), notifications, media
  preparation (0007).
- The argon2 key-storage cost on the phone: 0005.
