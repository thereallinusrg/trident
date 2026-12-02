// SPDX-License-Identifier: AGPL-3.0-only
// Shim 5: the app-side services the backend calls through `BackendInit`. For the spike every method
// is a logged no-op; the bridge replaces them one by one (electron, media, notification, dialogs, WebRTC).
import type {BackendInit} from '~/common/dom/backend';
import type {EndpointService} from '~/common/utils/endpoint';
import type {Logger} from '~/common/logging';
import type {SystemInfo} from '~/common/electron-ipc';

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

/** Mirrors `assembleBackendInit()` in upstream's common/dom/backend/controller.ts. */
export function assembleStubBackendInit(
    endpoint: EndpointService,
    systemInfo: SystemInfo,
    log: Logger,
): BackendInit {
    const remotes = Object.fromEntries(
        (['electron', 'media', 'notification', 'systemDialog', 'webRtc'] as const).map((name) => {
            const {local, remote} = endpoint.createEndpointPair();
            endpoint.exposeProxy(stubService(name, log) as never, local as never, log);
            return [`${name}Endpoint`, remote];
        }),
    );
    return endpoint.transfer({...remotes, systemInfo} as unknown as BackendInit, Object.values(remotes) as never);
}
