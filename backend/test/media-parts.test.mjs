// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/media-parts.ts: thumbnails load through a controller that is a remote proxy. Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {loadMediaPart} from '../src/bridge/media-parts.ts';

// Like upstream's endpoint proxy (~/common/utils/endpoint.ts, _createProxy): an empty function as the target and
// only `get`/`apply`-style traps, so `in` sees none of the remote object's methods.
function remoteController(methods) {
    return new Proxy(() => {}, {
        get(_target, prop) {
            return methods[prop];
        },
    });
}

const thumbnail = {bytes: new Uint8Array([1]), mediaType: 'image/jpeg'};
const file = {bytes: new Uint8Array([2]), mediaType: 'image/jpeg'};
const controller = remoteController({
    blob: async () => file,
    thumbnailBlob: async () => thumbnail,
});

test('the proxy hides its methods from `in`, as upstream\'s does', () => {
    assert.equal('thumbnailBlob' in controller, false);
});

for (const type of ['image', 'video', 'file']) {
    test(`a ${type} message's thumbnail loads through a remote controller`, async () => {
        assert.equal(await loadMediaPart({type, controller}, 'thumbnail'), thumbnail);
    });
}

test('the file part loads with blob()', async () => {
    assert.equal(await loadMediaPart({type: 'image', controller}, 'file'), file);
});

test('audio messages have no thumbnail', async () => {
    const audio = remoteController({
        blob: async () => file,
        thumbnailBlob: () => assert.fail('audio controllers have no thumbnailBlob'),
    });
    assert.equal(await loadMediaPart({type: 'audio', controller: audio}, 'thumbnail'), undefined);
});
