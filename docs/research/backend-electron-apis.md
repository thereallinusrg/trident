# Which Electron and DOM APIs does the upstream backend use?

Resolves #8. Covers PLAN.md §6 items 1 (WebSocket behaviour) and 4 (further Electron APIs).

- **Upstream:** threema-desktop `v2.0-beta66`, commit `93a6615c5567f0cf8371619dc1a5e888eed1d0b6` (same as `UPSTREAM`).
- **Node:** `.nvmrc` = `22.17.0`. All the "Node has it?" answers were checked against the official
  `node-v22.17.0-linux-x64` binary (bundled undici 6.21.2, ICU 77.1). I ran small probe scripts in the main
  thread and in a `worker_threads` worker. No upstream code was executed.
- **Method:** I resolved the runtime (non-`import type`) import closure from
  `apps/desktop/src/worker/backend/electron/backend-worker.ts` using the `~/*` path aliases from
  `src/tsconfig.base.json`. It has **421 source files** plus the npm packages listed under "External modules".
  I grepped that closure for the APIs below and read each hit. All paths are relative to `apps/desktop/src/`
  unless they start with `packages/`.

## TL;DR

- The worker closure **imports no `electron` module** and touches **no DOM** (`window`, `document`, `indexedDB`,
  `localStorage`, `location`) on the text-messaging path. Everything Node-specific comes from `node:*` and
  already runs under Node (fs, zlib, crypto, perf_hooks, argon2, better-sqlcipher).
- Electron is still involved in two places outside the worker file:
  1. The `IFrontendElectronService` proxy is passed in from the app via `BackendInit.electronEndpoint`. The
     bridge has to implement it.
  2. **TLS SPKI certificate pinning is done by the Electron main process** (`session.setCertificateVerifyProc`)
     for all of the worker's `fetch`/`WebSocket` traffic. Plain Node does no pinning. This won't crash
     anything, but it removes a security control. Shim it with an undici global dispatcher; that hook is
     verified to work below.
- **6 runtime shims are needed and there are 0 hard blockers.** Two build-time items (`import.meta.env`,
  `import.meta.glob`) are handled by our vite config.
- The Node 22 global `WebSocket` matches what `websocket.ts` uses: `binaryType='arraybuffer'`, a real
  `bufferedAmount`, a protocols array and the same close-code rules as browsers.

## API table

"Shim" means the host (`backend/src/host/`) or bridge (`backend/src/bridge/`) must provide something.

