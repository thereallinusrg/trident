# host/ — Electron-worker environment shim

Emulates the Electron renderer Web Worker environment that upstream's backend worker expects, using plain
Node.js `worker_threads`. Upstream's worker entry (`~/worker/backend/electron/backend-worker`) runs
unchanged; `backend-worker.ts` only installs the shims first.

Numbering follows the research in issue #8. Checked on Node 22.17.0, x86_64 Linux, upstream v2.0-beta66:
by the host shim spike (PLAN.md §4 task 5, #9) and by linking a real phone with the linking spike in
`src/index.ts` (task 6, #15).

| # | Shim | Where | Status |
|---|---|---|---|
| 1 | `self` as a `DedicatedWorkerGlobalScope` look-alike that forwards `postMessage`/`addEventListener`/`removeEventListener` to `parentPort`, with `crypto` and `navigator`. It must not be `parentPort` itself: upstream closes endpoints whose constructor is named `MessagePort` on release. Everything it doesn't define falls back to `globalThis`, because wasm-bindgen looks globals up on `self` first (libthreema's `web-time` panics without `self.performance`). | `worker-scope.ts` | in use |
| 1b | Globals `Worker` and `WorkerGlobalScope`, because upstream's `ensureEndpoint()` tests `instanceof` against them and Node has neither. | `globals.ts` | in use |
| 1c | In the worker thread, that `Worker` runs a script from a `blob:` URL as a Node worker thread: mediabunny's AAC encoder (#37) sees `Worker` defined and starts its encoding worker the web way. | `blob-worker.ts` | in use; `test/aac-encoder.test.mjs` |
| 2 | `self.navigator.onLine = true`. Node has no `onLine`, and upstream would log "Currently offline" on every connect. `userAgent` stays `Node.js/22`, which upstream reports as browser `Unknown 0.0.0`. | `worker-scope.ts` | in use |
| 3 | `fetch()` of libthreema's `file:` wasm URL. | — | **not needed**: vite's library mode inlines the wasm as a `data:` URL, which Node's `fetch` accepts. Since Vite 8 `backend/vite.config.ts` defines `import.meta.url`, the base wasm-bindgen passes to `new URL` |
| 4 | TLS SPKI pinning (`TLS_CERTIFICATE_PINS`), done by Electron main upstream: an undici `Agent` with `checkServerIdentity` as the global dispatcher, which Node's built-in `fetch` and `WebSocket` both use. Same matching as upstream; unpinned hosts get CA validation only. | `tls-pinning.ts`, `tls-pinning-setup.ts` | in use; `test/tls-pinning.test.mjs` checks that a wrong pin blocks both `fetch` and `WebSocket` on the Node in use, and the worker refuses to start if the global dispatcher is not the pinning one (#54) |
| 5 | App-side services in `BackendInit` (electron, media, notification, systemDialog, webRtc). | `../bridge/stub-services.ts`, `../bridge/notification-creator.ts`, `../bridge/system-dialogs.ts` | no-op stubs that log the method and argument types, never values (#68), except `notification`, which forwards to the app (`notifications.events`), and `systemDialog`, which forwards the dialogs that matter (`dialogs.events`, answered with `dialogs.respond`) and dismisses the rest (#53), and `electron`'s restart methods (`restartApp` and the like), which exit the backend so the app restarts it (#53). Linking and receiving called `electron.removeOldProfiles()` and `systemDialog.open({type: 'manual-app-update'})`. `media.generateThumbnail` returning `undefined` means no thumbnail is stored (upstream's `regenerateThumbnail` checks) |
| 7 | Log level: `console.debug`/`trace` are no-ops unless `TRIDENT_DEBUG=1`, because the output reaches the journal and upstream logs identities and message IDs at those levels (#68). | `log-level.ts` | in use |
| 6 | Main thread: an `EventTarget` around the Node `Worker` that is `instanceof` the global `Worker`. Main-thread `self = globalThis` for `getClientInfo()`. | `worker-endpoint.ts` | in use |

Not a shim, but needed: `argon2` and `better-sqlcipher` are external to the bundle (as upstream), so
`trident-backend` depends on the same Threema forks. Both load inside the worker thread. `undici` and
`qrcode` are external too: bundled, vite swaps their Node `util`/`fs` for browser polyfills.
