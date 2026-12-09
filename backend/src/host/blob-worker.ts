// SPDX-License-Identifier: AGPL-3.0-only
// The backend worker thread's `Worker` global (#37). Upstream only tests `instanceof Worker` there, but
// mediabunny's AAC encoder sees `Worker` defined and starts its encoding worker the web way, from a blob: URL. This
// runs that script as a Node worker thread and speaks the DOM `Worker` API to the caller.
import {resolveObjectURL} from 'node:buffer';
import {type Transferable, Worker as NodeWorker} from 'node:worker_threads';

export class BlobWorker extends EventTarget {
    private readonly _worker: Promise<NodeWorker>;

    public constructor(url: string | URL) {
        super();
        // Now: the caller revokes the URL right after constructing.
        const blob = resolveObjectURL(String(url));
        if (blob === undefined) {
            throw new Error(`Worker: only blob: URLs can be started here, not ${String(url)}`);
        }
        this._worker = blob.text().then((script) => {
            const worker = new NodeWorker(script, {eval: true});
            worker.on('message', (data: unknown) => this.dispatchEvent(new MessageEvent('message', {data})));
            worker.on('error', (error) => {
                console.error('BlobWorker: the worker failed:', error);
                this.dispatchEvent(new Event('error'));
            });
            return worker;
        });
    }

    public postMessage(message: unknown, transfer?: readonly Transferable[] | {transfer?: readonly Transferable[]}): void {
        const list = Array.isArray(transfer) ? transfer : (transfer as {transfer?: readonly Transferable[]})?.transfer;
        void this._worker.then((worker) => worker.postMessage(message, list === undefined ? undefined : [...list]));
    }

    public terminate(): void {
        void this._worker.then(async (worker) => await worker.terminate());
    }
}