| API | Where used (file:line) | Node 22.17 has it? | Shim needed / blocker |
|---|---|---|---|
| `self` (global) | `worker/backend/electron/index.ts:40,50,207`; `worker/backend/backend-worker.ts:20,94`; `common/dom/crypto/random.ts:17`; `common/dom/network/protocol/connection.ts:461,840`; `common/dom/network/protocol/fetch-work.ts:106`; `common/network/protocol/task/libthreema/utils.ts:18` | **No**: `typeof self === 'undefined'` in main and worker | **Shim 1**: a `DedicatedWorkerGlobalScope`-like object (see Endpoint below) that has `postMessage`/`addEventListener`/`removeEventListener` forwarding to `parentPort`, plus `.navigator` and `.crypto` |
| `self.addEventListener('message')` / `removeEventListener` / `postMessage(undefined)` | `worker/backend/electron/index.ts:40,50,207` | `parentPort` is an `EventTarget` and delivers `MessageEvent` with `.data` (verified) | Covered by Shim 1 |
| `ensureEndpoint(self)` `instanceof` chain: `MessagePort \|\| Worker \|\| WorkerGlobalScope \|\| Window` | `common/dom/utils/endpoint.ts:35-47` | `MessagePort` yes. **`Worker`, `WorkerGlobalScope` and `Window` are not globals**, so `x instanceof Worker` throws a `TypeError` if the first test fails | Covered by Shim 1: define `globalThis.WorkerGlobalScope` (and a placeholder `globalThis.Worker`) and make `self` an instance of it |
| `endpoint.constructor.name === 'MessagePort'` then `close()` | `common/utils/endpoint.ts:646-651` (called on RELEASE at `:1069-1073` and from the FinalizationRegistry at `:677-684`) | Node port's constructor name is `MessagePort` (verified) | **Do not use `parentPort` itself as `self`.** A RELEASE of the backend-creator proxy would close the worker's only channel. Shim 1's wrapper avoids this |
| `MessageChannel`, `MessagePort` transfer, `ep.start()` | `common/dom/utils/endpoint.ts:93`; `common/utils/endpoint.ts:1079,1200-1206` | Yes. Ports and `ArrayBuffer`s transfer through `worker_threads`, a received port is `instanceof MessagePort`, and `addEventListener` receives messages even without `start()` (all verified) | None |
| Structured clone of `Blob`/`File`/`Error`/`Map`/`DOMException` | endpoint transfer handlers (`common/utils/endpoint.ts:1311-1355` serialize errors themselves) | Yes, all clone (verified). `URL` does not clone, but browsers don't clone it either | None |
| `WeakRef`, `FinalizationRegistry` | `common/utils/endpoint.ts:671-684`; `common/utils/store/index.ts:621`; `common/utils/signal.ts:210` | Yes | None |
| `WebSocket` constructor `new WebSocket(url: URL, protocols)` | `common/dom/network/transport/websocket.ts:210` | Yes (global in worker threads too). Accepts a `URL` object, and `protocols` `undefined`→`[]` | None |
| `ws.binaryType = 'arraybuffer'` | `websocket.ts:211` | Yes. Valid values are `blob`/`arraybuffer` (verified from the undici source in the binary) | None |
| `ws.bufferedAmount` + `WebSocket.CLOSED` polling for backpressure | `websocket.ts:146-152` | Yes. undici 6.21.2 keeps a real `#bufferedAmount` (the getter returns it) | None |
| `ws.close(code, reason)` | `websocket.ts:113,173,233,276` | Yes, with the **same rule as browsers**: only 1000 or 3000–4999, otherwise `InvalidAccessError`, and the reason is limited to 123 bytes | None. Note: `CloseCode.INTERNAL_ERROR = 5000` and `WEBSOCKET_UNABLE_TO_ESTABLISH = 5001` (`common/enum/index.ts`) would throw in Chromium too, so behaviour is the same |
| Close code 1006 (`ABNORMAL_CLOSURE`, MED-73 workaround) | `websocket.ts:88,238` | undici reports 1006 for an abnormal close, as browsers do | None |
| `ws.onopen/onclose/onerror/onmessage`, `ws.extensions`, `ws.protocol` | `websocket.ts:236-272` | Yes | None |
| `WebSocketStream` | `websocket.ts:287-290` (commented out, DESK-767) | No, but it isn't used | None |
| `AbortController`, `AbortSignal.onabort`, `event.target instanceof AbortSignal` | `websocket.ts:216-226`; `connection.ts:468`; `rendezvous.ts:95,422`; `fetch-directory.ts:178,321,415`; `fetch-sfu.ts:42,158` | Yes (`onabort` is on the prototype) | None |
| `fetch` | `common/dom/network/protocol/fetch-blob.ts:195`; `fetch-directory.ts:592`; `fetch-sfu.ts:238`; `fetch-work.ts:228`; `common/dom/update/index.ts:167,284`; `common/network/protocol/task/libthreema/utils.ts:61`; `common/dom/backend/background-jobs.ts:64` | Yes. `cache: 'no-store'` and a custom `user-agent` header are accepted (verified) | None for function. **TLS pinning: see Shim 4** |
| `Response.prototype.bytes()` | `libthreema/utils.ts:71`; `background-jobs.ts:65` | Yes | None |
| `Blob`, `FormData` (blob upload) | `fetch-blob.ts:46-48` | Yes | None |
| `crypto.getRandomValues` (64 KiB chunks) | `common/dom/crypto/random.ts:17` → `TweetNaClBackend` at `common/dom/backend/index.ts:518` | Yes (`globalThis.crypto` in workers) | Via `self.crypto` (Shim 1) |
| `crypto.subtle` | Not used in the closure | Yes | — |
| `navigator.userAgent` | `connection.ts:461`; `fetch-work.ts:106`; `libthreema/utils.ts:18` (feeds `getBrowserInfo`, `common/dom/utils/browser.ts:18`) | Yes, but it is `"Node.js/22"`, which parses as `Browser.UNKNOWN` / name `Unknown` / version `0.0.0` in the CSP client info (`browser.ts:155-169`) and libthreema `ClientInfo.rendererName` | **Shim 2 (optional)**: set `self.navigator.userAgent` for a cleaner client string. It works without this. `platform: 'desktop'` is hard-coded in `libthreema/utils.ts:20` |
| `navigator.onLine` | `connection.ts:840` | **No** (`undefined`), so `!undefined` logs "Currently offline" on every connect. It only affects logging | **Shim 2**: `onLine: true`, or wire it to connman later |
| `location`, `window`, `document`, `indexedDB`, `localStorage`, `caches` | — (the `caches` hits in `common/model/*` are local variables; the `window` hit is a settings key) | n/a | None |
| `TextEncoder` / `TextDecoder('utf-8', {fatal:true})` | `packages/ts-utils/src/codec/utf8.ts:111-112` | Yes (needs ICU; official builds have full ICU) | None. Keep ICU if Node is ever rebuilt for Sailfish |
| `Intl.Segmenter` | `packages/ts-utils/src/string/get-grapheme-clusters.ts:18` | Yes (full ICU 77.1) | None. Same ICU caveat |
| `ReadableStream`/`WritableStream`/`TransformStream` | `common/dom/streams.ts` (re-exports `web-streams-polyfill` + `@mattiasbuelens/web-streams-adapter`); `mediator-websocket.ts:102` | Yes (native too, but the polyfill is used) | None |
| Timers (`setTimeout`/`setInterval`/`clearTimeout`) | `packages/ts-utils/src/timer/global-timer.ts:40,60,87`; `libthreema/utils.ts:60` | Yes. Ids are `Timeout` objects rather than numbers, but they are only passed back to `clear*` | None |
| `performance.now()` | `common/node/key-storage/crypto.ts:57,76,219,230` (imported from `node:perf_hooks`) | Yes | None |
| `process.platform` / `process.arch` / `process.hrtime` / `process.on('beforeExit')` | `common/node/fs.ts:24,41,50`; `common/node/electron-settings.ts:23`; `common/node/db/migrations.ts:166,175`; `common/node/logging.ts:18`; `common/dom/update/index.ts:72,234-242` | Yes (`nodeIntegrationInWorker` already made these available) | None |
| `console.*` with `%c` CSS styling | `common/logging.ts` (`CONSOLE_LOGGER`, `createLoggerStyle` at `:271`) | Yes. Node's `util.format` ignores `%c` and its argument | None (output loses colours) |
| **Settings**: `loadElectronSettings(appPath, {process:'worker'})` | `worker/backend/electron/index.ts:54` → `common/node/electron-settings.ts:81-133` | Pure `node:fs` and JSON. It reads `<appPath>/<ELECTRON_SETTINGS_PATH>` and falls back to defaults when the file is missing | None. Only `logging.enabled` is used by the worker |
| **Logging to file**: `FileLogger` | `worker/backend/electron/index.ts:57-70` → `common/node/logging.ts` | Yes (`node:fs/promises`) | None. The path is `appPath` + `import.meta.env.LOG_PATH.BACKEND_WORKER` |
| **File paths** (key storage, file storage, temp, DB) | `worker/backend/electron/index.ts:102-200` (`appPath`, `oldProfilePath` come from the first `postMessage`, validated by `worker/backend/electron/types.ts`) | Yes (`node:fs`, `node:path`) | The bridge sends `{appPath}` as the first message, as `app/app.ts:453-462` does |
| `import.meta.env.*` (~33 keys: `BUILD_*`, `DEBUG`, `*_SERVER_URL`, `*_PATH`, `CHAT_SERVER_KEY`, `TLS_CERTIFICATE_PINS`, …) | Throughout. Config is in `common/config.ts` and `../config/base.js` | Build-time | **Build item**: our `vite.config.ts` must `define` all of them. Copy from upstream's vite config for the consumer/live variant |
| `import.meta.glob('/migrations/*.sql', {query:'?raw'})` | `common/node/db/migrations.ts:24-26` | Vite-only | **Build item**: works if the backend is bundled with vite (as PLAN plans) |
| **Native addon `better-sqlcipher`** (threema-ch fork `12.10.0-sqlcipher4.16.0-bearssl0.6`) | `common/node/db/sqlite.ts:4`; `migrations.ts`; `query-runner.ts` | Native N-API addon | Must be rebuilt for Node 22 ABI and Sailfish glibc (PLAN §5.4). It is loaded **inside a worker thread**, so it must be context-aware. better-sqlite3 is; confirm in the spike (task 5) |
| **Native addon `argon2`** (threema-ch fork `threema-20250402`) | `common/node/key-storage/crypto.ts:4` | Native (node-addon-api, context-aware) | Same rebuild as above |
| `node:zlib`, `node:crypto`, `node:stream`, `node:fs`, `node:path`, `node:constants`, `node:util`, `node:process` | `common/node/compressor.ts`, `common/node/file-storage/*`, `common/node/fs.ts`, … | Yes | None |
| **WASM: libthreema** `initLibthreema()` (wasm-bindgen 0.2.114, `--target web`) | `worker/backend/electron/index.ts:87`; package `packages/libthreema-wasm/package.json` (export → `build/wasm/web/libthreema.js`); built by `libs/libthreema/tools/build-wasm.sh` | `WebAssembly` yes. But with no argument, the `--target web` glue does `fetch(new URL('libthreema_bg.wasm', import.meta.url))`, which is a `file:` URL under Node, and **Node's `fetch` rejects `file:` URLs** ("not implemented... yet...", verified) | **Shim 3**: either (a) the host patches `fetch` to serve `file:` URLs with `Content-Type: application/wasm` so `index.ts` runs as-is, or (b) the host owns its own `run()` and calls `initLibthreema({module_or_path: fs.readFileSync(wasmPath)})`. (`build-wasm.sh` also supports `--target=nodejs`, but that would mean a second libthreema build) |
| **TLS SPKI pinning** (`TLS_CERTIFICATE_PINS`) | Done by Electron main for the whole session: `electron/electron-main.ts:1259-1274`, `electron/tls-cert-verifier.ts:118`. On-prem pin updates go through `electron.updatePublicKeyPins` (`common/dom/backend/index.ts:998,1031,1423`; `common/dom/backend/spki.ts:121`) | **No equivalent**. Node `fetch`/`WebSocket` only do CA validation | **Shim 4 (security, not a crash)**: install an undici `Agent` with `connect.checkServerIdentity` that checks SPKI SHA-256 against the pins, as the global dispatcher (`Symbol.for('undici.globalDispatcher.1')`). **Verified**: both global `fetch` and global `WebSocket` in Node 22.17 route through that dispatcher. Needs `undici` from npm (≥7 days old; match bundled 6.21.x) or a hand-written dispatcher |
| `IFrontendElectronService` (14 methods: `updatePublicKeyPins`, `removeOldProfiles`, `restartApp*`, `logToFile`, `getOppFile`/`checkOppFile`/fallback variants, `remoteSecret*`, `beforeRestart`, `registerInvalidCertificatePins`, `signalRestartReady`, `setScreenshotProtection`) | Interface `common/electron-service.ts:12-109`. Wrapped at `common/dom/backend/index.ts:521`. Called at `index.ts:998,1031,1423,1966,2087,2157`; `spki.ts:44,91,121`; `remote-secret/index.ts`; `common/dom/update/index.ts:125` | n/a (runs on the app side) | **Shim 5 (bridge)**: implement it in the bridge. For consumer builds most methods are no-ops; OPPF/pins are only used on-prem (asserted at `electron-main.ts:1089`) |
| Other `BackendInit` endpoints: `mediaEndpoint` (`generateImageThumbnail`, `generateVideoThumbnail`, `refreshThumbnailCacheForMessage`, `common/media.ts:24-42`), `notificationEndpoint` (`create`/`update`, `common/notification.ts:150-154`), `systemDialogEndpoint` (`common/system-dialog.ts`), `webRtcEndpoint` (`createGroupCallContext`, `common/webrtc/index.ts:14`), `systemInfo` | `common/dom/backend/index.ts:224-231,521-541` | n/a | **Shim 5 (bridge)** as well. `systemDialog` must swallow `manual-app-update`: the `Updater` polls Threema's update server and opens that dialog on Linux (`common/dom/update/index.ts:72-77`; the job starts at `background-jobs.ts:133`) |
| Main-thread `Worker` object for `ensureEndpoint(worker)` / `worker.addEventListener` | `app/app.ts:430-462,631` (what the bridge replaces) | `worker_threads.Worker` is an `EventEmitter` with **no `addEventListener`** (verified) | **Shim 6 (bridge)**: an `EventTarget` adapter around the Node `Worker` that is `instanceof` the global `Worker` placeholder from Shim 1 |
| `AudioContext` | `common/utils/audio.ts:40,73` | No | **Avoid in MVP**: only reached when sending audio files (`common/viewmodel/conversation/main/controller/helpers.ts:28-94`) |
| `OffscreenCanvas`, WebCodecs (via `mediabunny` 1.34.4 `Input`/`VideoSampleSink`/`Output`) | `common/utils/video.ts:34-40,148-196,217-240` | No `OffscreenCanvas`/`VideoDecoder`/`VideoEncoder` | **Avoid in MVP**: only reached when sending video (`helpers.ts:26,35-41`). `isVideoFileType` at `task/common/file.ts:69` is just a string check. Importing `mediabunny` at module load should be harmless; confirm in the spike |
| WebRTC (`RTCPeerConnection` etc.) | Not called in the worker. Group calls go through `webRtcEndpoint` to the frontend; `@threema/webrtc/sdp` is pure parsing | n/a | Out of scope (PLAN §5.5). The bridge's `createGroupCallContext` stub can reject |

