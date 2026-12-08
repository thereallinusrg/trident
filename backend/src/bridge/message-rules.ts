// SPDX-License-Identifier: AGPL-3.0-only
// Message action rules that live only in upstream's UI, copied so the bridge can enforce them and the app can show
// the right options. Each rule names its source with `mirrors`; re-check them on every upstream bump (PLAN §3).
// No runtime imports: the unit tests load this file directly (test/message-rules.test.mjs).
import type {ErrorReason} from '../../rpc-schema/v1';

/** What the bridge knows about a conversation's receiver, from upstream's conversation view model. */
export type ReceiverState =
    | {readonly type: 'contact'; readonly isDisabled: boolean; readonly isBlocked: boolean}
    | {
          readonly type: 'group';
          readonly isDisabled: boolean;
          readonly isLeft: boolean;
          /** A group of only the user (Desktop's notes group): no time limit on edits and deletes. */
          readonly isNotes?: boolean;
      }
    | {readonly type: 'distribution-list'};

/**
 * `emoji`: any single emoji, and own reactions can be withdrawn. `legacy`: the receiver doesn't support emoji
 * reactions; only 👍/👎 (sent as the old agree/disagree), no withdrawing. `none`: no reactions.
 */
export type ReactMode = 'emoji' | 'legacy' | 'none';

// mirrors ud/common/utils/emoji.ts (THUMBS_UP_EMOJIS, THUMBS_DOWN_EMOJIS)
const THUMBS_UP = new Set(['👍', '👍🏻', '👍🏼', '👍🏽', '👍🏾', '👍🏿']);
const THUMBS_DOWN = new Set(['👎', '👎🏻', '👎🏼', '👎🏽', '👎🏾', '👎🏿']);

/**
 * mirrors ud/app/ui/components/partials/conversation/internal/message-list/internal/regular-message/helpers.ts
 * (shouldShowReactionButtons) and RegularMessage.svelte (`fullSupport`).
 */
export function reactMode(
    receiver: ReceiverState,
    direction: 'inbound' | 'outbound',
    emojiReactionsSupported: boolean,
    deleted: boolean,
): ReactMode {
    if (deleted) {
        return 'none';
    }
    let allowed: boolean;
    switch (receiver.type) {
        case 'contact':
            allowed =
                !receiver.isDisabled && !receiver.isBlocked && (direction === 'inbound' || emojiReactionsSupported);
            break;
        case 'group':
            allowed = !receiver.isDisabled && !receiver.isLeft;
            break;
        default:
            allowed = false;
            break;
    }
    if (!allowed) {
        return 'none';
    }
    return emojiReactionsSupported ? 'emoji' : 'legacy';
}

/** mirrors RegularMessage.svelte (`enabledOptions.quote`). */
export function canQuote(receiver: ReceiverState, deleted: boolean): boolean {
    if (deleted) {
        return false;
    }
    switch (receiver.type) {
        case 'contact':
            return !receiver.isBlocked;
        case 'group':
            return !receiver.isDisabled;
        default:
            return false;
    }
}

/** What `messages.react` does to the message's reactions. */
export type ReactionAction =
    | {readonly type: 'add' | 'withdraw'; readonly emoji: string}
    /** Legacy: withdraw the opposite thumb locally, then send this one (upstream's acknowledge/decline). */
    | {readonly type: 'legacy'; readonly emoji: '👍' | '👎'; readonly opposite: '👍' | '👎'}
    | {readonly type: 'refused'; readonly reason: string; readonly errorReason?: ErrorReason};

/** mirrors ud/app/ui/components/partials/conversation/internal/message-list/MessageList.svelte
 * (validateAndApplyLegacyOrEmojiReaction). `emoji` is already checked to be a single emoji. */
