// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/reflected-notifications.ts (#133): upstream's mute and mention rules, and the record of
// messages upstream already notified for. Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {NotifiedMessages, notifies} from '../src/bridge/reflected-notifications.ts';

const NOW = Date.parse('2026-12-10T21:00:00Z');
const ME = 'YZTPT6XN';

test('no override notifies, contact or group', () => {
    assert.equal(notifies(undefined, false, 'hi', ME, NOW), true);
    assert.equal(notifies(undefined, true, 'hi', ME, NOW), true);
    assert.equal(notifies(undefined, false, undefined, ME, NOW), true);
});

test('a muted contact does not notify until the mute expires', () => {
    assert.equal(notifies({policy: 'never'}, false, 'hi', ME, NOW), false);
    assert.equal(notifies({policy: 'never', expiresAt: new Date(NOW + 60_000)}, false, 'hi', ME, NOW), false);
    assert.equal(notifies({policy: 'never', expiresAt: new Date(NOW - 60_000)}, false, 'hi', ME, NOW), true);
});

test('a muted group does not notify, even when the user is mentioned', () => {
    assert.equal(notifies({policy: 'never'}, true, `hi @[${ME}]`, ME, NOW), false);
});

test('a mention-only group notifies only for a mention of the user or everyone', () => {
    const mentioned = {policy: 'mentioned'};
    assert.equal(notifies(mentioned, true, 'hi all', ME, NOW), false);
    assert.equal(notifies(mentioned, true, `hi @[${ME}]`, ME, NOW), true);
    assert.equal(notifies(mentioned, true, 'hi @[@@@@@@@@]', ME, NOW), true);
    assert.equal(notifies(mentioned, true, 'hi @[ECHOECHO]', ME, NOW), false);
    // Not a text (a photo): no mention possible.
    assert.equal(notifies(mentioned, true, undefined, ME, NOW), false);
    // Expired: notifies like no override.
    assert.equal(notifies({policy: 'mentioned', expiresAt: new Date(NOW - 1)}, true, 'hi all', ME, NOW), true);
});

test('NotifiedMessages remembers IDs and forgets the oldest past its limit', () => {
    const notified = new NotifiedMessages(2);
    notified.add('1');
    notified.add('2');
    notified.add('2');
    assert.equal(notified.has('1'), true);
    notified.add('3');
    assert.equal(notified.has('1'), false);
    assert.equal(notified.has('2'), true);
    assert.equal(notified.has('3'), true);
});
