// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/message-window.ts (#57) against a fake of Desktop's conversation view model: the window
// holds 35 messages on each side of the viewport and of the newest message, and is derived a little later. Needs no
// build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {pageEntries, serialized} from '../src/bridge/message-window.ts';

const CONTEXT = 35;

/** A conversation of `count` messages, IDs 1001… with ordinals 10, 20, …; `status` adds status messages. */
function fakeBundle(count, {status = false} = {}) {
    const messages = Array.from({length: count}, (_, i) => ({id: BigInt(1001 + i), ordinal: 10 * (i + 1)}));
    let viewport = new Set();
    const subscribers = new Set();
    const around = (index) => messages.slice(Math.max(0, index - CONTEXT), index + CONTEXT + 1);
    const windowSet = () => {
        const picked = new Set();
        for (const id of viewport) {
            const index = messages.findIndex((m) => m.id === id);
            if (index !== -1) {
                around(index).forEach((m) => picked.add(m));
            }
        }
        if (messages.length > 0) {
            around(messages.length - 1).forEach((m) => picked.add(m));
        }
        const set = new Set(
            [...picked].map((m) => ({type: 'regular-message', viewModelStore: {get: () => ({id: m.id, ordinal: m.ordinal})}})),
        );
        if (status) {
            set.add({type: 'status-message', viewModelStore: {get: () => ({id: 'status', ordinal: 1})}});
        }
        return set;
    };
    let current = windowSet();
    const messageSetStore = {
        subscribe(subscriber) {
            subscribers.add(subscriber);
            subscriber(current);
            return () => subscribers.delete(subscriber);
        },
    };
    const last = messages.at(-1);
    return {
        viewportCalls: [],
        viewModelStore: {
            get: () => ({
                lastMessage: last === undefined ? undefined : {id: last.id, direction: 'inbound'},
                messageSetStore,
            }),
        },
        viewModelController: {
            async setCurrentViewportMessages(ids) {
                this.viewportCalls?.push([...ids]);
                viewport = ids;
                // The worker derives the window, and the endpoint delivers it, a little later.
                setTimeout(() => {
                    current = windowSet();
                    subscribers.forEach((subscriber) => subscriber(current));
                }, 5);
            },
        },
    };
}

const ids = (entries) => entries.map(({id}) => Number(id));
const range = (from, to) => Array.from({length: to - from + 1}, (_, i) => from + i);

test('the newest page: the newest message and the ones before it, oldest first', async () => {
    assert.deepEqual(ids(await pageEntries(fakeBundle(200), undefined, 50)), range(1151, 1200));
    assert.deepEqual(ids(await pageEntries(fakeBundle(10), undefined, 50)), range(1001, 1010));
    assert.deepEqual(await pageEntries(fakeBundle(0), undefined, 50), []);
});

test('a page before a message moves the window until the page is full', async () => {
    const bundle = fakeBundle(200);
    assert.deepEqual(ids(await pageEntries(bundle, '1151', 50)), range(1101, 1150));
    assert.deepEqual(ids(await pageEntries(bundle, '1101', 50)), range(1051, 1100));
    assert.deepEqual(ids(await pageEntries(bundle, '1101', 120)), range(1001, 1100));
});

test('the start of the conversation: a short page, then an empty one', async () => {
    const bundle = fakeBundle(200);
    assert.deepEqual(ids(await pageEntries(bundle, '1005', 50)), range(1001, 1004));
    assert.deepEqual(await pageEntries(bundle, '1001', 50), []);
});

test('status messages are not part of a page', async () => {
    assert.deepEqual(ids(await pageEntries(fakeBundle(20, {status: true}), undefined, 50)), range(1001, 1020));
});

test('a message that never shows up in a window fails after the timeout (messages.page then loads every message)', async () => {
    await assert.rejects(pageEntries(fakeBundle(200), '42', 50, {timeoutMs: 100}), /did not load/u);
});

test('serialized: calls for one conversation run one after the other, even after a failure', async () => {
    const ctx = {};
    const order = [];
    const slow = (name, ms, fail = false) => async () => {
        order.push(`${name} start`);
        await new Promise((resolve) => setTimeout(resolve, ms));
        order.push(`${name} end`);
        if (fail) {
            throw new Error(name);
        }
        return name;
    };
    const results = await Promise.allSettled([
        serialized(ctx, 'c', slow('a', 20, true)),
        serialized(ctx, 'c', slow('b', 1)),
        serialized(ctx, 'other', slow('x', 1)),
    ]);
    assert.deepEqual(results.map((r) => r.status), ['rejected', 'fulfilled', 'fulfilled']);
    assert.deepEqual(order.filter((step) => !step.startsWith('x')), ['a start', 'a end', 'b start', 'b end']);
});
