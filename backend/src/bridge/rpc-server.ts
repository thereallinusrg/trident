// SPDX-License-Identifier: AGPL-3.0-only
// JSON-RPC 2.0 over a Unix socket, one JSON object per line (rpc-schema/v1.md).
import * as fs from 'node:fs';
import * as net from 'node:net';

import type {Logger} from '~/common/logging';

import {ErrorCode, type ErrorReason, type Methods, type Notifications} from '../../rpc-schema/v1';

export class RpcError extends Error {
    public constructor(
        public readonly code: number,
        /** For the log; the app shows its own text for `code` and `reason`. */
        message: string,
        public readonly reason?: ErrorReason,
    ) {
        super(message);
    }
}

export type RpcHandlers = {
    readonly [TMethod in keyof Methods]: (
        params: unknown,
    ) => Promise<Methods[TMethod]['result']> | Methods[TMethod]['result'];
};

type RequestId = string | number | null;

function send(socket: net.Socket, message: object): void {
    if (!socket.destroyed) {
        socket.write(`${JSON.stringify(message)}\n`);
    }
}

function sendError(socket: net.Socket, id: RequestId, code: number, message: string, reason?: ErrorReason): void {
    send(socket, {jsonrpc: '2.0', id, error: {code, message, ...(reason !== undefined ? {data: {reason}} : {})}});
}

export class RpcServer {
    private readonly _clients = new Set<net.Socket>();
    private readonly _server = net.createServer((socket) => this._accept(socket));

    public constructor(
        private readonly _handlers: RpcHandlers,
        private readonly _log: Logger,
    ) {}

    /** Listen on `socketPath`, readable and writable by the owner only. */
    public async listen(socketPath: string): Promise<void> {
        // Linux `sun_path` holds 108 bytes including the terminator; longer paths are cut silently.
        if (Buffer.byteLength(socketPath) > 107) {
            throw new Error(`Socket path is longer than 107 bytes: ${socketPath}`);
        }
        fs.rmSync(socketPath, {force: true});
        await new Promise<void>((resolve, reject) => {
            this._server.once('error', reject);
            this._server.listen(socketPath, () => {
                fs.chmodSync(socketPath, 0o600);
                resolve();
            });
        });
        this._log.info(`Listening on ${socketPath}`);
    }

    /** Send a notification to every connected client. */
    public notify<TMethod extends keyof Notifications>(
        method: TMethod,
        params: Notifications[TMethod],
    ): void {
        for (const client of this._clients) {
            send(client, {jsonrpc: '2.0', method, params});
        }
    }

    private _accept(socket: net.Socket): void {
        this._clients.add(socket);
        socket.setEncoding('utf8');
        let buffer = '';
        socket.on('data', (chunk: string) => {
            buffer += chunk;
            for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
                const line = buffer.slice(0, end);
                buffer = buffer.slice(end + 1);
                if (line.trim() !== '') {
                    void this._handle(socket, line);
                }
            }
        });
        socket.on('close', () => this._clients.delete(socket));
        socket.on('error', (error) => this._log.warn('Client socket error:', error));
    }

    private async _handle(socket: net.Socket, line: string): Promise<void> {
        let request: unknown;
        try {
            request = JSON.parse(line);
        } catch {
            sendError(socket, null, ErrorCode.PARSE_ERROR, 'Parse error');
            return;
        }
        if (
            typeof request !== 'object' ||
            request === null ||
            !('jsonrpc' in request) ||
            request.jsonrpc !== '2.0' ||
            !('method' in request) ||
            typeof request.method !== 'string'
        ) {
            sendError(socket, null, ErrorCode.INVALID_REQUEST, 'Invalid request');
            return;
        }
        // Requests without an `id` are notifications and get no response.
        const id = 'id' in request ? (request.id as RequestId) : undefined;
        const {method} = request;
        const params = 'params' in request ? request.params : undefined;

        if (!Object.hasOwn(this._handlers, method)) {
            if (id !== undefined) {
                sendError(socket, id, ErrorCode.METHOD_NOT_FOUND, `Unknown method: ${method}`);
            }
            return;
        }
        try {
            const result = await this._handlers[method as keyof Methods](params);
            if (id !== undefined) {
                send(socket, {jsonrpc: '2.0', id, result});
            }
        } catch (error) {
            const code = error instanceof RpcError ? error.code : ErrorCode.BACKEND_ERROR;
            const message = error instanceof Error ? error.message : String(error);
            if (code === ErrorCode.BACKEND_ERROR) {
                this._log.error(`${method} failed:`, error);
            }
            if (id !== undefined) {
                sendError(socket, id, code, message, error instanceof RpcError ? error.reason : undefined);
            }
        }
    }
}
