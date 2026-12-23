// SPDX-License-Identifier: AGPL-3.0-only
// Starts the built bridge (dist/) with a fresh profile and talks RPC v1 to it. No network: the bridge
// stays in state `unlinked`. Covers the host shims (worker thread, wasm, native addons) and the RPC layer.
//
//   pnpm test   (after the build)
import {spawn} from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import {after, before, test} from 'node:test';
import * as assert from 'node:assert/strict';

import {checkRecorded, expectNotification, expectResult} from './schema.mjs';

const DIST = path.join(import.meta.dirname, '..', 'dist', 'index.cjs');

let tmp;
let bridge;
let socketPath;

/** Send raw lines, return the first `count` response objects. */
async function exchange(lines, count = lines.length) {
    const socket = net.createConnection(socketPath);
    socket.setEncoding('utf8');
    const responses = [];
    let buffer = '';
    return await new Promise((resolve, reject) => {
        socket.on('error', reject);
        socket.on('data', (chunk) => {
            buffer += chunk;
            for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
                const message = JSON.parse(buffer.slice(0, end));
                buffer = buffer.slice(end + 1);
                if (message.method === undefined) {
                    responses.push(message);
                } else {
                    expectNotification(message.method, message.params);
                }
                if (responses.length === count) {
                    socket.end();
                    resolve(responses);
                }
            }
        });
        socket.write(lines.map((line) => `${line}\n`).join(''));
    });
}

async function call(method, params) {
    const request = {jsonrpc: '2.0', id: 1, method, ...(params !== undefined ? {params} : {})};
    const [response] = await exchange([JSON.stringify(request)]);
    if (response.result !== undefined) {
        expectResult(method, response.result);
    }
    return response;
}

before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trident-test-'));
    socketPath = path.join(tmp, 's');
    // A file left in the media cache by an earlier run.
    fs.mkdirSync(path.join(tmp, 'profile', 'cache', 'media'), {recursive: true});
    fs.writeFileSync(path.join(tmp, 'profile', 'cache', 'media', 'stale.jpg'), 'x');
    bridge = spawn(process.execPath, [DIST, path.join(tmp, 'profile'), socketPath], {stdio: 'pipe'});
    let output = '';
    bridge.stdout.on('data', (chunk) => (output += chunk));
    bridge.stderr.on('data', (chunk) => (output += chunk));
    // The bridge is up once the worker answered `hasIdentity` and the state left the default.
    for (let attempt = 0; attempt < 120; attempt++) {
        if (bridge.exitCode !== null) {
            throw new Error(`Bridge exited with ${bridge.exitCode}:\n${output}`);
        }
        if (fs.existsSync(socketPath) && (await call('getState')).result?.state === 'unlinked') {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`Bridge did not reach state 'unlinked':\n${output}`);
});

after(() => {
    bridge?.kill();
    fs.rmSync(tmp, {recursive: true, force: true});
});

test('getState reports version 1 and an unlinked profile', async () => {
    assert.deepEqual((await call('getState')).result, {rpcVersion: 1, state: 'unlinked'});
});

test('debug.memory reports the process and both heaps (#123)', async () => {
    const {rss, external, bridge, worker} = (await call('debug.memory')).result;
    assert.ok(rss > 0 && external >= 0);
    for (const heap of [bridge, worker]) {
        assert.ok(heap.used > 0 && heap.used <= heap.total && heap.total <= heap.limit, JSON.stringify(heap));
    }
});

test('the socket is private', () => {
    assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600);
});

test('methods that need a ready backend are refused while unlinked', async () => {
    for (const [method, params] of [
        ['conversations.list', undefined],
        ['unlock', {password: 'x'}],
        ['messages.sendText', {conversationId: '1', text: 'x'}],
        ['messages.sendText', {conversationId: '1', text: 'x', quotedMessageId: '2'}],
        ['messages.sendLocation', {conversationId: '1', lat: 47.5, lon: 8.72}],
        ['messages.react', {conversationId: '1', messageId: '2', emoji: '👍'}],
        ['messages.forward', {conversationId: '1', messageId: '2', toConversationIds: ['3']}],
        ['conversations.forwardTargets', undefined],
        ['messages.edit', {conversationId: '1', messageId: '2', text: 'x'}],
        ['messages.details', {conversationId: '1', messageId: '2'}],
        ['settings.get', undefined],
        ['settings.update', {autoDownload: 'off'}],
        ['conversations.setVisibility', {conversationId: '1', visibility: 'pinned'}],
        ['conversations.empty', {conversationId: '1'}],
        ['conversations.delete', {conversationId: '1'}],
        ['password.change', {currentPassword: 'x', newPassword: 'y'}],
        ['messages.sendFiles', {conversationId: '1', files: [{path: '/tmp/x', mediaType: 'text/plain', fileName: 'x'}]}],
        ['messages.delete', {conversationId: '1', messageId: '2', forEveryone: true}],
        ['conversations.open', {conversationId: '1'}],
        ['conversations.markRead', {conversationId: '1'}],
        ['contacts.list', undefined],
        ['contacts.add', {identity: 'ECHOECHO'}],
        ['contacts.get', {identity: 'ECHOECHO'}],
        ['groups.get', {conversationId: '1'}],
        ['groups.create', {name: 'x', members: []}],
        ['groups.rename', {conversationId: '1', name: 'x'}],
        ['groups.setMembers', {conversationId: '1', members: []}],
        ['groups.leave', {conversationId: '1'}],
        ['groups.disband', {conversationId: '1', delete: true}],
        ['groups.delete', {conversationId: '1'}],
        ['profile.get', undefined],
        ['device.rename', {name: 'Jolla'}],
        ['device.unlink', undefined],
        ['media.fetch', {conversationId: '1', messageId: '1', part: 'thumbnail'}],
    ]) {
        assert.equal((await call(method, params)).error?.code, -32000, method);
    }
});

