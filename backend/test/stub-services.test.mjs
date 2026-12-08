// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/stub-services.ts (#68). Needs no build.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {electronService, stubService} from '../src/bridge/stub-services.ts';

test('stubs log the method and argument types, never the values', () => {
    const lines = [];
    const media = stubService('media', {warn: (...args) => lines.push(args.map(String).join(' '))});
    const secret = 'ECHOECHO said hello';
    assert.equal(media.generateThumbnail(new Uint8Array([0xde, 0xad, 0xbe, 0xef]), secret, 42, null), undefined);
    assert.deepEqual(lines, ['stub: media.generateThumbnail(Uint8Array, string, number, null)']);
    assert.ok(!lines[0].includes('ECHOECHO') && !lines[0].includes('222'));
});

test('electron restart methods exit the backend; the rest stay no-ops (#53)', () => {
    const lines = [];
    let exits = 0;
    const electron = electronService({warn: (line) => lines.push(line)}, () => exits++);
    assert.equal(electron.removeOldProfiles(), undefined);
    assert.equal(exits, 0);
    electron.restartApp();
    electron.remoteSecretErrorRestartApp('some-error');
    assert.equal(exits, 2);
    assert.match(lines.at(-1), /remoteSecretErrorRestartApp\(\): exiting/);
});
