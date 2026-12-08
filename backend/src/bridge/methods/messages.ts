// SPDX-License-Identifier: AGPL-3.0-only
// The `messages.*` methods.
import * as fs from 'node:fs';
import * as os from 'node:os';

import * as v from '@badrap/valita';
import {u64ToHexLe} from '@threema/ts-utils/number/u64-to-hex-le';

import {MessageDirection} from '~/common/enum';
import {ensureEmojiReaction, isIdentityString, type MessageId} from '~/common/network/types';
import {randomMessageId} from '~/common/network/protocol/utils';
import {isSingleUnicodeEmoji} from '~/common/utils/emoji';

import {ErrorCode, type Message as MessageDto, type MessageDetails} from '../../../rpc-schema/v1';
import {
    actionContext,
    conversationBundle,
    type ConversationStore,
    getConversation,
    getMessage,
    type MessageStore,
    parseParams,
    type SessionContext,
} from '../context';
import {pageEntries, serialized, storesOf, UnknownMessageError} from '../message-window';
import {commonView, editableMessage, fileInfo, isFileBased, messageDto} from '../dto/message';
import {locationText} from '../location';
import {
    canDeleteForEveryone,
    canDeleteForMe,
    canEdit,
    canQuote,
    editTextProblem,
    mustSendAsFile,
    reactionAction,
    reactMode,
    sendFileProblem,
    splitText,
} from '../message-rules';
import {RpcError, type RpcHandlers} from '../rpc-server';
import {outboxFile, sendablePath} from '../send-paths';
import {FORWARD_PARAMS, forward} from './forward';

const PAGE_PARAMS = v.object({
    conversationId: v.string(),
    before: v.string().optional(),
    limit: v.number().optional(),
});
const SEND_TEXT_PARAMS = v.object({
    conversationId: v.string(),
    text: v.string(),
    quotedMessageId: v.string().optional(),
});
const SEND_LOCATION_PARAMS = v.object({conversationId: v.string(), lat: v.number(), lon: v.number()});
const SEND_FILES_PARAMS = v.object({
    conversationId: v.string(),
    files: v.array(
        v.object({
            path: v.string(),
            mediaType: v.string(),
            fileName: v.string(),
            caption: v.string().optional(),
            sendAsFile: v.boolean().optional(),
            thumbnailPath: v.string().optional(),
            thumbnailMediaType: v.string().optional(),
            width: v.number().optional(),
            height: v.number().optional(),
        }),
    ),
});
type SendFilesParams = v.Infer<typeof SEND_FILES_PARAMS>;
const MESSAGE_PARAMS = v.object({conversationId: v.string(), messageId: v.string()});
const EDIT_PARAMS = v.object({conversationId: v.string(), messageId: v.string(), text: v.string()});
const DELETE_PARAMS = v.object({
    conversationId: v.string(),
    messageId: v.string(),
    forEveryone: v.boolean().optional(),
});
const REACT_PARAMS = v.object({
    conversationId: v.string(),
    messageId: v.string(),
    emoji: v.string(),
    withdraw: v.boolean().optional(),
});

async function pageMessages(ctx: SessionContext, params: {conversationId: string; before?: string; limit?: number}): Promise<MessageDto[]> {
    const conversation = await getConversation(ctx, params.conversationId);
    const limit = Math.max(1, Math.min(params.limit ?? 50, 500));
    let page: {store: MessageStore; id: string}[];
    try {
        page = await windowPage(ctx, params.conversationId, conversation, params.before, limit);
    } catch (error) {
        if (error instanceof RpcError) {
            throw error;
        }
        if (error instanceof UnknownMessageError) {
            throw new RpcError(ErrorCode.NOT_FOUND, error.message);
        }
        // The window is new (#57) and only testable on a linked phone; if it fails, load every message as before.
        ctx.log.warn('messages.page: the message window failed, loading every message:', error);
        page = await allMessagesPage(conversation, params.before, limit);
    }
    const context = await actionContext(ctx, params.conversationId, conversation);
    // One message the bridge can't convert must not hide the rest of the history: skip it and log why.
    const results = await Promise.allSettled(
        page.map(async ({store}) => await messageDto(ctx, store, params.conversationId, conversation, context)),
    );
    const messages: MessageDto[] = [];
    results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
            messages.push(result.value);
        } else {
            const message = page[index]?.store.get();
            ctx.log.error(
                `messages.page: skipping message ${page[index]?.id} (${message?.type}) in ${params.conversationId}:`,
                result.reason,
            );
        }
    });
    return messages;
}

