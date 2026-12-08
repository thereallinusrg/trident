// SPDX-License-Identifier: AGPL-3.0-only
// Messages and quotes as RPC v1 DTOs.
import {ImageRenderingType, MessageDirection} from '~/common/enum';
import type {MessageId} from '~/common/network/types';

import {
    type FileInfo,
    type Location,
    type Message as MessageDto,
    type MessageActions,
    type Quote,
} from '../../../rpc-schema/v1';

import {
    type ConversationContext,
    type ConversationStore,
    type MessageStore,
    openActionContext,
    type SessionContext,
} from '../context';
import {
    canDeleteForEveryone,
    canDeleteForMe,
    canEdit,
    canForward,
    canQuote,
    type EditableMessage,
    reactMode,
} from '../message-rules';
import {mentionsAsText} from '../text-html';
import {mentionsIn, textDisplay} from './text';

/** Desktop shortens quotes to 250 characters (RegularMessage.svelte, getTextContent). */
export const MAX_QUOTE_LENGTH = 250;

const FILE_MESSAGE_TYPES: ReadonlySet<string> = new Set(['file', 'image', 'video', 'audio']);

/**
 * A message as the endpoint delivers it. Checking `type` and `ctx` narrows it to upstream's own view and controller
 * types, so a member renamed upstream fails the typecheck instead of the call at runtime (#58).
 */
export type Message = ReturnType<MessageStore['get']>;

export type FileBasedMessage = Extract<Message, {type: 'file' | 'image' | 'video' | 'audio'}>;

export type FileMessageView = FileBasedMessage['view'];

/** Reactions and edits: every message has them except deleted ones. */
export type CommonMessageView = Partial<Exclude<Message, {type: 'deleted'}>['view']>;

export function isFileBased(message: Message): message is FileBasedMessage {
    return FILE_MESSAGE_TYPES.has(message.type);
}

export function commonView(message: Message): CommonMessageView {
    return message.type === 'deleted' ? {} : message.view;
}

export function fileInfo(view: FileMessageView): FileInfo {
    // Only some file types have these.
    const dimensions = 'dimensions' in view ? view.dimensions : undefined;
    const animated = 'animated' in view ? view.animated : undefined;
    const renderingType = 'renderingType' in view ? view.renderingType : undefined;
    const duration = 'duration' in view ? view.duration : undefined;
    return {
        mediaType: view.mediaType,
        ...(view.fileName !== undefined ? {name: view.fileName} : {}),
        size: view.fileSize,
        ...(dimensions !== undefined ? {width: dimensions.width, height: dimensions.height} : {}),
        ...(animated !== undefined ? {animated} : {}),
        ...(renderingType !== undefined ? {sticker: renderingType === ImageRenderingType.STICKER} : {}),
        ...(duration !== undefined ? {duration} : {}),
        hasThumbnail: view.thumbnailBlobId !== undefined || view.thumbnailFileData !== undefined,
        state: view.state,
    };
}

// Upstream's getTextForLocation (`ud/common/network/protocol/task/common/location.ts`), until DESK-248.
export const LOCATION_TEXT =
    /^📍 _Location:_ (.*)\nhttps:\/\/www\.openstreetmap\.org\/\?mlat=(-?[\d.]+)&mlon=(-?[\d.]+)&zoom=\d+$/u;

export function parseLocation(text: string): Location | undefined {
    const match = LOCATION_TEXT.exec(text);
    if (match === null) {
        return undefined;
    }
    const [, label = '', lat = '', lon = ''] = match;
    // Without a name or address, upstream puts the coordinates in the label.
    return {lat: Number(lat), lon: Number(lon), ...(label !== `${lat},${lon}` ? {label} : {})};
}

export function messageActions(context: ConversationContext, message: EditableMessage): MessageActions {
    const deleted = message.type === 'deleted';
    const now = Date.now();
    return {
        react: reactMode(context.receiver, message.direction, context.emojiReactions, deleted),
        quote: canQuote(context.receiver, deleted),
        forward: canForward(message.type, message.fileState),
        edit: canEdit(context.receiver, message, context.edits, now),
        deleteForEveryone: canDeleteForEveryone(context.receiver, message, context.deletes, now),
        deleteForMe: canDeleteForMe(message),
    };
}

/** The facts the edit and delete rules need about a message. */
export function editableMessage(store: MessageStore): EditableMessage {
    const message = store.get();
    const {ctx, type, view} = message;
    const sentAt = 'sentAt' in view ? view.sentAt : undefined;
    return {
        direction: ctx === MessageDirection.INBOUND ? 'inbound' : 'outbound',
        type,
        ...(sentAt !== undefined ? {sentAt: sentAt.getTime()} : {}),
        ...(isFileBased(message) ? {fileState: message.view.state} : {}),
    };
}

