// SPDX-License-Identifier: AGPL-3.0-only
// Linking spike (PLAN.md §4 task 6): upstream's BackendController with a terminal linking wizard. On first
// run it links as a new device (QR code in the terminal and as PNG); afterwards it unlocks the profile.
// Logs the last message of every conversation as it changes.
//
//   node dist/index.cjs <profile-dir>
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {Worker as NodeWorker} from 'node:worker_threads';

import {ResettableDelayed} from '@threema/ts-utils/delayed/resettable-delayed';

import type {ServicesForBackendController} from '~/common/backend';
import type {BackendCreator, CertificatePinRecoveryHandle, LoadingState} from '~/common/dom/backend';
import {BackendController} from '~/common/dom/backend/controller';
import {createEndpointService, ensureEndpoint} from '~/common/dom/utils/endpoint';
import type {SystemInfo} from '~/common/electron-ipc';
import {MessageDirection} from '~/common/enum';
import {CONSOLE_LOGGER, type Logger, TagLogger} from '~/common/logging';
import type {RemoteProxy} from '~/common/utils/endpoint';
import {WritableStore} from '~/common/utils/store';

import {createStubServices} from './bridge/stub-services';
import {createTerminalLinkingWizard} from './bridge/terminal-linking-wizard';
import {installMainThreadGlobals, WorkerEndpoint} from './host/worker-endpoint';

installMainThreadGlobals();

/** Spike only: a random key storage password kept next to the profile. */
function loadOrCreatePassword(profileDir: string): string {
    const file = path.join(profileDir, 'spike-password');
    if (!fs.existsSync(file)) {
        fs.writeFileSync(file, crypto.randomBytes(24).toString('base64url'), {mode: 0o600});
    }
    return fs.readFileSync(file, 'utf8');
}

/** Log the last message of each conversation whenever it changes. */
async function logMessages(backend: BackendController, log: Logger): Promise<void> {
    const watched = new Set<unknown>();
    const conversations = await backend.model.conversations.getAll();
    conversations.subscribe((set) => {
        for (const conversation of set) {
            if (watched.has(conversation)) {
                continue;
            }
            watched.add(conversation);
            void conversation
                .get()
                .controller.lastMessageStore()
                .then((lastMessage) =>
                    lastMessage.subscribe((message) => {
                        if (message === undefined) {
                            return;
                        }
                        const {type, ctx, view} = message.get();
                        const direction = ctx === MessageDirection.INBOUND ? 'inbound' : 'outbound';
                        const text = 'text' in view ? view.text : '';
                        log.info(
                            `[conversation ${conversation.get().ctx}] ${direction} ${type} message at ${view.createdAt.toISOString()}: ${text}`,
                        );
                    }),
                );
        }
    });
}

async function main(): Promise<void> {
    const profileDir = process.argv[2];
    if (profileDir === undefined) {
        throw new Error('Usage: node dist/index.cjs <profile-dir>');
    }
    const appPath = path.resolve(profileDir);
    fs.mkdirSync(appPath, {recursive: true, mode: 0o700});
    const password = loadOrCreatePassword(appPath);

    const logging = TagLogger.styled(CONSOLE_LOGGER, 'bridge', 'color: white; background: #1d5b8f;');
    const log = logging.logger('spike');

    const worker = new NodeWorker(path.join(__dirname, 'backend-worker.cjs'), {name: 'Backend Worker'});
    worker.on('error', (error) => {
        log.error('Unhandled exception in worker:', error);
        process.exit(1);
    });
    const workerEndpoint = new WorkerEndpoint(worker);

    // Same handshake as app.ts: send the app path, wait for the worker's ready message.
    await new Promise<void>((resolve) => {
        workerEndpoint.addEventListener('message', () => resolve(), {once: true});
        workerEndpoint.postMessage({appPath, oldProfilePath: undefined});
    });
    log.info(`Worker ready, profile directory: ${appPath}`);

    const endpoint = createEndpointService({logging});
    const systemInfo: SystemInfo = {os: 'linux', arch: process.arch, locale: 'en', isSafeStorageAvailable: false};
    const services: ServicesForBackendController = {
        ...createStubServices(logging.logger('stub')),
        endpoint,
        logging,
        systemInfo,
    };
    const loadingStateStore = new WritableStore<LoadingState>({state: 'pending'});
    loadingStateStore.subscribe((state) => log.info(`Loading state: ${state.state}`));

    const [backend, identityIsReady] = await BackendController.create(
        undefined,
        services,
        endpoint.wrap<BackendCreator>(
            ensureEndpoint(workerEndpoint as never),
            logging.logger('com.backend-creator'),
        ) as unknown as RemoteProxy<BackendCreator>,
        loadingStateStore,
        undefined,
        password,
        new ResettableDelayed<RemoteProxy<CertificatePinRecoveryHandle>>('CertificatePinRecoveryHandle'),
        new WritableStore<boolean>(false),
        createTerminalLinkingWizard(appPath, password, logging.logger('linking')),
        async () => await Promise.resolve(password),
        async () => await Promise.resolve(false),
        async () => await Promise.reject(new Error('Work credentials are not supported')),
        async () => await Promise.reject(new Error('OnPrem is not supported')),
        async () => await Promise.reject(new Error('Key storage migration failed')),
        async () => await Promise.resolve(false),
    );
    log.info(`Backend ready (identity ready: ${identityIsReady}), user ${backend.user.identity}`);
    backend.connectionState.subscribe((state) => log.info(`Connection state: ${state}`));
    await logMessages(backend, log);
}

main().catch((error: unknown) => {
    CONSOLE_LOGGER.error('Spike failed:', error);
    process.exit(1);
});