/** The page from Desktop's message window around `before` (#57): only the messages near it are loaded. */
async function windowPage(
    ctx: SessionContext,
    conversationId: string,
    conversation: ConversationStore,
    before: string | undefined,
    limit: number,
): Promise<{store: MessageStore; id: string}[]> {
    // A message the conversation doesn't have never shows up in a window: fail at once rather than wait for it.
    if (
        before !== undefined &&
        (!/^\d+$/u.test(before) || !(await conversation.get().controller.hasMessage(BigInt(before) as MessageId)))
    ) {
        throw new RpcError(ErrorCode.NOT_FOUND, `Unknown message: ${before}`);
    }
    const bundle = await conversationBundle(ctx, conversation);
    const entries = await serialized(ctx, conversationId, async () => await pageEntries(bundle, before, limit));
    const stores = await storesOf(conversation, entries);
    return stores.map((store) => ({store, id: String(store.get().view.id)}));
}

/** The page from every message of the conversation: slow in long chats, but needs nothing from the view model. */
async function allMessagesPage(
    conversation: ConversationStore,
    before: string | undefined,
    limit: number,
): Promise<{store: MessageStore; id: string}[]> {
    const all = [...(await conversation.get().controller.getAllMessages()).get()]
        .map((store) => ({store, ordinal: store.get().view.ordinal, id: String(store.get().view.id)}))
        .sort((a, b) => a.ordinal - b.ordinal);
    let end = all.length;
    if (before !== undefined) {
        end = all.findIndex(({id}) => id === before);
        if (end === -1) {
            throw new RpcError(ErrorCode.NOT_FOUND, `Unknown message: ${before}`);
        }
    }
    return all.slice(Math.max(0, end - limit), end);
}

/** A position as text, the way Desktop sends one until upstream has location messages (DESK-248, #36). */
async function sendLocation(ctx: SessionContext, params: {
    conversationId: string;
    lat: number;
    lon: number;
}): Promise<{messageId: string}> {
    const {lat, lon} = params;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, 'Coordinates out of range');
    }
    const {messageId} = await sendText(ctx, {conversationId: params.conversationId, text: locationText(lat, lon)});
    return {messageId};
}

async function sendText(ctx: SessionContext, params: {
    conversationId: string;
    text: string;
    quotedMessageId?: string;
}): Promise<{messageId: string; messageIds: string[]}> {
    if (params.text.trim() === '') {
        throw new RpcError(ErrorCode.INVALID_PARAMS, 'Empty text', 'empty');
    }
    const parts = splitText(params.text);
    if (parts === undefined) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, 'The text can not be split into messages', 'too-long');
    }
    const conversation = await getConversation(ctx, params.conversationId);
    let quotedMessageId: MessageId | undefined;
    if (params.quotedMessageId !== undefined) {
        const quoted = (await getMessage(conversation, params.quotedMessageId)).get();
        const context = await actionContext(ctx, params.conversationId, conversation);
        if (!canQuote(context.receiver, quoted.type === 'deleted')) {
            throw new RpcError(ErrorCode.NOT_ALLOWED, 'This message can not be quoted');
        }
        quotedMessageId = quoted.view.id;
    }
    // What upstream's ConversationViewModelController.sendMessage does for text, minus the lost message ID. Like
    // Desktop, every part of a split text quotes the same message.
    const messageIds: string[] = [];
    for (const text of parts) {
        const id: MessageId = randomMessageId({randomBytes: (buffer) => crypto.getRandomValues(buffer)});
        await conversation.get().controller.addMessage.fromLocal({
            direction: MessageDirection.OUTBOUND,
            id,
            createdAt: new Date(),
            type: 'text',
            text,
            ...(quotedMessageId !== undefined ? {quotedMessageId} : {}),
        });
        messageIds.push(String(id));
    }
    return {messageId: messageIds[0] ?? '', messageIds};
}

