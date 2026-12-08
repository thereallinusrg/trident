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

// Every method returns `undefined`, except those in `overrides`. Upstream copes where it matters:
// `media.generateThumbnail` → no thumbnail is stored (`regenerateThumbnail` in `common/model/message/common.ts`).
export function stubService(
    name: string,
    log: Pick<Logger, 'warn'>,
    overrides: Record<string, (...args: unknown[]) => unknown> = {},
): object {
    return new Proxy(
        {},
        {
            get: (_target, prop) =>
                typeof prop === 'symbol' || prop === 'then'
                    ? undefined
                    : (overrides[prop] ??
                      ((...args: unknown[]) => {
                          log.warn(`stub: ${name}.${prop}(${args.map(typeOf).join(', ')})`);
                          return undefined;
                      })),
        },
    );
}

/**
 * Upstream's electron main process restarts the app on these, and the worker then waits for an exit that never
 * comes (`eternalPromise()` after `restartApp()` in `common/dom/backend/controller.ts`): with a no-op it would hang.
 * Exiting does the same here, since the app restarts the backend whenever it exits (#53).
 */
const RESTART_METHODS = [
    'restartApp',
    'restartAppAndInstallUpdate',
    'remoteSecretErrorRestartApp',
    'remoteSecretSystemSuspensionRestartApp',
];

export function electronService(log: Pick<Logger, 'warn'>, exit: () => void): object {
    const overrides: Record<string, () => void> = {};
    for (const method of RESTART_METHODS) {
        overrides[method] = () => {
            log.warn(`electron.${method}(): exiting, the app restarts the backend`);
            exit();
        };
    }
    return stubService('electron', log, overrides);
}

export function createStubServices(log: Logger): StubbedServices {
    return {
        // After the current task, so the RPC answer or log line before it still goes out.
        electron: electronService(log, () => setTimeout(() => process.exit(0), 200)),
        media: stubService('media', log),
        notification: stubService('notification', log),
        webRtc: stubService('webRtc', log),
        // cast: each stub is a Proxy that answers every method name, which TypeScript can't type as the service.
    } as unknown as StubbedServices;
}
