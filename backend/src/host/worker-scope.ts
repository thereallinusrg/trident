// SPDX-License-Identifier: AGPL-3.0-only
// Shims 1 + 2: a DedicatedWorkerGlobalScope look-alike as `self` inside the worker thread.
import {parentPort} from 'node:worker_threads';

import {BlobWorker} from './blob-worker';
import {installEndpointGlobals, WorkerGlobalScope} from './globals';

const port = parentPort;
if (port === null) {
    throw new Error('worker-scope must be loaded inside a worker thread');
}

/**
 * Forwards to `parentPort` but is not a `MessagePort` itself: upstream closes endpoints whose
 * constructor is named `MessagePort` on release, which would cut the worker's only channel.
 */
class DedicatedWorkerScope extends WorkerGlobalScope {
    public readonly crypto = globalThis.crypto;
    public readonly navigator = {
        userAgent: navigator.userAgent,
        language: navigator.language,
        languages: navigator.languages,
        hardwareConcurrency: navigator.hardwareConcurrency,
        platform: navigator.platform,
        // Node has no `onLine`; upstream only logs "Currently offline" when it is falsy.
        onLine: true,
    };

    public postMessage(message: unknown, transfer?: readonly unknown[]): void {
        port!.postMessage(message, transfer as never);
    }

    public override addEventListener(...args: Parameters<EventTarget['addEventListener']>): void {
        port!.addEventListener(...args);
    }

    public override removeEventListener(
        ...args: Parameters<EventTarget['removeEventListener']>
    ): void {
        port!.removeEventListener(...args);
    }
}

/**
 * In a real worker `self === globalThis`, and code such as wasm-bindgen's `js_sys::global()` looks
 * globals up on `self` first (libthreema's `web-time` needs `self.performance`). So everything the
 * scope does not define itself falls back to `globalThis`.
 */
function withGlobalFallback(scope: DedicatedWorkerScope): DedicatedWorkerScope {
    return new Proxy(scope, {
        get: (target, prop) => {
            if (prop in target) {
                // Bound so inherited EventTarget methods pass Node's brand check.
                const value: unknown = Reflect.get(target, prop, target);
                return typeof value === 'function' ? value.bind(target) : value;
            }
            // Not bound: globals like `WebSocket` must keep their statics, and Node's global
            // functions don't depend on `this`.
            return Reflect.get(globalThis, prop);
        },
        has: (target, prop) => prop in target || prop in globalThis,
    });
}

installEndpointGlobals(BlobWorker);
Object.defineProperty(globalThis, 'self', {
    value: withGlobalFallback(new DedicatedWorkerScope()),
    configurable: true,
});