/**
 * Like Desktop's media message dialog (`ud/app/ui/modal/media-message/`): one message per file, sent through
 * upstream's conversation view model, which builds the messages and uploads the blobs. The app scales images and
 * makes thumbnails (PLAN §5 risk 3). Files must be below the home directory but not Trident's own (#67); the
 * outbox's are deleted afterwards.
 */
async function sendFiles(ctx: SessionContext, params: SendFilesParams): Promise<object> {
    if (params.files.length === 0) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, 'No files');
    }
    const conversation = await getConversation(ctx, params.conversationId);
    fs.mkdirSync(ctx.outbox, {recursive: true, mode: 0o700});
    const dirs = {home: os.homedir(), forbidden: [ctx.appPath, ctx.media.dir], outbox: ctx.outbox};
    const readFile = (file: string): Uint8Array => {
        const sendable = sendablePath(file, dirs);
        if (!sendable.ok) {
            throw new RpcError(
                sendable.problem === 'not-found' ? ErrorCode.NOT_FOUND : ErrorCode.NOT_ALLOWED,
                sendable.message,
            );
        }
        return new Uint8Array(fs.readFileSync(sendable.real));
    };
    try {
        const files = params.files.map((file) => {
            const bytes = readFile(file.path);
            const caption = file.caption ?? '';
            const problem = sendFileProblem(bytes.byteLength, Buffer.byteLength(caption));
            if (problem !== undefined) {
                throw new RpcError(ErrorCode.INVALID_PARAMS, `${file.fileName}: ${problem.message}`, problem.reason);
            }
            const thumbnailBytes = file.thumbnailPath !== undefined ? readFile(file.thumbnailPath) : undefined;
            return {
                bytes,
                fileName: file.fileName,
                fileSize: bytes.byteLength,
                mediaType: file.mediaType,
                sendAsFile: file.sendAsFile === true || mustSendAsFile(file.mediaType),
                ...(caption !== '' ? {caption} : {}),
                ...(thumbnailBytes !== undefined
                    ? {thumbnailBytes, thumbnailMediaType: file.thumbnailMediaType ?? 'image/jpeg'}
                    : {}),
                ...(file.width !== undefined && file.height !== undefined
                    ? {dimensions: {width: file.width, height: file.height}}
                    : {}),
            };
        });
        // eslint-disable-next-line @typescript-eslint/await-thenable
        const lookup = await conversation.get().controller.receiverLookup;
        const bundle = await ctx.backend().viewModel.conversation(lookup);
        if (bundle === undefined) {
            throw new RpcError(ErrorCode.NOT_FOUND, 'The conversation is gone');
        }
        try {
            await bundle.viewModelController.sendMessage({type: 'files', files});
        } catch (error) {
            throw new RpcError(ErrorCode.BACKEND_ERROR, `Sending failed: ${String(error)}`);
        }
    } finally {
        for (const file of params.files) {
            for (const part of [file.path, file.thumbnailPath]) {
                const prepared = part !== undefined ? outboxFile(part, ctx.outbox) : undefined;
                if (prepared !== undefined) {
                    fs.rmSync(prepared, {force: true});
                }
            }
        }
    }
    return {};
}

/**
 * Tell the app about a message the user just changed. In an open conversation the watcher follows Desktop's message
 * window only (#57), so an older message the app paged to would otherwise keep its old state on screen.
 */
async function announce(ctx: SessionContext, conversationId: string, conversation: ConversationStore, messageId: string): Promise<void> {
    try {
        const store = await conversation.get().controller.getMessage(BigInt(messageId) as MessageId);
        if (store === undefined) {
            ctx.notify('messages.removed', {conversationId, messageId});
            return;
        }
        ctx.notify('messages.events', {message: await messageDto(ctx, store as MessageStore, conversationId, conversation)});
    } catch (error) {
        ctx.log.error(`Announcing message ${messageId} failed:`, error);
    }
}