export function reactionAction(mode: ReactMode, emoji: string, withdraw: boolean): ReactionAction {
    switch (mode) {
        case 'none':
            return {type: 'refused', reason: 'Reactions are not possible on this message'};
        case 'emoji':
            return {type: withdraw ? 'withdraw' : 'add', emoji};
        case 'legacy':
            if (withdraw) {
                return {
                    type: 'refused',
                    reason: 'The recipient does not support removing reactions. You can still replace 👍 with 👎 or vice versa.',
                    errorReason: 'reaction-withdraw-unsupported',
                };
            }
            if (THUMBS_UP.has(emoji)) {
                return {type: 'legacy', emoji: '👍', opposite: '👎'};
            }
            if (THUMBS_DOWN.has(emoji)) {
                return {type: 'legacy', emoji: '👎', opposite: '👍'};
            }
            return {type: 'refused', reason: 'The recipient only supports 👍 and 👎', errorReason: 'reaction-thumbs-only'};
        default:
            return {type: 'refused', reason: `Unknown reaction mode: ${String(mode)}`};
    }
}

/** mirrors RegularMessage.svelte (`enabledOptions.forward`): not polls or deleted messages, files only once synced. */
export function canForward(type: string, fileState: string | undefined): boolean {
    return type !== 'poll' && type !== 'deleted' && (fileState === undefined || fileState === 'synced');
}

/** A conversation's receiver, as far as forwarding cares. */
export type ForwardReceiver =
    | {
          readonly type: 'contact';
          /** Added by the user (acquaintance level `direct`), not only known from a group. */
          readonly direct: boolean;
          readonly blocked: boolean;
          /** Revoked or unknown ID. */
          readonly invalid: boolean;
      }
    | {readonly type: 'group'; readonly left: boolean}
    | {readonly type: 'distribution-list'};

/**
 * mirrors MessageForwardModal.svelte and receiver-nav/helpers.ts (receiverListToGroupedAddressBookItems with
 * filterLeftGroups and filterInvalidContacts): the user's own contacts that aren't blocked or invalid, and groups the
 * user is still in. Inactive contacts stay (Desktop hides them only if the user chose to hide inactive contacts).
 */
export function isForwardTarget(receiver: ForwardReceiver): boolean {
    switch (receiver.type) {
        case 'contact':
            return receiver.direct && !receiver.blocked && !receiver.invalid;
        case 'group':
            return !receiver.left;
        default:
            return false;
    }
}

// mirrors ud/common/network/protocol/constants.ts (EDIT_ and DELETE_MESSAGE_GRACE_PERIOD_IN_MINUTES)
export const EDIT_GRACE_PERIOD_MS = 360 * 60_000;
export const DELETE_GRACE_PERIOD_MS = 360 * 60_000;

/** A message, as far as edits and deletes care. */
export interface EditableMessage {
    readonly direction: 'inbound' | 'outbound';
    readonly type: string;
    /** Outbound: when the server took it (ms since the epoch); absent while pending. */
    readonly sentAt?: number;
    readonly fileState?: string;
}

function isNotes(receiver: ReceiverState): boolean {
    return receiver.type === 'group' && receiver.isNotes === true && !receiver.isLeft;
}

/**
 * mirrors RegularMessage.svelte (`showEditButton`, and `edit.disabled` without feature support): own sent messages,
 * not audio or polls, not in a left group, within 6 hours (no limit in a notes group), and the receiver supports
 * edits.
 */
export function canEdit(
    receiver: ReceiverState,
    message: EditableMessage,
    editsSupported: boolean,
    now: number,
): boolean {
    return (
        message.direction === 'outbound' &&
        message.type !== 'deleted' &&
        message.sentAt !== undefined &&
        !(receiver.type === 'group' && receiver.isLeft) &&
        message.type !== 'audio' &&
        message.type !== 'poll' &&
        editsSupported &&
        (now - message.sentAt < EDIT_GRACE_PERIOD_MS || isNotes(receiver))
    );
}

/** mirrors ud/app/ui/components/partials/conversation/internal/delete-message-modal/helpers.ts
 * (deleteForEveryoneSupported). */
export function canDeleteForEveryone(
    receiver: ReceiverState,
    message: EditableMessage,
    deletesSupported: boolean,
    now: number,
): boolean {
    return (
        message.type !== 'deleted' &&
        message.direction === 'outbound' &&
        message.sentAt !== undefined &&
        deletesSupported &&
        (now - message.sentAt < DELETE_GRACE_PERIOD_MS || isNotes(receiver))
    );
}

