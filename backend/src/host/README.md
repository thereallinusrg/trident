# host/ — Electron-worker environment shim

Emulates the Electron renderer Web Worker environment (`self`, `postMessage`, DOM `WebSocket`, settings,
logging) that upstream's backend worker expects, using plain Node.js `worker_threads`.

Every shim must be documented here (docs/PLAN.md §4 task 5).