### External modules in the closure

`@badrap/valita`, `@bufbuild/protobuf`, `protobufjs`, `long`, `tweetnacl`, `fast-sha256`, `synchronous-promise`,
`ts-sql-query`, `web-streams-polyfill`, `@mattiasbuelens/web-streams-adapter`, `mediabunny`,
`emojibase-data` (JSON), `argon2`, `better-sqlcipher`, workspace `@threema/{crypto,protocol,ts-utils,webrtc,libthreema-wasm}`.
A grep of `packages/crypto/src` and `packages/protocol/src` found no `self`, `navigator`, `fetch` or `WebAssembly`
use. **No `electron` import** anywhere in the closure. `packages/electron`, `packages/dom` and `packages/workers`
are not reachable.

## Worker ↔ app communication (endpoint / modified Comlink)

- **How it works:**
  1. The worker calls `main()`, which does `createEndpointService(...)` (`common/dom/utils/endpoint.ts:57-100`)
     and `endpoint.exposeProxy(creator, ensureEndpoint(self), …)` (`backend-worker.ts:94`).
  2. The app wraps the same pipe with `endpoint.wrap(ensureEndpoint(worker), …)` (`app/app.ts:631`).
  3. Each later proxy gets a fresh `MessageChannel` (`createEndpointPair`, `common/dom/utils/endpoint.ts:92-97`).
     One port is transferred, and calls/returns are `postMessage({...wireValue, id}, transfers)`
     (`common/utils/endpoint.ts:1064-1067,1203-1206`).
  4. Custom transfer handlers (`TRANSFER_HANDLER` / `PROXY_HANDLER` / `THROW_HANDLER`, stores, AbortRaisers,
     errors) serialize to plain data plus transferables (ports, `ArrayBuffer`s).
  5. Lifetime is tracked with `WeakMap` + `FinalizationRegistry`. Ports are closed on RELEASE only when
     `constructor.name === 'MessagePort'` (`:646-651`).
