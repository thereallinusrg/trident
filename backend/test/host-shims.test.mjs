// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for the worker-thread shims (src/host/worker-scope.ts, README shims 1 + 2), in a real worker thread
// (#73). The start of the whole bundle with every shim is covered by rpc.test.mjs. Needs no build.
import {Worker} from 'node:worker_threads';
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

function next(worker) {
    return new Promise((resolve, reject) => {
        worker.once('message', resolve);
        worker.once('error', reject);
    });
}

test('worker-scope: self looks like a DedicatedWorkerGlobalScope and falls back to globalThis', async () => {
    const worker = new Worker(new URL('fixtures/worker-scope-child.mjs', import.meta.url));
    try {
        const report = await next(worker);
        assert.equal(report.ready, true);
        // Upstream closes endpoints named MessagePort on release; that would cut the worker's only channel.
        assert.notEqual(report.constructorName, 'MessagePort');
        assert.equal(report.isMessagePort, false);
        // ensureEndpoint() tests these with instanceof.
        assert.equal(report.isWorkerGlobalScope, true);
        assert.equal(report.workerGlobal, true);
        // wasm-bindgen looks globals up on self first (libthreema's web-time needs self.performance).
        assert.equal(report.performance, true);
        // Unbound, so statics survive.
        assert.equal(report.webSocketStatic, 1);
        assert.equal(report.setTimeoutIn, true);
        assert.equal(report.crypto, true);
        assert.equal(report.onLine, true);

        // Messages reach self's listeners, and self.postMessage reaches the main thread.
        const echoed = next(worker);
        worker.postMessage({hello: 1});
        assert.deepEqual(await echoed, {echo: {hello: 1}});
    } finally {
        await worker.terminate();
    }
});