/** mirrors RegularMessage.svelte (`enabledOptions.deleteMessage`): anything but a file still up- or downloading. */
export function canDeleteForMe(message: EditableMessage): boolean {
    return message.fileState !== 'syncing';
}

// mirrors ud/config/vite.config.ts (MAX_TEXT_MESSAGE_BYTES)
export const MAX_TEXT_MESSAGE_BYTES = 6000;

/**
 * mirrors ConversationView.svelte (handleClickSend) with getLongestValidMatchingGraphemeSequence: a text over
 * MAX_TEXT_MESSAGE_BYTES goes out as several messages, each the longest run of whole grapheme clusters (an emoji with
 * modifiers, a letter with its accents) that fits. Undefined if a single cluster is over the limit (Desktop then shows
 * "Could not send message").
 */
export function splitText(text: string, maxBytes = MAX_TEXT_MESSAGE_BYTES): string[] | undefined {
    const encoder = new TextEncoder();
    if (encoder.encode(text).byteLength <= maxBytes) {
        return [text];
    }
    const parts: string[] = [];
    let part = '';
    let partBytes = 0;
    for (const {segment} of new Intl.Segmenter('en', {granularity: 'grapheme'}).segment(text)) {
        const bytes = encoder.encode(segment).byteLength;
        if (bytes > maxBytes) {
            return undefined;
        }
        if (partBytes + bytes > maxBytes) {
            parts.push(part);
            part = '';
            partBytes = 0;
        }
        part += segment;
        partBytes += bytes;
    }
    parts.push(part);
    return parts;
}

/** Why a text or file can't be sent: for the app (`reason`) and the log (`message`). */
export interface Problem {
    readonly reason: ErrorReason;
    readonly message: string;
}

/** mirrors ConversationView.svelte (handleClickApplyEdit): texts can't become empty, captions can. Returns why not. */
export function editTextProblem(type: string, text: string, byteLength: number): Problem | undefined {
    if (type === 'text' && text.trim() === '') {
        return {reason: 'empty', message: 'A text message can not be empty'};
    }
    if (byteLength > MAX_TEXT_MESSAGE_BYTES) {
        return {reason: 'too-long', message: `The text is too long (at most ${MAX_TEXT_MESSAGE_BYTES} bytes)`};
    }
    return undefined;
}

// mirrors ud/config/vite.config.ts (MAX_FILE_MESSAGE_BYTES, MAX_FILE_MESSAGE_CAPTION_BYTES)
export const MAX_FILE_MESSAGE_BYTES = 100 * 1024 * 1024;
export const MAX_FILE_MESSAGE_CAPTION_BYTES = 6000;

/** mirrors ud/app/ui/modal/media-message/index.ts (isFileTooLarge, isCaptionTooLong). Returns why not. */
export function sendFileProblem(size: number, captionBytes: number): Problem | undefined {
    if (size === 0) {
        return {reason: 'empty', message: 'The file is empty'};
    }
    if (size > MAX_FILE_MESSAGE_BYTES) {
        return {reason: 'too-long', message: 'The file is too large (at most 100 MiB)'};
    }
    if (captionBytes > MAX_FILE_MESSAGE_CAPTION_BYTES) {
        return {reason: 'too-long', message: `The caption is too long (at most ${MAX_FILE_MESSAGE_CAPTION_BYTES} bytes)`};
    }
    return undefined;
}

/**
 * Upstream converts videos and audio with mediabunny before sending. Without WebCodecs (plain Node) it can still
 * repackage H.264/AAC videos, what the Jolla camera records, so videos go upstream's way (#38); for any other format
 * mediabunny drops the track and upstream sends a file. Audio needs an AAC or Opus encoder, which Node lacks, so it
 * goes as a file at once.
 */
export function mustSendAsFile(mediaType: string): boolean {
    return mediaType.startsWith('audio/');
}
