// SPDX-License-Identifier: AGPL-3.0-only
// The `settings.*` methods.
import * as v from '@badrap/valita';

import {APP_CONFIG} from '~/app/config';
import {KeyStorageError} from '~/common/key-storage/common';

import {ErrorCode, type Settings} from '../../../rpc-schema/v1';
import {
    parseParams,
    type SessionContext,
} from '../context';
import {RpcError, type RpcHandlers} from '../rpc-server';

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
        minPasswordLength: APP_CONFIG.MIN_PASSWORD_LENGTH,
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
const CHANGE_PASSWORD_PARAMS = v.object({currentPassword: v.string(), newPassword: v.string()});

/**
 * Desktop's ChangePassword.svelte: the key storage encrypted with the new password. Desktop restarts afterwards, for its
 * own saved password; here the backend keeps running and the app replaces its saved copy (Sailfish Secrets).
 */
async function changePassword(
    ctx: SessionContext,
    params: {currentPassword: string; newPassword: string},
): Promise<object> {
    const backend = ctx.backend();
    if (params.newPassword.length < APP_CONFIG.MIN_PASSWORD_LENGTH) {
        throw new RpcError(
            ErrorCode.INVALID_PARAMS,
            `The password needs at least ${APP_CONFIG.MIN_PASSWORD_LENGTH} characters`,
        );
    }
    try {
        await backend.keyStorage.setPassword(params.currentPassword, params.newPassword);
    } catch (error) {
        // Desktop treats every other key storage error as a wrong password too (DESK-383); here it is a backend error.
        if (error instanceof KeyStorageError && error.type === 'undecryptable') {
            throw new RpcError(ErrorCode.WRONG_PASSWORD, 'The current password is wrong');
        }
        throw new RpcError(ErrorCode.BACKEND_ERROR, `Changing the password failed: ${String(error)}`);
    }
    ctx.log.info('Password changed');
    return {};
}

export function settingsHandlers(ctx: SessionContext): Pick<RpcHandlers, 'settings.get' | 'settings.update' | 'password.change'> {
    return {
        'settings.get': async () => await getSettings(ctx),
        'settings.update': async (params) => await updateSettings(ctx, parseParams(SETTINGS_PARAMS, params)),
        'password.change': async (params) => await changePassword(ctx, parseParams(CHANGE_PASSWORD_PARAMS, params)),
    };
}
