// SPDX-License-Identifier: AGPL-3.0-only
// The bridge must never fetch a group's model store (src/bridge/receivers.ts; issue #51): its view holds contact
// stores, which can't be cloned, and the worker dies with DataCloneError on the next change to the group.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

import {receiverOf} from '../src/bridge/receivers.ts';

/** Sources that record each call. */
function sources() {
    const calls = [];
    return {
        calls,
        sources: {
            contact: async (lookup) => (calls.push(['contact', lookup.uid]), lookup.uid === 404 ? undefined : 'contact'),
            contactPicture: async (contact) => (calls.push(['contactPicture', contact]), 'contact-picture'),
            groupDetail: async (lookup) => (calls.push(['groupDetail', lookup.uid]), lookup.uid === 404 ? undefined : 'group'),
            groupPicture: async (lookup) => (calls.push(['groupPicture', lookup.uid]), 'group-picture'),
        },
    };
}

test('a group goes through its view model and the group picture only', async () => {
    const {calls, sources: s} = sources();
    assert.deepEqual(await receiverOf({kind: 'group', lookup: {uid: 7}}, s, true), {
        kind: 'group',
        group: 'group',
        picture: 'group-picture',
    });
    assert.deepEqual(calls, [
        ['groupDetail', 7],
        ['groupPicture', 7],
    ]);
});

test('a group without picture asked: the view model only', async () => {
    const {calls, sources: s} = sources();
    assert.deepEqual(await receiverOf({kind: 'group', lookup: {uid: 7}}, s), {kind: 'group', group: 'group'});
    assert.deepEqual(calls, [['groupDetail', 7]]);
});

test('a contact goes through its model store', async () => {
    const {calls, sources: s} = sources();
    assert.deepEqual(await receiverOf({kind: 'contact', lookup: {uid: 3}}, s, true), {
        kind: 'contact',
        contact: 'contact',
        picture: 'contact-picture',
    });
    assert.deepEqual(calls, [
        ['contact', 3],
        ['contactPicture', 'contact'],
    ]);
});

test('a receiver deleted meanwhile has no parts', async () => {
    const {sources: s} = sources();
    assert.deepEqual(await receiverOf({kind: 'contact', lookup: {uid: 404}}, s, true), {kind: 'contact'});
    assert.deepEqual(await receiverOf({kind: 'group', lookup: {uid: 404}}, s), {kind: 'group'});
});

test('a distribution list touches nothing', async () => {
    const {calls, sources: s} = sources();
    assert.deepEqual(await receiverOf({kind: 'distribution-list'}, s, true), {kind: 'distribution-list'});
    assert.deepEqual(calls, []);
});

// The rule only holds if nothing else in the bridge reaches a group's model store. Every conversation's receiver
// must come from receivers.ts: no `controller.receiver()` (a group's store for a group conversation) and no
// `groups.getByUid`/`getByGroupIdAndCreator`/`getAll` (group stores).
test('the bridge never asks upstream for a group model store', () => {
    const dir = path.join(import.meta.dirname, '..', 'src');
    const offenders = [];
    for (const file of fs.readdirSync(dir, {recursive: true})) {
        if (!String(file).endsWith('.ts')) {
            continue;
        }
        const source = fs.readFileSync(path.join(dir, String(file)), 'utf8');
        for (const pattern of [
            /controller\.receiver\(\)/u,
            /groups\.(getByUid|getByGroupIdAndCreator|getAll)\b/u,
        ]) {
            if (pattern.test(source)) {
                offenders.push(`${file}: ${pattern}`);
            }
        }
    }
    assert.deepEqual(offenders, []);
});
