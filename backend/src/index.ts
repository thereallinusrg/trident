// SPDX-License-Identifier: AGPL-3.0-only
// trident-backend: runs upstream's backend worker and serves RPC v1 (rpc-schema/v1.md) on a Unix socket.
//
//   node dist/index.cjs <profile-dir> [socket-path] [cache-dir]
//   (defaults: <profile-dir>/trident.sock, <profile-dir>/cache; decrypted media goes to <cache-dir>/media)
// First: drops debug output before anything logs.
import './host/log-level';

import * as fs from 'node:fs';
import * as path from 'node:path';

import {CONSOLE_LOGGER, TagLogger} from '~/common/logging';

import {MediaCache} from './bridge/media-cache';
import {RpcServer} from './bridge/rpc-server';
import {BridgeSession} from './bridge/session';
import {installMainThreadGlobals} from './host/worker-endpoint';

installMainThreadGlobals();

// Exit with the app. If the app is killed (crash, OOM, RPM upgrade) it can't stop us, and an orphaned backend
// keeps the app's sandbox alive, so the launcher won't start the app again. The app keeps our stdin a pipe, which
// closes when it is gone, however it ends (#63). Started by hand (a terminal, /dev/null) there is no such signal.
const stdin = fs.fstatSync(0);
if (stdin.isFIFO() || stdin.isSocket()) {
    process.stdin.on('end', () => process.exit(0));
    process.stdin.resume();
}
// The app stops us with SIGTERM; exit normally so the 'exit' handlers (media cache) run.
process.on('SIGTERM', () => process.exit(0));
// Anything unhandled leaves the bridge in an unknown state: exit non-zero, and the app starts us again.
process.on('unhandledRejection', (reason: unknown) => {
    CONSOLE_LOGGER.error('trident-backend: unhandled rejection:', reason);
    process.exit(1);
});

async function main(): Promise<void> {
    const [profileDir, socketPath, cacheDir] = process.argv.slice(2);
    if (profileDir === undefined) {
        throw new Error('Usage: node dist/index.cjs <profile-dir> [socket-path] [cache-dir]');
    }
    const appPath = path.resolve(profileDir);
    fs.mkdirSync(appPath, {recursive: true, mode: 0o700});
    const cacheRoot = path.resolve(cacheDir ?? path.join(appPath, 'cache'));
    const media = new MediaCache(path.join(cacheRoot, 'media'));
    media.purge();
    process.on('exit', () => media.purge());
    // The app's prepared files for messages.sendFiles; leftovers of a crash go too.
    const outbox = path.join(cacheRoot, 'outbox');
    fs.rmSync(outbox, {recursive: true, force: true});
    process.on('exit', () => fs.rmSync(outbox, {recursive: true, force: true}));

    const logging = TagLogger.styled(CONSOLE_LOGGER, 'bridge', 'color: white; background: #1d5b8f;');
    // The server needs the session's handlers and the session needs the server's notify: late-bind.
    let server: RpcServer | undefined;
    const session = new BridgeSession(
        appPath,
        media,
        logging,
        (method, params) => server?.notify(method, params),
        outbox,
    );
    server = new RpcServer(session.handlers, logging.logger('rpc'));
    await server.listen(socketPath ?? path.join(appPath, 'trident.sock'));
    await session.start();
}

main().catch((error: unknown) => {
    CONSOLE_LOGGER.error('trident-backend failed:', error);
    process.exit(1);
});
