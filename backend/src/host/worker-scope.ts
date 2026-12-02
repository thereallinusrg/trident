// SPDX-License-Identifier: AGPL-3.0-only
// Shims 1 + 2: a DedicatedWorkerGlobalScope look-alike as `self` inside the worker thread.
import {parentPort} from 'node:worker_threads';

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

installEndpointGlobals();
Object.defineProperty(globalThis, 'self', {value: new DedicatedWorkerScope(), configurable: true});
