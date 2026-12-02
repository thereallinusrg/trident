// SPDX-License-Identifier: AGPL-3.0-only
// Shim 6: main-thread side. Node's `Worker` is an EventEmitter; upstream's endpoint layer wants a DOM
// `Worker` (EventTarget with `postMessage`) that passes `instanceof Worker`.
import type {Worker as NodeWorker} from 'node:worker_threads';

import {installEndpointGlobals} from './globals';

export class WorkerEndpoint extends EventTarget {
    public constructor(private readonly _worker: NodeWorker) {
        super();
        _worker.on('message', (data: unknown) => this.dispatchEvent(new MessageEvent('message', {data})));
    }

    public postMessage(message: unknown, transfer?: readonly unknown[]): void {
        this._worker.postMessage(message, transfer as never);
    }
}

/** Main thread: `self` (for `self.navigator` in `getClientInfo`) and the `instanceof` globals. */
export function installMainThreadGlobals(): void {
    installEndpointGlobals(WorkerEndpoint);
    Object.defineProperty(globalThis, 'self', {value: globalThis, configurable: true});
}
