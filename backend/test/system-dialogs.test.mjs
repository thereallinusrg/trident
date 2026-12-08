// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/system-dialogs.ts (#53). Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {createSystemDialogs} from '../src/bridge/system-dialogs.ts';
import {checkRecorded, expectNotification, expectResult} from './schema.mjs';

function setup() {
    const events = [];
    const logged = [];
    const marked = new Set();
    const dialogs = createSystemDialogs(
        (method, params) => {
            expectNotification(method, params);
            events.push([method, params]);
        },
        {info: (...args) => logged.push(args.join(' ')), warn: () => {}},
        (object) => {
            marked.add(object);
            return object;
        },
    );
    return {dialogs, events, logged, marked};
}

test('each shown dialog type becomes a dialogs.events with its context, and waits for an answer', async () => {
    const {dialogs, events, marked} = setup();
    assert.ok(marked.has(dialogs.service));
    const raised = [
        [{type: 'connection-error', context: {error: 'client-was-dropped'}}, {type: 'connection-error', error: 'client-was-dropped'}],
        [{type: 'connection-error', context: {error: 'mediator-update-required'}}, {type: 'connection-error', error: 'mediator-update-required'}],
        [{type: 'server-alert', context: {text: 'Hi'}}, {type: 'server-alert', text: 'Hi'}],
        [{type: 'device-cookie-mismatch'}, {type: 'device-cookie-mismatch'}],
        [{type: 'device-protocols-incompatible'}, {type: 'device-protocols-incompatible'}],
        [{type: 'unrecoverable-state'}, {type: 'unrecoverable-state'}],
    ];
    const handles = raised.map(([dialog]) => dialogs.service.open(dialog));
    assert.deepEqual(
        events.map(([method, params]) => [method, {...params, id: undefined}]),
        raised.map(([, dto]) => ['dialogs.events', {...dto, id: undefined}]),
    );
    for (const handle of handles) {
        assert.notEqual(handle, undefined);
        assert.ok(marked.has(handle));
        handle.setProgress(0.5);
    }
    // Kept for a client that connects later, oldest first.
    expectResult('dialogs.list', dialogs.list());
    assert.deepEqual(dialogs.list(), events.map(([, params]) => params));

    const {id} = dialogs.list()[1];
    assert.equal(dialogs.respond(id, 'confirmed'), true);
    assert.deepEqual(await handles[1].closed, {type: 'confirmed'});
    assert.deepEqual(events.at(-1), ['dialogs.closed', {id}]);
    assert.equal(dialogs.respond(id, 'dismissed'), false);
    assert.equal(dialogs.list().length, raised.length - 1);
});

test('dialogs with no use on Trident are dismissed at once and logged once per type', async () => {
    const {dialogs, events, logged} = setup();
    for (const dialog of [
        {type: 'manual-app-update', context: {currentVersion: '1', latestVersion: '2', systemInfo: {os: 'linux'}}},
        {type: 'manual-app-update', context: {currentVersion: '1', latestVersion: '2', systemInfo: {os: 'linux'}}},
        {type: 'windows-10-migration'},
        {type: 'screen-sharing-picker', context: {sources: [], onselect: () => {}, ondismiss: () => {}}},
        {type: 'remote-secrets-system-suspend'},
    ]) {
        const handle = dialogs.service.open(dialog);
        assert.notEqual(handle, undefined);
        assert.deepEqual(await handle.closed, {type: 'dismissed'});
    }
    assert.deepEqual(events, []);
    assert.equal(logged.length, 4);
});

test('openOnce returns the open dialog of the same type; closeAll hides them all', () => {
    const {dialogs, events} = setup();
    const first = dialogs.service.openOnce({type: 'device-cookie-mismatch'});
    assert.equal(dialogs.service.openOnce({type: 'device-cookie-mismatch'}), first);
    assert.notEqual(dialogs.service.open({type: 'device-cookie-mismatch'}), first);
    assert.equal(dialogs.list().length, 2);
    dialogs.service.closeAll();
    assert.deepEqual(dialogs.list(), []);
    assert.deepEqual(
        events.filter(([method]) => method === 'dialogs.closed').length,
        2,
    );
});

test('every dialogs.events, dialogs.closed and dialogs.list matches rpc-schema/v1.ts (#72)', () => {
    assert.deepEqual(checkRecorded(), []);
});
