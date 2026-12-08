// SPDX-License-Identifier: AGPL-3.0-only
// Tests for src/host/tls-pinning.ts (#54): the matching, and that Node's built-in fetch and WebSocket really use the
// pinning dispatcher. Needs no build. The certificate in fixtures/ is a throwaway, for localhost only.
import {execFileSync} from 'node:child_process';
import {createHash, X509Certificate} from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {test} from 'node:test';
import * as assert from 'node:assert/strict';

import {checkPinnedServerIdentity, domainRegex} from '../src/host/tls-pinning.ts';

const FIXTURES = path.join(import.meta.dirname, 'fixtures');
const CERT = path.join(FIXTURES, 'tls-test-cert.pem');
const x509 = new X509Certificate(fs.readFileSync(CERT));
const certificate = {raw: x509.raw, subjectaltname: x509.subjectAltName, subject: {CN: 'localhost'}};
const fingerprint = createHash('sha256')
    .update(x509.publicKey.export({type: 'spki', format: 'der'}))
    .digest('base64');
const silent = {debug() {}, info() {}, warn() {}, error() {}, trace() {}};
const pin = (fqdn, value, matchMode = 'exact') => ({fqdn, matchMode, spkis: [{algorithm: 'sha256', value}]});

test('checkPinnedServerIdentity', () => {
    const check = (pins, hostname = 'localhost') => checkPinnedServerIdentity(pins, hostname, certificate, silent);
    assert.equal(check([pin('localhost', fingerprint)]), undefined);
    assert.ok(check([pin('localhost', 'AAAA')]) instanceof Error);
    // Unpinned hosts get CA validation only, like upstream.
    assert.equal(check([pin('example.org', 'AAAA')]), undefined);
    // A certificate that isn't valid for the host fails before any pin.
    assert.ok(check([pin('example.org', fingerprint)], 'example.org') instanceof Error);
});

test('domainRegex: exact, or * for one label', () => {
    const exact = domainRegex(pin('threema.ch', 'x'));
    assert.ok(exact.test('threema.ch'));
    assert.ok(!exact.test('a.threema.ch'));
    const sub = domainRegex(pin('*.threema.ch', 'x', 'include-subdomains'));
    assert.ok(sub.test('a.threema.ch'));
    assert.ok(!sub.test('a.b.threema.ch'));
    assert.ok(!sub.test('athreema.ch'));
    assert.ok(!sub.test('a.threema.ch.evil.org'));
});

function run(mode) {
    const output = execFileSync(
        process.execPath,
        ['--experimental-strip-types', '--no-warnings', path.join(FIXTURES, 'tls-pinning-child.mjs'), mode],
        {env: {...process.env, NODE_EXTRA_CA_CERTS: CERT, NODE_OPTIONS: '', NODE_TLS_REJECT_UNAUTHORIZED: ''}},
    );
    return JSON.parse(output.toString().trim().split('\n').at(-1));
}

test("Node's built-in fetch and WebSocket refuse an unpinned key and accept the pinned one", () => {
    const mismatch = run('mismatch');
    assert.notEqual(mismatch.fetch, 'ok', 'fetch ignored the pin');
    assert.notEqual(mismatch.webSocket, 'ok', 'WebSocket ignored the pin');
    assert.deepEqual(run('match'), {fetch: 'ok', webSocket: 'ok'});
});
