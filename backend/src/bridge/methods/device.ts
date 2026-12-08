// SPDX-License-Identifier: AGPL-3.0-only
// `profile.get` and the `device.*` methods.
import * as fs from 'node:fs';
import * as path from 'node:path';

import * as v from '@badrap/valita';

import type {BackendController} from '~/common/dom/backend/controller';
import {ensureDeviceName, isDeviceName} from '~/common/network/types';

import {ErrorCode, type Profile} from '../../../rpc-schema/v1';
import {
    parseParams,
    type SessionContext,
} from '../context';
import {RpcError, type RpcHandlers} from '../rpc-server';

const RENAME_DEVICE_PARAMS = v.object({name: v.string()});
const UNLINK_PARAMS = v.object({force: v.boolean().optional()});

async function getProfile(ctx: SessionContext): Promise<Profile> {
    const backend = ctx.backend();
    // eslint-disable-next-line @typescript-eslint/await-thenable
    const settings = await backend.model.user.devicesSettings;
    return {identity: backend.user.identity, deviceName: settings.get().view.deviceName};
}

/** Like Desktop's DevicesSettings.svelte: reconnect, so the mediator gets the new name. */
async function setDeviceName(backend: BackendController, name: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    const settings = await backend.model.user.devicesSettings;
    await settings.get().controller.update({deviceName: ensureDeviceName(name)});
    await backend.connectionManager.disconnect();
}

async function renameDevice(ctx: SessionContext, name: string): Promise<object> {
    const backend = ctx.backend();
    const trimmed = name.trim();
    if (!isDeviceName(trimmed)) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, 'Empty device name');
    }
    await setDeviceName(backend, trimmed);
    return {};
}

/** Upstream's DEFAULT_DEVICE_NAME (`ud/common/model/settings/devices.ts`), e.g. "Threema Beta for Desktop". */
const UPSTREAM_DEFAULT_DEVICE_NAME = `${import.meta.env.APP_NAME} for Desktop`;

/**
 * The phone lists linked devices by the name the mediator gets on connecting, which upstream defaults to
 * "<app> for Desktop". A device still called that is renamed "Trident" once ready (#102); a name the user chose stays.
 */
export async function replaceDefaultDeviceName(backend: BackendController): Promise<boolean> {
    // eslint-disable-next-line @typescript-eslint/await-thenable
    const settings = await backend.model.user.devicesSettings;
    if (settings.get().view.deviceName !== UPSTREAM_DEFAULT_DEVICE_NAME) {
        return false;
    }
    await setDeviceName(backend, 'Trident');
    return true;
}

/**
 * Desktop's "Remove ID and data" (DeleteProfileModal.svelte): drop this device from the mediator, delete the profile,
 * restart. The app restarts the backend, which comes up `unlinked`. With `force` (#69) the profile goes even if the
 * device can't drop itself from the mediator (offline, already removed by the phone, locked, failed), in any state.
 */async function unlink(ctx: SessionContext, params: {force?: boolean}): Promise<object> {
    const force = params.force === true;
    if (!force || ctx.state() === 'ready') {
        const backend = ctx.backend();
        try {
            await backend.connectionManager.selfKickFromMediator();
        } catch (error) {
            if (!force) {
                throw new RpcError(ErrorCode.BACKEND_ERROR, `Unlinking failed: ${String(error)}`);
            }
            ctx.log.warn(`Could not drop this device from the mediator, deleting the profile anyway: ${error}`);
        }
    }
    ctx.log.info('Unlinked; deleting the profile');
    await ctx.stopWorker();
    // Everything upstream keeps (data/, temp/); the socket stays until we exit.
    for (const entry of fs.readdirSync(ctx.appPath, {withFileTypes: true})) {
        if (!entry.isSocket()) {
            fs.rmSync(path.join(ctx.appPath, entry.name), {recursive: true, force: true});
        }
    }
    // After the response is sent.
    setTimeout(() => process.exit(0), 200);
    return {};
}
export function deviceHandlers(ctx: SessionContext): Pick<RpcHandlers, 'profile.get' | 'device.rename' | 'device.unlink'> {
    return {
        'profile.get': async () => await getProfile(ctx),
        'device.rename': async (params) => await renameDevice(ctx, parseParams(RENAME_DEVICE_PARAMS, params).name),
        'device.unlink': async (params) => await unlink(ctx, parseParams(UNLINK_PARAMS, params ?? {})),
    };
}
