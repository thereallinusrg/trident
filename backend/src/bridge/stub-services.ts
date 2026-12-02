// SPDX-License-Identifier: AGPL-3.0-only
// Shim 5: the app-side services the backend calls through `BackendInit`. For the spikes every method
// is a logged no-op; the bridge replaces them one by one (electron, media, notification, dialogs, WebRTC).
import type {ServicesForBackendController} from '~/common/backend';
import type {Logger} from '~/common/logging';

type StubbedServices = Pick<
    ServicesForBackendController,
    'electron' | 'media' | 'notification' | 'systemDialog' | 'webRtc'
>;

function stubService(name: string, log: Logger): object {
    return new Proxy(
        {},
        {
            get: (_target, prop) =>
                typeof prop === 'symbol' || prop === 'then'
                    ? undefined
                    : (...args: unknown[]) => {
                          log.warn(`stub: ${name}.${prop}()`, ...args);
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
        systemDialog: stubService('systemDialog', log),
        webRtc: stubService('webRtc', log),
    } as unknown as StubbedServices;
}
