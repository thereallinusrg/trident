// SPDX-License-Identifier: AGPL-3.0-only
// The `settings.*` methods.
import * as v from '@badrap/valita';

import type {Settings} from '../../../rpc-schema/v1';
import {
    parseParams,
    type SessionContext,
} from '../context';
import type {RpcHandlers} from '../rpc-server';

const SETTINGS_PARAMS = v.object({
    autoDownload: v.union(v.literal('off'), v.literal('restricted'), v.literal('always')).optional(),
});
// mirrors ud/common/settings/media.ts (RESTRICTED_DOWNLOAD_SIZE_IN_MB)
const RESTRICTED_DOWNLOAD_SIZE_IN_MB = 10;

/** Desktop's media settings (settings/internal/media-settings/helpers.ts): auto-download never, below 10 MB, or
 *  always. Local to this device, like Desktop's. */
async function getSettings(ctx: SessionContext): Promise<Settings> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    const {autoDownload} = (await ctx.backend().model.user.mediaSettings).get().view;
    return {
        autoDownload: !autoDownload.on ? 'off' : autoDownload.limitInMb === 0 ? 'always' : 'restricted',
        restrictedLimitMb: RESTRICTED_DOWNLOAD_SIZE_IN_MB,
    };
}

async function updateSettings(ctx: SessionContext, params: {autoDownload?: Settings['autoDownload']}): Promise<Settings> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    const store = await ctx.backend().model.user.mediaSettings;
    if (params.autoDownload !== undefined) {
        const autoDownload =
            params.autoDownload === 'off'
                ? {on: false as const}
                : {on: true as const, limitInMb: params.autoDownload === 'always' ? 0 : RESTRICTED_DOWNLOAD_SIZE_IN_MB};
        await store.get().controller.update({autoDownload});
    }
    return await getSettings(ctx);
}
export function settingsHandlers(ctx: SessionContext): Pick<RpcHandlers, 'settings.get' | 'settings.update'> {
    return {
        'settings.get': async () => await getSettings(ctx),
        'settings.update': async (params) => await updateSettings(ctx, parseParams(SETTINGS_PARAMS, params)),
    };
}
