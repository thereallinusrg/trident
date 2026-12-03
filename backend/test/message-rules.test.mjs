// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for the rules copied from upstream's UI (src/bridge/message-rules.ts). Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {
    canForward,
    canQuote,
    isForwardTarget,
    reactionAction,
    reactMode,
} from '../src/bridge/message-rules.ts';

const contact = {type: 'contact', isDisabled: false, isBlocked: false};
const group = {type: 'group', isDisabled: false, isLeft: false};

test('reactMode: contacts', () => {
    assert.equal(reactMode(contact, 'inbound', true, false), 'emoji');
    assert.equal(reactMode(contact, 'inbound', false, false), 'legacy');
    assert.equal(reactMode(contact, 'outbound', true, false), 'emoji');
    // Upstream: no legacy reactions to your own messages.
    assert.equal(reactMode(contact, 'outbound', false, false), 'none');
    assert.equal(reactMode({...contact, isBlocked: true}, 'inbound', true, false), 'none');
    assert.equal(reactMode({...contact, isDisabled: true}, 'inbound', true, false), 'none');
    assert.equal(reactMode(contact, 'inbound', true, true), 'none');
});

test('reactMode: groups and distribution lists', () => {
    assert.equal(reactMode(group, 'inbound', true, false), 'emoji');
    assert.equal(reactMode(group, 'outbound', false, false), 'legacy');
    assert.equal(reactMode({...group, isLeft: true}, 'inbound', true, false), 'none');
    assert.equal(reactMode({...group, isDisabled: true}, 'inbound', true, false), 'none');
    assert.equal(reactMode({type: 'distribution-list'}, 'outbound', true, false), 'none');
});

test('canQuote', () => {
    assert.equal(canQuote(contact, false), true);
    // Upstream checks only `isBlocked` for contacts.
    assert.equal(canQuote({...contact, isDisabled: true}, false), true);
    assert.equal(canQuote({...contact, isBlocked: true}, false), false);
    assert.equal(canQuote(group, false), true);
    assert.equal(canQuote({...group, isDisabled: true}, false), false);
    assert.equal(canQuote({type: 'distribution-list'}, false), false);
    assert.equal(canQuote(contact, true), false);
});

test('reactionAction: emoji mode', () => {
    assert.deepEqual(reactionAction('emoji', '❤️', false), {type: 'add', emoji: '❤️'});
    assert.deepEqual(reactionAction('emoji', '❤️', true), {type: 'withdraw', emoji: '❤️'});
});

test('reactionAction: legacy mode', () => {
    assert.deepEqual(reactionAction('legacy', '👍', false), {type: 'legacy', emoji: '👍', opposite: '👎'});
    assert.deepEqual(reactionAction('legacy', '👍🏽', false), {type: 'legacy', emoji: '👍', opposite: '👎'});
    assert.deepEqual(reactionAction('legacy', '👎🏿', false), {type: 'legacy', emoji: '👎', opposite: '👍'});
    assert.equal(reactionAction('legacy', '❤️', false).type, 'refused');
    assert.equal(reactionAction('legacy', '👍', true).type, 'refused');
    assert.equal(reactionAction('none', '👍', false).type, 'refused');
});

test('canForward', () => {
    assert.equal(canForward('text', undefined), true);
    assert.equal(canForward('image', 'synced'), true);
    assert.equal(canForward('image', 'unsynced'), false);
    assert.equal(canForward('file', 'syncing'), false);
    assert.equal(canForward('file', 'failed'), false);
    assert.equal(canForward('poll', undefined), false);
    assert.equal(canForward('deleted', undefined), false);
});

test('isForwardTarget', () => {
    const own = {type: 'contact', direct: true, blocked: false, invalid: false};
    assert.equal(isForwardTarget(own), true);
    assert.equal(isForwardTarget({...own, direct: false}), false);
    assert.equal(isForwardTarget({...own, blocked: true}), false);
    assert.equal(isForwardTarget({...own, invalid: true}), false);
    assert.equal(isForwardTarget({type: 'group', left: false}), true);
    assert.equal(isForwardTarget({type: 'group', left: true}), false);
    assert.equal(isForwardTarget({type: 'distribution-list'}), false);
});
