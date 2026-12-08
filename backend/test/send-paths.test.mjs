// SPDX-License-Identifier: AGPL-3.0-only
// Unit tests for src/bridge/send-paths.ts (#67). Needs no build.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {outboxFile, sendablePath} from '../src/bridge/send-paths.ts';

test('sendablePath: home and outbox files yes; profile, cache, symlinks into them, directories no', () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'trident-send-')));
    try {
        const profile = path.join(home, '.local/share/trident');
        const cache = path.join(home, '.cache/trident/media');
        // As when the app passes no cache dir: the outbox is inside the profile.
        const outbox = path.join(profile, 'cache/outbox');
        for (const dir of [profile, cache, outbox, path.join(home, 'Pictures')]) {
            fs.mkdirSync(dir, {recursive: true});
        }
        const write = (file) => (fs.writeFileSync(file, 'x'), file);
        const dirs = {home, forbidden: [profile, cache], outbox};

        const photo = write(path.join(home, 'Pictures/a.jpg'));
        assert.deepEqual(sendablePath(photo, dirs), {ok: true, real: photo});
        const prepared = write(path.join(outbox, 'b.jpg'));
        assert.deepEqual(sendablePath(prepared, dirs), {ok: true, real: prepared});

        const key = write(path.join(profile, 'key-storage.pb3'));
        const cached = write(path.join(cache, 'c.jpg'));
        const link = path.join(outbox, 'link.jpg');
        fs.symlinkSync(key, link);
        for (const file of [key, cached, link, path.join(home, 'Pictures')]) {
            const result = sendablePath(file, dirs);
            assert.equal(result.ok, false, file);
            assert.equal(result.problem, 'not-allowed', file);
        }
        assert.equal(sendablePath(path.join(home, 'nope'), dirs).problem, 'not-found');
        const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'trident-outside-'));
        try {
            assert.equal(sendablePath(write(path.join(outside, 'd')), dirs).problem, 'not-allowed');
        } finally {
            fs.rmSync(outside, {recursive: true, force: true});
        }

        // Clean-up decides by the real path: the prepared file, not the link's target in the profile.
        assert.equal(outboxFile(prepared, outbox), prepared);
        assert.equal(outboxFile(link, outbox), undefined);
        assert.equal(outboxFile(photo, outbox), undefined);
    } finally {
        fs.rmSync(home, {recursive: true, force: true});
    }
});
