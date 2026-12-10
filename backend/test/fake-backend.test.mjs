// SPDX-License-Identifier: AGPL-3.0-only
// The fake backend for QML tests (#121) answers every method of rpc-schema/v1.ts, and only with what the schema allows.
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {FakeBackend, conversations} from './fake-backend.mjs';
import {checkRecorded, expectNotification, expectResult} from './schema.mjs';

const SCHEMA = fs.readFileSync(path.join(import.meta.dirname, '..', 'rpc-schema', 'v1.ts'), 'utf8');
const METHODS = SCHEMA.slice(SCHEMA.indexOf('export interface Methods'));
const methods = [...METHODS.slice(0, METHODS.indexOf('\n}\n')).matchAll(/^ {4}readonly '?([\w.]+)'?: \{/gmu)]
    .map((match) => match[1]);

const group = conversations.find((c) => c.type === 'group').id;
const PARAMS = {
    'contacts.get': {identity: 'ALEX0001'},
    'contacts.add': {identity: 'SAM00002'},
    'groups.get': {conversationId: group},
    'messages.details': {conversationId: 'c-ALEX0001', messageId: '2'},
    'media.fetch': {conversationId: 'c-ALEX0001', messageId: '4', part: 'thumbnail'},
};

test('every method answers within the schema; every conversation pages', async (t) => {
    assert.ok(methods.length > 30, `found only ${methods.length} methods in v1.ts`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trident-fake-'));
    const backend = new FakeBackend(path.join(dir, 'fake.sock'));
    await backend.listen();
    const seen = [];
    const client = net.connect(backend.socketPath);
    t.after(async () => {
        client.destroy();
        await backend.close();
        fs.rmSync(dir, {recursive: true, force: true});
    });
    let buffer = '';
    const pending = new Map();
    client.on('data', (data) => {
        buffer += data;
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
            const reply = JSON.parse(buffer.slice(0, newline));
            buffer = buffer.slice(newline + 1);
            if (reply.id === undefined) {
                seen.push(reply);
            } else {
                pending.get(reply.id)(reply);
            }
        }
    });
    let id = 0;
    const call = (method, params) =>
        new Promise((resolve) => {
            pending.set(++id, resolve);
            client.write(`${JSON.stringify({jsonrpc: '2.0', id, method, ...(params !== undefined ? {params} : {})})}\n`);
        });

    for (const method of methods) {
        const reply = await call(method, PARAMS[method] ?? {conversationId: 'c-ALEX0001', messageId: '2'});
        assert.equal(reply.error, undefined, `${method}: ${JSON.stringify(reply.error)}`);
        expectResult(method, reply.result);
    }
    for (const conversation of conversations) {
        const reply = await call('messages.page', {conversationId: conversation.id});
        expectResult('messages.page', reply.result);
        for (const message of reply.result) {
            expectResult('messages.details', (await call('messages.details', {conversationId: conversation.id, messageId: message.id})).result);
        }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(seen.length > 0, 'unlock and linking.start send notifications');
    for (const notification of seen) {
        expectNotification(notification.method, notification.params);
    }
    assert.deepEqual(checkRecorded(), []);
});