/**
 * Like Desktop's reaction handling (MessageList.svelte, validateAndApplyLegacyOrEmojiReaction, and
 * ConversationRegularMessageViewModelController): emoji reactions, or 👍/👎 as agree/disagree.
 */
async function react(ctx: SessionContext, params: {
    conversationId: string;
    messageId: string;
    emoji: string;
    withdraw?: boolean;
}): Promise<object> {
    if (!isSingleUnicodeEmoji(params.emoji)) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, `Not a single emoji: ${params.emoji}`);
    }
    const conversation = await getConversation(ctx, params.conversationId);
    const message = (await getMessage(conversation, params.messageId)).get();
    const context = await actionContext(ctx, params.conversationId, conversation);
    const direction = message.ctx === MessageDirection.INBOUND ? 'inbound' : 'outbound';
    const mode = reactMode(context.receiver, direction, context.emojiReactions, message.type === 'deleted');
    const action = reactionAction(mode, params.emoji, params.withdraw ?? false);
    if (action.type === 'refused' || message.type === 'deleted') {
        throw new RpcError(
            ErrorCode.NOT_ALLOWED,
            action.type === 'refused' ? action.reason : 'This message can not be reacted to',
            action.type === 'refused' ? action.errorReason : undefined,
        );
    }
    const controller = message.controller;
    switch (action.type) {
        case 'add':
            await controller.addReaction.fromLocal(ensureEmojiReaction(action.emoji), new Date());
            break;
        case 'withdraw':
            await controller.withdrawReaction.fromLocal(ensureEmojiReaction(action.emoji));
            break;
        case 'legacy':
            await controller.withdrawReaction.direct(ensureEmojiReaction(action.opposite), ctx.identity()!);
            await controller.addReaction.fromLocal(ensureEmojiReaction(action.emoji), new Date());
            break;
        default:
            break;
    }
    await announce(ctx, params.conversationId, conversation, params.messageId);
    return {};
}

/** Like Desktop's edit (ConversationRegularMessageViewModelController.edit): new text or caption, synced. */
async function edit(ctx: SessionContext, params: {conversationId: string; messageId: string; text: string}): Promise<object> {
    const conversation = await getConversation(ctx, params.conversationId);
    const store = await getMessage(conversation, params.messageId);
    const message = store.get();
    const context = await actionContext(ctx, params.conversationId, conversation);
    if (!canEdit(context.receiver, editableMessage(store), context.edits, Date.now())) {
        throw new RpcError(ErrorCode.NOT_ALLOWED, 'This message can not be edited (any more)');
    }
    const problem = editTextProblem(message.type, params.text, Buffer.byteLength(params.text));
    if (problem !== undefined) {
        throw new RpcError(ErrorCode.INVALID_PARAMS, problem.message, problem.reason);
    }
    // canEdit allows only the user's own messages, which are never deleted ones; this narrows the controller.
    if (message.ctx !== MessageDirection.OUTBOUND || message.type === 'deleted') {
        throw new RpcError(ErrorCode.NOT_ALLOWED, 'This message can not be edited');
    }
    await message.controller.editMessage.fromLocal({newText: params.text, lastEditedAt: new Date()});
    await announce(ctx, params.conversationId, conversation, params.messageId);
    return {};
}

/**
 * Desktop's DeleteMessageModal: "Delete from This Device" removes the message here only (the phone keeps it);
 * "Delete for Everyone" replaces it with "deleted" everywhere.
 */
async function deleteMessage(ctx: SessionContext, params: {conversationId: string; messageId: string; forEveryone?: boolean}): Promise<object> {
    const conversation = await getConversation(ctx, params.conversationId);
    const store = await getMessage(conversation, params.messageId);
    const message = editableMessage(store);
    const id = store.get().view.id;
    const {controller} = conversation.get();
    if (params.forEveryone === true) {
        const context = await actionContext(ctx, params.conversationId, conversation);
        if (!canDeleteForEveryone(context.receiver, message, context.deletes, Date.now())) {
            throw new RpcError(ErrorCode.NOT_ALLOWED, 'This message can not be deleted for everyone (any more)');
        }
        await controller.markMessageAsDeleted.fromLocal(id, new Date());
    } else {
        if (!canDeleteForMe(message)) {
            throw new RpcError(ErrorCode.NOT_ALLOWED, 'The file is still being transferred');
        }
        await controller.removeMessage.direct(id);
    }
    // Also for a conversation that isn't open (no watcher sees it then), or a message outside the window.
    await announce(ctx, params.conversationId, conversation, params.messageId);
    return {};
}

