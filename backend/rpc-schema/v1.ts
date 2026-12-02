// SPDX-License-Identifier: AGPL-3.0-only
// Types for Trident RPC v1. The protocol is described in v1.md; keep both in sync.

export const RPC_VERSION = 1;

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

/** The file of a file, image, video or audio message. */
export interface FileInfo {
    readonly mediaType: string;
    readonly name?: string;
    readonly size: number;
    readonly width?: number;
    readonly height?: number;
    /** Images: an animated GIF or WebP. */
    readonly animated?: boolean;
    /** Images: show without a bubble. */
    readonly sticker?: boolean;
    /** Videos and audio: seconds, as reported by the sender. */
    readonly duration?: number;
    readonly hasThumbnail: boolean;
    readonly state: 'unsynced' | 'syncing' | 'synced' | 'failed';
}

export interface Message {
    readonly id: string;
    readonly conversationId: string;
    readonly direction: 'inbound' | 'outbound';
    readonly type: string;
    readonly text?: string;
    readonly senderIdentity?: string;
    /** Inbound only: the sender's display name (not updated on renames). */
    readonly senderName?: string;
    readonly createdAt: string;
    readonly status?: 'pending' | 'sent' | 'delivered' | 'read';
    readonly file?: FileInfo;
    readonly location?: Location;
}

/** A received location. Upstream turns location messages into text (`text` keeps it); this is parsed from that. */
export interface Location {
    readonly lat: number;
    readonly lon: number;
    readonly label?: string;
}

export type MediaPart = 'thumbnail' | 'file';

/** A file for `messages.sendFiles`, prepared by the app (scaled, thumbnail made). */
export interface SendFile {
    readonly path: string;
    readonly mediaType: string;
    readonly fileName: string;
    readonly caption?: string;
    /** Send images as a file, not as an image message. */
    readonly sendAsFile?: boolean;
    readonly thumbnailPath?: string;
    readonly thumbnailMediaType?: string;
    readonly width?: number;
    readonly height?: number;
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

/** A contact the user added (acquaintance level `direct`), as in Desktop's contact list. */
export interface Contact {
    readonly identity: string;
    readonly name: string;
    readonly nickname?: string;
    readonly verification: 'unverified' | 'server-verified' | 'fully-verified';
    /** `invalid`: the ID was revoked or never existed; messages can't be sent. */
    readonly activity: 'active' | 'inactive' | 'invalid';
    /** Every contact has a conversation, even before the first message. */
    readonly conversationId: string;
}

/** `contacts.add`: `added` and `already-added` come with the contact, so the app can open its chat. */
export type AddContactResult =
    | {readonly status: 'added' | 'already-added'; readonly contact: Contact}
    | {readonly status: 'own-id' | 'invalid'};

/** A group (`groups.get`). Members are contacts, possibly ones known only from groups. */
export interface Group {
    readonly conversationId: string;
    readonly name: string;
    /** Absent if the user created the group. */
    readonly creator?: Contact;
    /** Everyone else, without the creator and the user. */
    readonly members: readonly Contact[];
    /** The user left the group or was removed from it. */
    readonly isLeft: boolean;
}

export interface Profile {
    readonly identity: string;
    /** The name the phone shows for this linked device. */
    readonly deviceName: string;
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
    readonly 'conversations.open': {params: {readonly conversationId: string}; result: object};
    readonly 'conversations.close': {params: {readonly conversationId: string}; result: object};
    readonly 'conversations.markRead': {params: {readonly conversationId: string}; result: object};
    readonly 'contacts.list': {params: undefined; result: readonly Contact[]};
    readonly 'contacts.add': {
        params: {readonly identity: string; readonly firstName?: string; readonly lastName?: string};
        result: AddContactResult;
    };
    readonly 'groups.get': {params: {readonly conversationId: string}; result: Group};
    readonly 'groups.create': {
        params: {readonly name: string; readonly members: readonly string[]};
        result: {readonly conversationId: string};
    };
    readonly 'groups.rename': {params: {readonly conversationId: string; readonly name: string}; result: object};
    readonly 'groups.setMembers': {
        params: {readonly conversationId: string; readonly members: readonly string[]};
        result: object;
    };
    readonly 'groups.leave': {params: {readonly conversationId: string; readonly delete?: boolean}; result: object};
    readonly 'groups.disband': {params: {readonly conversationId: string; readonly delete?: boolean}; result: object};
    readonly 'groups.delete': {params: {readonly conversationId: string}; result: object};
    readonly 'profile.get': {params: undefined; result: Profile};
    readonly 'device.rename': {params: {readonly name: string}; result: object};
    readonly 'device.unlink': {params: undefined; result: object};
    readonly 'messages.page': {
        params: {readonly conversationId: string; readonly before?: string; readonly limit?: number};
        result: readonly Message[];
    };
    readonly 'messages.sendText': {
        params: {readonly conversationId: string; readonly text: string};
        result: {readonly messageId: string};
    };
    readonly 'messages.sendFiles': {
        params: {readonly conversationId: string; readonly files: readonly SendFile[]};
        result: object;
    };
    readonly 'media.fetch': {
        params: {readonly conversationId: string; readonly messageId: string; readonly part: MediaPart};
        result: {readonly path: string; readonly mediaType: string};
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
    MEDIA_UNAVAILABLE: -32004,
} as const;
