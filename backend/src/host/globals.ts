// SPDX-License-Identifier: AGPL-3.0-only
// Globals that upstream's `ensureEndpoint()` tests with `instanceof` (common/dom/utils/endpoint.ts).
// Node has `MessagePort` but no `Worker` or `WorkerGlobalScope`, so `x instanceof Worker` throws.

export class WorkerGlobalScope extends EventTarget {}

/** `worker`: {@link WorkerEndpoint} on the main thread (worker-endpoint.ts), {@link BlobWorker} in the worker thread. */
export function installEndpointGlobals(worker: abstract new (...args: never[]) => object): void {
    Object.assign(globalThis, {Worker: worker, WorkerGlobalScope});
}