/** At most `max` characters (code points, so emojis aren't cut in half). */
export function shorten(text: string, max: number): string {
    const chars = [...text];
    return chars.length <= max ? text : chars.slice(0, max).join('');
}

/**
 * `context` defaults to the open conversation's (see `conversations.open`), so that every event about a message
 * of an open conversation carries `can`.
 */
export async function messageDto(
    ctx: SessionContext,
    store: MessageStore,
    conversationId: string,
    conversation: ConversationStore,
    context: ConversationContext | undefined = openActionContext(ctx, conversationId),
): Promise<MessageDto> {
    const message = store.get();
    const {view} = message;
    const common = commonView(message);
    const text = 'text' in view ? view.text : 'caption' in view ? view.caption : undefined;
    const location = message.type === 'text' && text !== undefined ? parseLocation(text) : undefined;
    const display = text !== undefined && location === undefined ? await textDisplay(ctx, text) : {};
    let directional: Partial<MessageDto>;
    if (message.ctx === MessageDirection.INBOUND) {
        const sender = await senderOf(ctx, store);
        directional = {
            direction: 'inbound',
            senderIdentity: sender.identity,
            ...(sender.name !== undefined ? {senderName: sender.name} : {}),
            ...(sender.color !== undefined ? {senderColor: sender.color} : {}),
        };
    } else {
        const status =
            view.readAt !== undefined
                ? 'read'
                : 'deliveredAt' in view && view.deliveredAt !== undefined
                  ? 'delivered'
                  : 'sentAt' in view && view.sentAt !== undefined
                    ? 'sent'
                    : 'pending';
        directional = {direction: 'outbound', status};
    }
    const file = isFileBased(message) ? fileInfo(message.view) : undefined;
    // Only text messages quote (upstream's CommonTextMessageView).
    const quotedMessageId = message.type === 'text' ? message.view.quotedMessageId : undefined;
    const quote = quotedMessageId !== undefined ? await quoteDto(ctx, conversation, quotedMessageId) : undefined;
    return {
        id: String(view.id),
        conversationId,
        type: message.type,
        ...(text !== undefined ? {text} : {}),
        ...display,
        createdAt: view.createdAt.toISOString(),
        ...directional,
        ...(file !== undefined ? {file} : {}),
        ...(location !== undefined ? {location} : {}),
        reactions: (common.reactions ?? []).map((reaction) => ({
            emoji: reaction.reaction,
            senderIdentity: reaction.senderIdentity,
            at: reaction.reactionAt.toISOString(),
        })),
        ...(quote !== undefined ? {quote} : {}),
        ...(common.lastEditedAt !== undefined
            ? {
                  editedAt: common.lastEditedAt.toISOString(),
                  history: (common.history ?? []).map((entry) => ({
                      editedAt: entry.editedAt.toISOString(),
                      text: entry.text,
                  })),
              }
            : {}),
        ...(context !== undefined ? {can: messageActions(context, editableMessage(store))} : {}),
    } as MessageDto;
}

/** The sender of a message: the contact for inbound messages, the user for outbound ones (no name). */
export async function senderOf(ctx: SessionContext, store: MessageStore): Promise<{identity: string; name?: string; color?: string}> {
    const message = store.get();
    if (message.ctx !== MessageDirection.INBOUND) {
        return {identity: ctx.identity()!};
    }
    const {view} = (await message.controller.sender()).get();
    // Desktop colors sender names with the contact's color (Sender.svelte, getMessageSenderData).
    return {identity: view.identity, name: view.displayName, color: view.color};
}

/** Like upstream's getMessageQuote (`ud/common/viewmodel/conversation/main/message/regular-message/store`). */
export async function quoteDto(ctx: SessionContext, conversation: ConversationStore, quotedMessageId: MessageId): Promise<Quote | 'not-found'> {
    const store = await conversation.get().controller.getMessage(quotedMessageId);
    if (store === undefined) {
        return 'not-found';
    }
    const {type, view} = store.get();
    const text =
        type === 'deleted' ? undefined : 'text' in view ? view.text : 'caption' in view ? view.caption : undefined;
    const sender = await senderOf(ctx, store);
    // Desktop's quotes show mentions by name, as plain text.
    const shown = text !== undefined ? mentionsAsText(text, await mentionsIn(ctx, text)) : undefined;
    return {
        id: String(view.id),
        type,
        senderIdentity: sender.identity,
        ...(sender.name !== undefined ? {senderName: sender.name} : {}),
        ...(shown !== undefined ? {text: shorten(shown, MAX_QUOTE_LENGTH)} : {}),
    };
}
