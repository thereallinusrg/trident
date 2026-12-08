// SPDX-License-Identifier: AGPL-3.0-only
// Run by tls-pinning.test.mjs with NODE_EXTRA_CA_CERTS set to the test certificate: installs the same pinning the
// worker installs (src/host/tls-pinning.ts), then tries Node's built-in fetch and WebSocket against a local TLS server
// whose key is pinned (argv[2] = 'match') or not ('mismatch'). Prints {fetch, webSocket} as 'ok' or an error.
import {createHash, X509Certificate} from 'node:crypto';
import * as fs from 'node:fs';
import * as https from 'node:https';
import * as path from 'node:path';

import {installTlsPinning} from '../../src/host/tls-pinning.ts';

const cert = fs.readFileSync(path.join(import.meta.dirname, 'tls-test-cert.pem'));
const key = fs.readFileSync(path.join(import.meta.dirname, 'tls-test-key.pem'));
const spki = new X509Certificate(cert).publicKey.export({type: 'spki', format: 'der'});
const fingerprint = createHash('sha256').update(spki).digest('base64');
const value = process.argv[2] === 'match' ? fingerprint : 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const silent = {debug() {}, info() {}, warn() {}, error() {}, trace() {}};
installTlsPinning([{fqdn: 'localhost', matchMode: 'exact', spkis: [{algorithm: 'sha256', value}]}], silent);

const server = https.createServer({cert, key}, (_request, response) => response.end('hello'));
server.on('upgrade', (request, socket) => {
    const accept = createHash('sha1')
        .update(`${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64');
    socket.write(
        `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
});
await new Promise((resolve) => server.listen(0, 'localhost', resolve));
const url = `localhost:${server.address().port}`;

const result = {};
try {
    result.fetch = (await (await fetch(`https://${url}/`)).text()) === 'hello' ? 'ok' : 'wrong body';
} catch (error) {
    result.fetch = String(error.cause ?? error);
}
result.webSocket = await new Promise((resolve) => {
    const ws = new WebSocket(`wss://${url}/`);
    ws.addEventListener('open', () => {
        resolve('ok');
        ws.close();
    });
    ws.addEventListener('error', (event) => resolve(String(event.error ?? event.message ?? 'error')));
});
console.log(JSON.stringify(result));
server.closeAllConnections();
server.close();
process.exit(0);
