// SPDX-License-Identifier: AGPL-3.0-only
// Shim 5: the app-side services the backend calls through `BackendInit`. For the spikes every method
// is a logged no-op; the bridge replaces them one by one (electron, media, WebRTC; notification and systemDialog
// already are).
import type {ServicesForBackendController} from '~/common/backend';
import type {Logger} from '~/common/logging';

type StubbedServices = Pick<
    ServicesForBackendController,
    'electron' | 'media' | 'notification' | 'webRtc'
>;

/** An argument's type, never its value: upstream passes decrypted media and log lines (#68). */
function typeOf(value: unknown): string {
    if (value === null) {
        return 'null';
    }
    if (typeof value === 'object') {
        return (value as object).constructor?.name ?? 'object';
    }
    return typeof value;
}

// Every method returns `undefined`. Upstream copes where it matters: `media.generateThumbnail` → no thumbnail is
// stored (`regenerateThumbnail` in `common/model/message/common.ts`).
export function stubService(name: string, log: Pick<Logger, 'warn'>): object {
    return new Proxy(
        {},
        {
            get: (_target, prop) =>
                typeof prop === 'symbol' || prop === 'then'
                    ? undefined
                    : (...args: unknown[]) => {
                          log.warn(`stub: ${name}.${prop}(${args.map(typeOf).join(', ')})`);
                          return undefined;
                      },
        },
    );
}

export function createStubServices(log: Logger): StubbedServices {
    return {
        electron: stubService('electron', log),
        media: stubService('media', log),
        notification: stubService('notification', log),
        webRtc: stubService('webRtc', log),
        // cast: each stub is a Proxy that answers every method name, which TypeScript can't type as the service.
    } as unknown as StubbedServices;
}
