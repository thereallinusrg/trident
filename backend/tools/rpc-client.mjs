#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Test client for Trident RPC v0 (rpc-schema/v0.md).
//
//   node tools/rpc-client.mjs <socket> <method> [params-json]   one call, prints the result
//   node tools/rpc-client.mjs <socket> --watch                  prints notifications; shows the linking QR code
import * as net from 'node:net';

import qrcode from 'qrcode';

const [socketPath, method, params] = process.argv.slice(2);
if (socketPath === undefined || method === undefined) {
    console.error('Usage: rpc-client.mjs <socket> <method> [params-json] | <socket> --watch');
    process.exit(2);
}

const socket = net.createConnection(socketPath);
socket.setEncoding('utf8');
let buffer = '';
socket.on('data', (chunk) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        void onMessage(message);
    }
});
socket.on('error', (error) => {
    console.error(error.message);
    process.exit(1);
});

async function onMessage(message) {
    if (method === '--watch') {
        if (message.method === undefined) {
            return;
        }
        console.log(JSON.stringify(message.params === undefined ? {method: message.method} : {method: message.method, ...message.params}));
        if (message.method === 'linking.events' && message.params.state === 'waiting-for-handshake') {
            console.log(await qrcode.toString(message.params.joinUri, {type: 'terminal', small: true}));
            await qrcode.toFile('linking-qr.png', message.params.joinUri);
            console.log('QR code also saved as linking-qr.png');
        }
        return;
    }
    if (message.id !== 1) {
        return;
    }
    if (message.error !== undefined) {
        console.error(`Error ${message.error.code}: ${message.error.message}`);
        process.exit(1);
    }
    console.log(JSON.stringify(message.result, null, 2));
    socket.end();
}

if (method !== '--watch') {
    const request = {jsonrpc: '2.0', id: 1, method};
    if (params !== undefined) {
        request.params = JSON.parse(params);
    }
    socket.write(`${JSON.stringify(request)}\n`);
}