/** Desktop's MessageDetailsModal, plus reactions with names (PLAN §4 task 23). */
async function details(ctx: SessionContext, params: {conversationId: string; messageId: string}): Promise<MessageDetails> {
    const backend = ctx.backend();
    const conversation = await getConversation(ctx, params.conversationId);
    const store = await getMessage(conversation, params.messageId);
    const message = store.get();
    const view = message.view as typeof message.view & {
        readonly receivedAt?: Date;
        readonly sentAt?: Date;
        readonly deliveredAt?: Date;
        readonly deletedAt?: Date;
    };
    const common = commonView(message);
    const text = 'text' in view ? view.text : 'caption' in view ? view.caption : undefined;
    const iso = (key: string, date: Date | undefined): Record<string, string> =>
        date !== undefined ? {[key]: date.toISOString()} : {};
    const names = new Map<string, string | undefined>();
    const reactions = [];
    for (const reaction of common.reactions ?? []) {
        const identity = reaction.senderIdentity;
        if (!names.has(identity)) {
            const contact =
                identity === ctx.identity() || !isIdentityString(identity)
                    ? undefined
                    : await backend.model.contacts.getByIdentity(identity);
            names.set(identity, contact?.get().view.displayName);
        }
        const senderName = names.get(identity);
        reactions.push({
            emoji: reaction.reaction,
            senderIdentity: identity,
            at: reaction.reactionAt.toISOString(),
            ...(senderName !== undefined ? {senderName} : {}),
        });
    }
    return {
        id: String(view.id),
        idHex: u64ToHexLe(view.id),
        type: message.type,
        direction: message.ctx === MessageDirection.INBOUND ? 'inbound' : 'outbound',
        createdAt: view.createdAt.toISOString(),
        ...iso('receivedAt', view.receivedAt),
        ...iso('sentAt', view.sentAt),
        ...iso('deliveredAt', view.deliveredAt),
        ...iso('readAt', view.readAt),
        ...iso('editedAt', common.lastEditedAt),
        ...iso('deletedAt', view.deletedAt),
        ...(text !== undefined ? {text} : {}),
        history: (common.history ?? []).map((entry) => ({editedAt: entry.editedAt.toISOString(), text: entry.text})),
        reactions,
        ...(isFileBased(message) ? {file: fileInfo(message.view)} : {}),
    };
}
export function messageHandlers(
    ctx: SessionContext,
): Pick<
    RpcHandlers,
    | 'messages.page'
    | 'messages.sendText'
    | 'messages.sendLocation'
    | 'messages.react'
    | 'messages.sendFiles'
    | 'messages.forward'
    | 'messages.edit'
    | 'messages.details'
    | 'messages.delete'
> {
    return {
        'messages.page': async (params) => await pageMessages(ctx, parseParams(PAGE_PARAMS, params)),
        'messages.sendText': async (params) => await sendText(ctx, parseParams(SEND_TEXT_PARAMS, params)),
        'messages.sendLocation': async (params) => await sendLocation(ctx, parseParams(SEND_LOCATION_PARAMS, params)),
        'messages.react': async (params) => await react(ctx, parseParams(REACT_PARAMS, params)),
        'messages.sendFiles': async (params) => await sendFiles(ctx, parseParams(SEND_FILES_PARAMS, params)),
        'messages.forward': async (params) => await forward(ctx, parseParams(FORWARD_PARAMS, params)),
        'messages.edit': async (params) => await edit(ctx, parseParams(EDIT_PARAMS, params)),
        'messages.details': async (params) => await details(ctx, parseParams(MESSAGE_PARAMS, params)),
        'messages.delete': async (params) => await deleteMessage(ctx, parseParams(DELETE_PARAMS, params)),
    };
}