- **Over `worker_threads`:** everything the endpoint layer needs is present and behaves the same, all verified
  on 22.17.0: `MessageChannel`, transferring `MessagePort`/`ArrayBuffer` through `parentPort`, received ports
  that are `instanceof MessagePort`, `addEventListener('message')` with `MessageEvent.data`, auto-start without
  `start()`, structured clone of `Blob`/`File`/`Error`/`Map`/`DOMException`, and `FinalizationRegistry`.
- **Two things don't line up:**
  1. The root endpoints. The worker has no `self`, and the main side has a Node `Worker` with no
     `addEventListener`. Shims 1 and 6 fix both.
  2. The `instanceof Worker` check would throw because there is no global `Worker`. Defining the globals from
     Shim 1 fixes it.
- Node `MessagePort`s keep the event loop alive. That is fine for a daemon, but the bridge should `close()`/
  `terminate()` explicitly on shutdown.

## DESK-79

`TODO(DESK-79)` is still open in beta66 at `electron/electron-main.ts:1238` and `:1241`. Upstream keeps
`nodeIntegrationInWorker: true` because Electron has no preload scripts for workers
(electron/electron#28620), and wants `nodeIntegrationInWorker: false` + `sandbox: true` "once worker preload
scripts are supported". If that ever lands, the `common/node/*` factories (DB, key storage, fs, logging) would
probably move behind IPC. That is the risk in PLAN §5.2, and there is no movement on it in this tag. Watch
`electron-main.ts` and `worker/backend/electron/index.ts` on every bump.

## What a text-only MVP can avoid

- **Media send/transcode:** `common/utils/audio.ts` (`AudioContext`) and `common/utils/video.ts`
  (`OffscreenCanvas`, WebCodecs via mediabunny). They are only reached from
  `common/viewmodel/conversation/main/controller/helpers.ts` when sending audio/video.
- **Thumbnails:** `mediaEndpoint` (`generateImageThumbnail`/`generateVideoThumbnail`) is a bridge-side
  service; its stubs can reject or return `undefined`.
- **Group calls / WebRTC:** `webRtcEndpoint`, `common/webrtc/*`, `fetch-sfu.ts`.
- **Updater:** `common/dom/update/*`. The bridge's `systemDialog` should drop the dialog; ideally the job is
  disabled.
- **Work/on-prem:** `fetch-work.ts`, OPPF fetching (`electron.getOppFile`, `spki.ts`), and `background-jobs.ts`
  logo fetch. These are consumer-irrelevant.
- **Receiving** media still works for raw blobs (plain `fetch` + crypto). Only previews/thumbnails need the Qt
  side.

## Open items for the host spike (PLAN §4 task 5)

- Live mediator/rendezvous handshake from undici. A browser/Electron sends an `Origin` header and a Chromium
  `User-Agent`; undici does not. Unverified whether the servers care.
- That `better-sqlcipher` and `argon2` load inside a worker thread (context-aware) after the Node 22 rebuild.
- That `mediabunny` and the libthreema glue import cleanly under Node with no DOM globals.
- The exact `import.meta.env` set for a consumer/live build, taken from upstream's vite config.
