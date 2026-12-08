// SPDX-License-Identifier: AGPL-3.0-only
// Runs as a worker thread for test/host-shims.test.mjs: loads shims 1 + 2 (src/host/worker-scope.ts) and reports
// what upstream's worker code would see as `self`.
import {register} from 'node:module';
import {parentPort} from 'node:worker_threads';

register('./ts-resolve.mjs', import.meta.url);
await import('../../src/host/worker-scope.ts');

const scope = globalThis.self;
// Echo through the scope's own event methods, as upstream's endpoint uses them.
scope.addEventListener('message', (event) => scope.postMessage({echo: event.data}));
parentPort.postMessage({
    ready: true,
    constructorName: scope.constructor.name,
    isMessagePort: scope instanceof MessagePort,
    isWorkerGlobalScope: scope instanceof globalThis.WorkerGlobalScope,
    workerGlobal: typeof globalThis.Worker === 'function',
    performance: scope.performance === globalThis.performance,
    webSocketStatic: scope.WebSocket?.OPEN,
    setTimeoutIn: 'setTimeout' in scope,
    crypto: scope.crypto === globalThis.crypto,
    onLine: scope.navigator.onLine,
});