test('errors carry a reason where the code alone is too vague (#71)', async () => {
    const {error} = await call('messages.sendText', {conversationId: '1', text: '  '});
    assert.equal(error?.code, -32602);
    assert.deepEqual(error?.data, {reason: 'empty'});
    // Checked before the backend's state: coordinates out of range.
    assert.equal((await call('messages.sendLocation', {conversationId: '1', lat: 91, lon: 0})).error?.code, -32602);
    // Without a reason, no `data`.
    assert.equal((await call('conversations.list')).error?.data, undefined);
});

test('dialogs: none open while unlinked; answering an unknown one is refused (#53)', async () => {
    assert.deepEqual((await call('dialogs.list')).result, []);
    assert.equal((await call('dialogs.respond', {id: '1', action: 'confirmed'})).error?.code, -32002);
    assert.equal((await call('dialogs.respond', {id: '1', action: 'maybe'})).error?.code, -32602);
});

test('protocol errors', async () => {
    assert.equal((await call('nope')).error?.code, -32601);
    assert.equal((await call('unlock', {password: 42})).error?.code, -32602);
    assert.equal((await call('messages.page', {conversationId: 'abc'})).error?.code, -32602);
    assert.equal((await call('contacts.add', {identity: 'X', firstName: 'x'.repeat(257)})).error?.code, -32602);
    assert.equal((await call('contacts.add', {identity: 'ECHOECHO', publicKey: 'nothex'})).error?.code, -32602);
    assert.equal((await call('contacts.get', {identity: 42})).error?.code, -32602);
    assert.equal((await call('groups.create', {name: 'x'.repeat(257), members: []})).error?.code, -32602);
    assert.equal((await call('groups.setMembers', {conversationId: '1', members: 'ECHOECHO'})).error?.code, -32602);
    assert.equal((await call('media.fetch', {conversationId: '1', messageId: '1', part: 'x'})).error?.code, -32602);
    const [parseError, invalid] = await exchange(['not json', '{"id": 2, "method": "getState"}']);
    assert.equal(parseError.error?.code, -32700);
    assert.equal(invalid.error?.code, -32600);
});

test('requests on one connection are answered by id', async () => {
    const responses = await exchange([
        '{"jsonrpc":"2.0","id":"a","method":"getState"}',
        '{"jsonrpc":"2.0","method":"getState"}',
        '{"jsonrpc":"2.0","id":"b","method":"nope"}',
    ], 2);
    assert.deepEqual(responses.map(({id}) => id).sort(), ['a', 'b']);
});

test('the media cache is emptied on start and on exit', async () => {
    const media = path.join(tmp, 'profile', 'cache', 'media');
    assert.equal(fs.existsSync(path.join(media, 'stale.jpg')), false);
    fs.mkdirSync(media, {recursive: true});
    fs.writeFileSync(path.join(media, 'fetched.jpg'), 'x');
    const exited = new Promise((resolve) => bridge.once('exit', resolve));
    bridge.kill('SIGTERM');
    await exited;
    assert.equal(fs.existsSync(media), false);
});

test('device.unlink with force deletes the profile in any state, and the bridge exits (#69)', async () => {
    // A bridge of its own: this one exits.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trident-test-'));
    const profile = path.join(dir, 'profile');
    const socket = path.join(dir, 's');
    const child = spawn(process.execPath, [DIST, profile, socket], {stdio: 'ignore'});
    const exited = new Promise((resolve) => child.on('exit', resolve));
    try {
        const callOn = async (method, params) => {
            const saved = socketPath;
            socketPath = socket;
            try {
                return await call(method, params);
            } finally {
                socketPath = saved;
            }
        };
        for (let attempt = 0; ; attempt++) {
            assert.ok(attempt < 120, 'bridge did not start');
            if (fs.existsSync(socket) && (await callOn('getState')).result?.state === 'unlinked') {
                break;
            }
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
        // What a profile holds before linking; enough to see it go.
        fs.mkdirSync(path.join(profile, 'data'), {recursive: true});
        fs.writeFileSync(path.join(profile, 'data', 'x'), 'x');
        // Without force nothing happens.
        assert.equal((await callOn('device.unlink', {})).error?.code, -32000);
        assert.ok(fs.existsSync(path.join(profile, 'data', 'x')));
        assert.deepEqual((await callOn('device.unlink', {force: true})).result, {});
        assert.equal(await exited, 0);
        assert.deepEqual(
            fs.readdirSync(profile).filter((name) => !fs.statSync(path.join(profile, name)).isSocket()),
            [],
        );
    } finally {
        child.kill();
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

test('closing stdin ends the backend with 0 and an empty cache (#63)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trident-test-'));
    const socket = path.join(dir, 's');
    const cache = path.join(dir, 'cache');
    const child = spawn(process.execPath, [DIST, path.join(dir, 'profile'), socket, cache], {stdio: 'pipe'});
    const exited = new Promise((resolve) => child.on('exit', resolve));
    try {
        for (let attempt = 0; !fs.existsSync(socket); attempt++) {
            assert.ok(attempt < 120, 'bridge did not start');
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
        fs.mkdirSync(path.join(cache, 'media'), {recursive: true});
        fs.writeFileSync(path.join(cache, 'media', 'x.jpg'), 'x');
        child.stdin.end();
        assert.equal(await exited, 0);
        assert.equal(fs.existsSync(path.join(cache, 'media')), false);
        assert.equal(fs.existsSync(path.join(cache, 'outbox')), false);
    } finally {
        child.kill();
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

test('every result and notification seen matches rpc-schema/v1.ts (#72)', () => {
    assert.deepEqual(checkRecorded(), []);
});
