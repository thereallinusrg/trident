// SPDX-License-Identifier: AGPL-3.0-only
// Types for Trident RPC v0. The protocol is described in v0.md; keep both in sync.

export const RPC_VERSION = 0;

export type BridgeState = 'unlinked' | 'linking' | 'locked' | 'unlocking' | 'ready' | 'error';

export type ConnectionStateName =
    | 'connecting'
    | 'handshake'
    | 'partially-connected'
    | 'connected'
    | 'disconnected';

export interface State {
    readonly rpcVersion: typeof RPC_VERSION;
    readonly state: BridgeState;
    readonly identity?: string;
    readonly connection?: ConnectionStateName;
    readonly error?: string;
}

export interface Message {
    readonly id: string;
    readonly conversationId: string;
    readonly direction: 'inbound' | 'outbound';
    readonly type: string;
    readonly text?: string;
    readonly senderIdentity?: string;
    readonly createdAt: string;
    readonly status?: 'pending' | 'sent' | 'delivered' | 'read';
}

export interface Conversation {
    readonly id: string;
    readonly type: 'contact' | 'group' | 'distribution-list';
    readonly name: string;
    readonly identity?: string;
    readonly unreadCount: number;
    readonly lastUpdate?: string;
    readonly lastMessage?: Message;
}

/** A QR code: `size` × `size` modules, row by row, `'1'` = dark. */
export interface Qr {
    readonly size: number;
    readonly modules: string;
}

export type LinkingEvent =
    | {readonly state: 'waiting-for-handshake'; readonly joinUri: string; readonly qr: Qr}
    | {readonly state: 'nominated'; readonly emojis: readonly string[]}
    | {readonly state: 'syncing'; readonly phase: string}
    | {readonly state: 'waiting-for-password'}
    | {readonly state: 'registered'}
    | {readonly state: 'error'; readonly type: string; readonly message: string};

export interface Methods {
    readonly getState: {params: undefined; result: State};
    readonly 'linking.start': {params: undefined; result: object};
    readonly unlock: {params: {readonly password: string}; result: object};
    readonly 'conversations.list': {params: undefined; result: readonly Conversation[]};
    readonly 'messages.page': {
        params: {readonly conversationId: string; readonly before?: string; readonly limit?: number};
        result: readonly Message[];
    };
    readonly 'messages.sendText': {
        params: {readonly conversationId: string; readonly text: string};
        result: {readonly messageId: string};
    };
}

export interface Notifications {
    readonly 'state.events': State;
    readonly 'linking.events': LinkingEvent;
    readonly 'conversations.events': {readonly conversation: Conversation};
    readonly 'messages.events': {readonly message: Message};
}

export const ErrorCode = {
    PARSE_ERROR: -32700,
    INVALID_REQUEST: -32600,
    METHOD_NOT_FOUND: -32601,
    INVALID_PARAMS: -32602,
    WRONG_STATE: -32000,
    WRONG_PASSWORD: -32001,
    NOT_FOUND: -32002,
    BACKEND_ERROR: -32003,
} as const;
