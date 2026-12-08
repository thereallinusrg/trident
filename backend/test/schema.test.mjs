// SPDX-License-Identifier: AGPL-3.0-only
// The schema check of schema.mjs itself (#72): it must catch unknown, missing and mistyped fields.
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {checkRecorded, expectNotification, expectResult} from './schema.mjs';

test('unknown, mistyped and missing fields fail; a matching value passes', () => {
    expectResult('getState', {rpcVersion: 1, state: 'unlinked'});
    expectResult('getState', {rpcVersion: 1, state: 'unlinked', identiy: 'ECHOECHO'});
    expectResult('getState', {rpcVersion: 2, state: 'unlinked'});
    expectNotification('dialogs.closed', {});
    const problems = checkRecorded();
    assert.equal(problems.length, 3, problems.join('\n'));
    assert.match(problems[0], /^result of getState: .*'"identiy"' does not exist/);
    assert.match(problems[1], /^result of getState: Type '2' is not assignable/);
    assert.match(problems[2], /^notification dialogs\.closed: Property 'id' is missing/);
});
