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
    /** `text` as Desktop shows it, in Qt's StyledText (`<b>`, `<i>`, `<s>`, `<a href>`, `<br>`): markup, mentions
     *  with names, links. Only if there is any formatting; else show `text` as plain text. */
    readonly html?: string;
    /** `text` with mentions as `@Name`, for previews; only if it differs from `text`. */
    readonly plainText?: string;
    /** `text` is 1 to 3 emoji only: show them large. */
    readonly bigEmoji?: boolean;
    readonly senderIdentity?: string;
    /** Inbound messages: the sender's display name. */
    readonly senderName?: string;
    /** Inbound messages: the sender's color (an `Avatar` color name), for the name in group chats. */
    readonly senderColor?: string;
    readonly createdAt: string;
    readonly status?: 'pending' | 'sent' | 'delivered' | 'read';
    readonly file?: FileInfo;
    readonly location?: Location;
    /** Oldest first. */
    readonly reactions: readonly Reaction[];
    /** The message this one quotes; `'not-found'` if it isn't on this device. */
    readonly quote?: Quote | 'not-found';
    /** Set once the message was edited; `history` holds every version (the original at its creation time, up to the
     *  current one), oldest first. */
    readonly editedAt?: string;
    readonly history?: readonly {readonly editedAt: string; readonly text: string}[];
    /** What the user may do with the message. Only on `messages.page` results and on `messages.events` of open
     *  conversations (`conversations.open`). */
    readonly can?: MessageActions;
}

export interface Reaction {
    /** Usually a single emoji; may be one this device doesn't know. */
    readonly emoji: string;
    readonly senderIdentity: string;
    readonly at: string;
}

export interface Quote {
    readonly id: string;
    /** The quoted message's type, `deleted` if it was deleted for everyone. */
    readonly type: string;
    readonly senderIdentity: string;
    /** The sender's display name; absent for the user's own messages. */
    readonly senderName?: string;
    /** Text or caption, at most 250 characters, mentions as `@Name`. */
    readonly text?: string;
}

export interface MessageActions {
    /** `emoji`: any single emoji, own reactions can be withdrawn. `legacy`: only 👍/👎, no withdrawing (the
     *  recipient's app is too old). `none`: no reactions. */
    readonly react: 'emoji' | 'legacy' | 'none';
    readonly quote: boolean;
    /** Not polls or deleted messages; files only once downloaded (`file.state` `synced`). */
    readonly forward: boolean;
    /** Own sent messages (not audio or polls), within 6 hours, if the receiver supports edits. */
    readonly edit: boolean;
    /** Own sent messages, within 6 hours, if the receiver supports it. */
    readonly deleteForEveryone: boolean;
    /** From this device only; not while a file is being transferred. */
    readonly deleteForMe: boolean;
}

/** `messages.details`: what Desktop's message details dialog shows, plus who reacted. Times are ISO strings. */
export interface MessageDetails {
    readonly id: string;
    /** The message ID as Desktop shows it (64-bit, hex, little endian). */
    readonly idHex: string;
    readonly type: string;
    readonly direction: 'inbound' | 'outbound';
    readonly createdAt: string;
    /** Inbound. */
    readonly receivedAt?: string;
    /** Outbound. */
    readonly sentAt?: string;
    readonly deliveredAt?: string;
    readonly readAt?: string;
    readonly editedAt?: string;
    readonly deletedAt?: string;
    /** The current text or caption. */
    readonly text?: string;
    /** Once edited: every version, the original (at its creation time) up to the current one, oldest first. */
    readonly history: readonly {readonly editedAt: string; readonly text: string}[];
    /** Oldest first; `senderName` absent for the user's own. */
    readonly reactions: readonly (Reaction & {readonly senderName?: string})[];
    readonly file?: FileInfo;
}

/**
 * A file for `messages.sendFiles`, one message each. The app prepares images like Desktop (≤2000 px at quality 0.85,
 * GIF/WebP untouched, thumbnail ≤512 px at 0.8, JPEG or PNG for PNGs). Paths must be below the home directory;
 * files in the app's outbox (`<cache>/outbox/`) are deleted once sent. Videos and audio go as files for now.
 */
export interface SendFile {
    readonly path: string;
    readonly mediaType: string;
    readonly fileName: string;
    /** At most 6000 bytes. */
    readonly caption?: string;
    /** Send as a file message: images in original quality, videos and audio unconverted. */
    readonly sendAsFile?: boolean;
    readonly thumbnailPath?: string;
    readonly thumbnailMediaType?: string;
    /** Images: the size of the file sent. */
    readonly width?: number;
    readonly height?: number;
}

