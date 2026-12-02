// SPDX-License-Identifier: AGPL-3.0-only
// Globals that upstream's `ensureEndpoint()` tests with `instanceof` (common/dom/utils/endpoint.ts).
// Node has `MessagePort` but no `Worker` or `WorkerGlobalScope`, so `x instanceof Worker` throws.

export class WorkerGlobalScope extends EventTarget {}

/** Placeholder; the main thread replaces it with {@link WorkerEndpoint} (see worker-endpoint.ts). */
class WorkerPlaceholder extends EventTarget {}

export function installEndpointGlobals(worker: abstract new (...args: never[]) => object = WorkerPlaceholder): void {
    Object.assign(globalThis, {Worker: worker, WorkerGlobalScope});
}
