// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for the rules copied from upstream's UI (src/bridge/message-rules.ts). Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {
    canDeleteForEveryone,
    canDeleteForMe,
    canEdit,
    canForward,
    canQuote,
    editTextProblem,
    splitText,
    isForwardTarget,
    mustSendAsFile,
    reactionAction,
    reactMode,
    sendFileProblem,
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

// A mocked clock: `now` is passed in.
const HOUR = 3_600_000;
const NOW = 1_800_000_000_000;
const sent = (hoursAgo, extra = {}) => ({direction: 'outbound', type: 'text', sentAt: NOW - hoursAgo * HOUR, ...extra});
const notes = {...group, isNotes: true};

test('canEdit: the 6-hour rule', () => {
    assert.equal(canEdit(contact, sent(0), true, NOW), true);
    assert.equal(canEdit(contact, sent(5.99), true, NOW), true);
    assert.equal(canEdit(contact, sent(6), true, NOW), false);
    assert.equal(canEdit(contact, sent(48), true, NOW), false);
    assert.equal(canEdit(notes, sent(48), true, NOW), true);
    // A notes group the user left is limited again.
    assert.equal(canEdit({...notes, isLeft: true}, sent(1), true, NOW), false);
});

test('canEdit: what can be edited', () => {
    assert.equal(canEdit(contact, sent(1), false, NOW), false);
    assert.equal(canEdit(contact, {direction: 'outbound', type: 'text'}, true, NOW), false);
    assert.equal(canEdit(contact, {...sent(1), direction: 'inbound'}, true, NOW), false);
    assert.equal(canEdit(contact, sent(1, {type: 'image'}), true, NOW), true);
    assert.equal(canEdit(contact, sent(1, {type: 'audio'}), true, NOW), false);
    assert.equal(canEdit(contact, sent(1, {type: 'poll'}), true, NOW), false);
    assert.equal(canEdit(contact, sent(1, {type: 'deleted'}), true, NOW), false);
    assert.equal(canEdit({...group, isLeft: true}, sent(1), true, NOW), false);
});

test('canDeleteForEveryone: the 6-hour rule', () => {
    assert.equal(canDeleteForEveryone(contact, sent(5.99), true, NOW), true);
    assert.equal(canDeleteForEveryone(contact, sent(6), true, NOW), false);
    assert.equal(canDeleteForEveryone(notes, sent(100), true, NOW), true);
    assert.equal(canDeleteForEveryone(contact, sent(1), false, NOW), false);
    assert.equal(canDeleteForEveryone(contact, {...sent(1), direction: 'inbound'}, true, NOW), false);
    assert.equal(canDeleteForEveryone(contact, {direction: 'outbound', type: 'text'}, true, NOW), false);
    assert.equal(canDeleteForEveryone(contact, sent(1, {type: 'deleted'}), true, NOW), false);
    // Unlike edits, Desktop allows it in left groups and for audio.
    assert.equal(canDeleteForEveryone({...group, isLeft: true}, sent(1, {type: 'audio'}), true, NOW), true);
});

test('canDeleteForMe', () => {
    assert.equal(canDeleteForMe({direction: 'inbound', type: 'text'}), true);
    assert.equal(canDeleteForMe({direction: 'inbound', type: 'deleted'}), true);
    assert.equal(canDeleteForMe({direction: 'inbound', type: 'image', fileState: 'syncing'}), false);
    assert.equal(canDeleteForMe({direction: 'inbound', type: 'image', fileState: 'failed'}), true);
});

test('editTextProblem', () => {
    assert.equal(editTextProblem('text', 'fixed', 5), undefined);
    assert.notEqual(editTextProblem('text', '  ', 2), undefined);
    assert.equal(editTextProblem('image', '', 0), undefined);
    assert.notEqual(editTextProblem('text', 'x', 6001), undefined);
});

test('sendFileProblem', () => {
    assert.equal(sendFileProblem(1, 0), undefined);
    assert.equal(sendFileProblem(100 * 1024 * 1024, 6000), undefined);
    assert.notEqual(sendFileProblem(0, 0), undefined);
    assert.notEqual(sendFileProblem(100 * 1024 * 1024 + 1, 0), undefined);
    assert.notEqual(sendFileProblem(1, 6001), undefined);
});

test('mustSendAsFile', () => {
    assert.equal(mustSendAsFile('video/mp4'), false); // upstream sends a file if it can't repackage it (#38)
    assert.equal(mustSendAsFile('audio/mp4'), true);
    assert.equal(mustSendAsFile('image/jpeg'), false);
    assert.equal(mustSendAsFile('application/pdf'), false);
});

test('splitText: like Desktop, the longest run of whole characters per message (#56)', () => {
    const bytes = (text) => new TextEncoder().encode(text).byteLength;
    assert.deepEqual(splitText('short'), ['short']);
    assert.deepEqual(splitText('a'.repeat(6000)), ['a'.repeat(6000)]);
    assert.deepEqual(splitText('a'.repeat(6001)), ['a'.repeat(6000), 'a']);
    // Two-byte ä: 6000 bytes are 3000 of them, never half of one.
    assert.deepEqual(splitText('ä'.repeat(3001)), ['ä'.repeat(3000), 'ä']);
    // A family emoji (25 bytes) at the boundary moves whole to the next part.
    const family = '👨‍👩‍👧‍👦';
    const parts = splitText('a'.repeat(5990) + family + 'b');
    assert.deepEqual(parts, ['a'.repeat(5990), family + 'b']);
    // Parts join back to the text and none is over the limit.
    const mixed = 'x😀é'.repeat(2000);
    const split = splitText(mixed);
    assert.equal(split.join(''), mixed);
    assert.ok(split.every((part) => bytes(part) <= 6000));
    assert.equal(splitText(family, 10), undefined);
});