/** A conversation a message can be forwarded to (`conversations.forwardTargets`). */
export interface ForwardTarget {
    readonly conversationId: string;
    readonly type: 'contact' | 'group';
    readonly name: string;
    /** Contacts only. */
    readonly identity?: string;
}

/** A received location. Upstream turns location messages into text (`text` keeps it); this is parsed from that. */
export interface Location {
    readonly lat: number;
    readonly lon: number;
    readonly label?: string;
}

export type MediaPart = 'thumbnail' | 'file';

export interface Conversation {
    readonly id: string;
    readonly type: 'contact' | 'group' | 'distribution-list';
    readonly name: string;
    readonly identity?: string;
    /** Groups: members, the user included while still a member. */
    readonly memberCount?: number;
    readonly avatar: Avatar;
    /** Pinned chats go first; archived ones are listed apart (Desktop: last). */
    readonly visibility: 'show' | 'pinned' | 'archived';
    /** A private chat: don't show its messages in the list, the cover or notifications. */
    readonly private: boolean;
    readonly unreadCount: number;
    readonly lastUpdate?: string;
    readonly lastMessage?: Message;
}

/** A contact's or group's picture, as Desktop shows it: the picture, else the initials on the color. */
export interface Avatar {
    /** Desktop's color name (`deep-orange`, `teal`, …); the app picks the shade. */
    readonly color: string;
    readonly initials: string;
    /** The picture, decrypted, in the media cache (JPEG or PNG). If the file is gone, list again. */
    readonly path?: string;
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
    /** `key-mismatch`: a scanned `publicKey` that isn't the ID's; nothing was added or verified. */
    | {readonly status: 'own-id' | 'invalid' | 'key-mismatch'};

/** This device's settings (`settings.get`). Desktop's media settings; local to this device. */
export interface Settings {
    /** Download received files automatically: never, if smaller than `restrictedLimitMb`, or always. Thumbnails always
     *  come. */
    readonly autoDownload: 'off' | 'restricted' | 'always';
    readonly restrictedLimitMb: number;
    /** The shortest new password `password.change` takes. */
    readonly minPasswordLength: number;
}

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

/** One V8 heap, in bytes (`v8.getHeapStatistics()`). */
export interface HeapUsage {
    readonly used: number;
    readonly total: number;
    /** The most this heap may grow to before V8 gives up (out of memory). */
    readonly limit: number;
}

/** The backend's memory, in bytes (#123). */
export interface MemoryUsage {
    /** Resident set size of the whole Node process. */
    readonly rss: number;
    /** Memory outside the heaps (buffers, ArrayBuffers, wasm), of the whole process. */
    readonly external: number;
    /** The bridge's heap (main thread). */
    readonly bridge: HeapUsage;
    /** Upstream's backend worker; absent while it isn't running. */
    readonly worker?: HeapUsage;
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
    | {readonly state: 'waiting-for-password'; readonly minPasswordLength: number}
    | {readonly state: 'registered'}
    | {readonly state: 'error'; readonly type: string; readonly message: string};

export interface Methods {
    readonly getState: {params: undefined; result: State};
    readonly 'debug.memory': {params: undefined; result: MemoryUsage};
    readonly 'linking.start': {params: undefined; result: object};
    readonly unlock: {params: {readonly password: string}; result: object};
    readonly 'conversations.list': {params: undefined; result: readonly Conversation[]};
    readonly 'conversations.open': {params: {readonly conversationId: string}; result: object};
    readonly 'conversations.close': {params: {readonly conversationId: string}; result: object};
    readonly 'conversations.markRead': {params: {readonly conversationId: string}; result: object};
    readonly 'conversations.setVisibility': {
        params: {readonly conversationId: string; readonly visibility: Conversation['visibility']};
        result: object;
    };
    readonly 'conversations.empty': {params: {readonly conversationId: string}; result: object};
    readonly 'conversations.delete': {params: {readonly conversationId: string}; result: object};
    readonly 'conversations.forwardTargets': {params: undefined; result: readonly ForwardTarget[]};
    readonly 'contacts.list': {params: undefined; result: readonly Contact[]};
    readonly 'contacts.get': {params: {readonly identity: string}; result: Contact | null};
    readonly 'contacts.add': {
        params: {
            readonly identity: string;
            readonly firstName?: string;
            readonly lastName?: string;
            /** From a scanned QR code: the contact becomes fully verified if it matches. 64 hex digits. */
            readonly publicKey?: string;
        };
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
    readonly 'settings.get': {params: undefined; result: Settings};
    readonly 'settings.update': {params: {readonly autoDownload?: Settings['autoDownload']}; result: Settings};
    readonly 'password.change': {params: {readonly currentPassword: string; readonly newPassword: string}; result: object};
    readonly 'device.rename': {params: {readonly name: string}; result: object};
    readonly 'dialogs.list': {params: undefined; result: readonly Dialog[]};
    readonly 'dialogs.respond': {
        params: {readonly id: string; readonly action: 'confirmed' | 'dismissed'};
        result: object;
    };
    readonly 'device.unlink': {params: {readonly force?: boolean} | undefined; result: object};
    readonly 'messages.page': {
        params: {readonly conversationId: string; readonly before?: string; readonly limit?: number};
        result: readonly Message[];
    };
    readonly 'messages.sendText': {
        params: {readonly conversationId: string; readonly text: string; readonly quotedMessageId?: string};
        /** `messageIds`: every message, in order, when a long text was split; `messageId` is the first. */
        result: {readonly messageId: string; readonly messageIds: readonly string[]};
    };
    readonly 'messages.sendLocation': {
        params: {readonly conversationId: string; readonly lat: number; readonly lon: number};
        result: {readonly messageId: string};
    };
    readonly 'messages.sendFiles': {
        params: {readonly conversationId: string; readonly files: readonly SendFile[]};
        result: object;
    };
    readonly 'messages.forward': {
        params: {
            readonly conversationId: string;
            readonly messageId: string;
            readonly toConversationIds: readonly string[];
        };
        result: object;
    };
    readonly 'messages.details': {
        params: {readonly conversationId: string; readonly messageId: string};
        result: MessageDetails;
    };
    readonly 'messages.edit': {
        params: {readonly conversationId: string; readonly messageId: string; readonly text: string};
        result: object;
    };
    readonly 'messages.delete': {
        params: {readonly conversationId: string; readonly messageId: string; readonly forEveryone?: boolean};
        result: object;
    };
    readonly 'messages.react': {
        params: {
            readonly conversationId: string;
            readonly messageId: string;
            readonly emoji: string;
            readonly withdraw?: boolean;
        };
        result: object;
    };
    readonly 'media.fetch': {
        params: {readonly conversationId: string; readonly messageId: string; readonly part: MediaPart};
        result: {readonly path: string; readonly mediaType: string};
    };
}

/**
 * `notifications.events`: upstream decided a message notifies (it honors mute and mention settings). `new`: show it,
 * replacing the conversation's notification. `update` (edited) and `delete` (deleted for everyone): only replace the
 * conversation's notification if it still shows `messageId`, like Desktop.
 */
export interface MessageNotification {
    readonly kind: 'new' | 'update' | 'delete';
    readonly conversationId: string;
    readonly messageId: string;
    readonly conversationName: string;
    /** Groups: who wrote it. */
    readonly senderName?: string;
    readonly unreadCount: number;
    /** Text messages: the text, mentions resolved. `''`: a private chat, don't show it. Absent: not a text. */
    readonly body?: string;
    /** If the message is still on this device. */
    readonly messageType?: string;
    /** The conversation is set to notify without sound. */
    readonly silent: boolean;
    /**
     * Another device received the message and reflected it here, which upstream never notifies; the bridge does (#133).
     * The app shows it only if its setting says so.
     */
    readonly reflected?: boolean;
}

/**
 * Upstream's system dialogs that Trident shows (#53); see v1.md for what each means and which answer does what.
 * Desktop: `app/ui/components/partials/system-dialog/`.
 */
export type Dialog =
    | {
          readonly id: string;
          readonly type: 'connection-error';
          readonly error:
              | 'client-update-required'
              | 'client-was-dropped'
              | 'device-slot-state-mismatch'
              | 'mediator-update-required';
      }
    | {readonly id: string; readonly type: 'server-alert'; readonly text: string}
    | {
          readonly id: string;
          readonly type: 'device-cookie-mismatch' | 'device-protocols-incompatible' | 'unrecoverable-state';
      };

export interface Notifications {
    readonly 'state.events': State;
    readonly 'linking.events': LinkingEvent;
    readonly 'conversations.events': {readonly conversation: Conversation};
    readonly 'messages.events': {readonly message: Message};
    readonly 'messages.removed': {readonly conversationId: string; readonly messageId: string};
    readonly 'notifications.events': MessageNotification;
    readonly 'dialogs.events': Dialog;
    readonly 'dialogs.closed': {readonly id: string};
}

/**
 * Why a call failed, where the code alone is too vague for the user (`error.data.reason`). The app shows its own
 * translated text for these; `error.message` is for the log only.
 */
export type ErrorReason =
    | 'empty'
    | 'too-long'
    | 'not-downloaded'
    | 'reaction-withdraw-unsupported'
    | 'reaction-thumbs-only';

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
    NOT_ALLOWED: -32005,
} as const;
