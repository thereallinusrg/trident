// SPDX-License-Identifier: AGPL-3.0-only
// Host shim spike (PLAN.md §4 task 5): run upstream's backend worker in a worker thread and let it
// create a fresh profile (key storage + database) from test data. No network.
//
//   node dist/index.cjs [profile-dir]
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {Worker as NodeWorker} from 'node:worker_threads';

import type {BackendCreator} from '~/common/dom/backend';
import {createEndpointService, ensureEndpoint} from '~/common/dom/utils/endpoint';
import type {SystemInfo} from '~/common/electron-ipc';
import {CONSOLE_LOGGER, TagLogger} from '~/common/logging';
import {getClientInfo} from '~/common/network/protocol/task/libthreema/utils';
import {parseTestData} from '~/common/test-data';

import {assembleStubBackendInit} from './bridge/stub-services';
import {installMainThreadGlobals, WorkerEndpoint} from './host/worker-endpoint';

installMainThreadGlobals();

async function main(): Promise<void> {
    const appPath = path.resolve(process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'trident-')));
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
    const creator = endpoint.wrap<BackendCreator>(
        ensureEndpoint(workerEndpoint as never),
        logging.logger('com.backend-creator'),
    );

    log.info(`hasIdentity before: ${await creator.hasIdentity()}`);

    const systemInfo: SystemInfo = {os: 'linux', arch: process.arch, locale: 'en', isSafeStorageAvailable: false};
    const testData = parseTestData(
        JSON.stringify({
            profile: {
                identity: 'ZZZZZZZZ',
                keyStoragePassword: 'trident-spike',
                privateKey: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex'),
            },
            serverGroup: '00',
            deviceIds: {d2mDeviceId: 123, cspDeviceId: 567},
            deviceCookie: '00'.repeat(16),
        }),
    );
    await creator.fromTestConfiguration(
        assembleStubBackendInit(endpoint, systemInfo, logging.logger('stub')),
        getClientInfo({systemInfo}),
        testData,
    );

    log.info(`hasIdentity after: ${await creator.hasIdentity()}`);
    for (const entry of fs.readdirSync(appPath, {recursive: true, withFileTypes: true})) {
        if (entry.isFile()) {
            const file = path.join(entry.parentPath, entry.name);
            log.info(`  ${path.relative(appPath, file)} (${fs.statSync(file).size} bytes)`);
        }
    }
    await worker.terminate();
}

main().then(
    () => process.exit(0),
    (error: unknown) => {
        CONSOLE_LOGGER.error('Spike failed:', error);
        process.exit(1);
    },
);
