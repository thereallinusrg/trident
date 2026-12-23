// SPDX-License-Identifier: AGPL-3.0-only
// The `conversations.*` methods.
import * as v from '@badrap/valita';

import {ConversationVisibility} from '~/common/enum';

import type {Conversation as ConversationDto} from '../../../rpc-schema/v1';
import {
    CONVERSATION_PARAMS,
    getConversation,
    parseParams,
    type SessionContext,
} from '../context';
import {conversationDto} from '../dto/conversation';
import type {RpcHandlers} from '../rpc-server';
import {closeConversation, openConversation} from '../watch/open-conversations';
import {forwardTargets} from './forward';

const VISIBILITY_PARAMS = v.object({
    conversationId: v.string(),
    visibility: v.union(v.literal('show'), v.literal('pinned'), v.literal('archived')),
});

async function listConversations(ctx: SessionContext): Promise<ConversationDto[]> {
    const conversations = [...(await ctx.backend().model.conversations.getAll()).get()];
    const dtos = await Promise.all(conversations.map(async (conversation) => await conversationDto(ctx, conversation)));
    return dtos.sort((a, b) => (b.lastUpdate ?? '').localeCompare(a.lastUpdate ?? ''));
}

/** Like Desktop's `markAllMessagesAsRead` (`ud/common/viewmodel/conversation/main/controller`). */
async function markRead(ctx: SessionContext, conversationId: string): Promise<object> {
    const conversation = await getConversation(ctx, conversationId);
    await conversation.get().controller.read.fromLocal(new Date());
    return {};
}

/** Desktop's Pin / Archive (conversation-nav/helpers.ts); synced to the other devices. An archived chat comes
 *  back by itself with the next message (upstream's `_ensureConversationIsUnarchived`). */
async function setVisibility(ctx: SessionContext, params: {
    conversationId: string;
    visibility: 'show' | 'pinned' | 'archived';
}): Promise<object> {
    const conversation = await getConversation(ctx, params.conversationId);
    const visibilities: Record<typeof params.visibility, ConversationVisibility> = {
        show: ConversationVisibility.SHOW,
        pinned: ConversationVisibility.PINNED,
        archived: ConversationVisibility.ARCHIVED,
    };
    const visibility = visibilities[params.visibility];
    await conversation.get().controller.updateVisibility.fromLocal(visibility);
    return {};
}

/** Desktop's "Empty chat" (`ud/common/viewmodel/conversation/list/item/controller` `clear`): every message and status
 *  message, on this device only. */
async function emptyConversation(ctx: SessionContext, conversationId: string): Promise<object> {
    const {controller} = (await getConversation(ctx, conversationId)).get();
    await controller.removeAllStatusMessages.direct();
    await controller.removeAllMessages.direct();
    return {};
}

/** Desktop's "Delete chat" (same controller, `delete`): emptied, then without `lastUpdate`, which keeps it in the
 *  database but out of the chat list until the next message. On this device only. */
async function deleteConversation(ctx: SessionContext, conversationId: string): Promise<object> {
    await emptyConversation(ctx, conversationId);
    const {controller} = (await getConversation(ctx, conversationId)).get();
    await controller.update.direct({lastUpdate: undefined});
    return {};
}

export function conversationHandlers(ctx: SessionContext): Pick<RpcHandlers, 'conversations.list' | 'conversations.open' | 'conversations.close' | 'conversations.markRead' | 'conversations.setVisibility' | 'conversations.empty' | 'conversations.delete' | 'conversations.forwardTargets'> {
    return {
        'conversations.list': async () => await listConversations(ctx),
        'conversations.open': async (params) =>
            await openConversation(ctx, parseParams(CONVERSATION_PARAMS, params).conversationId),
        'conversations.close': (params) => closeConversation(ctx, parseParams(CONVERSATION_PARAMS, params).conversationId),
        'conversations.markRead': async (params) => await markRead(ctx, parseParams(CONVERSATION_PARAMS, params).conversationId),
        'conversations.setVisibility': async (params) => await setVisibility(ctx, parseParams(VISIBILITY_PARAMS, params)),
        'conversations.empty': async (params) =>
            await emptyConversation(ctx, parseParams(CONVERSATION_PARAMS, params).conversationId),
        'conversations.delete': async (params) =>
            await deleteConversation(ctx, parseParams(CONVERSATION_PARAMS, params).conversationId),
        'conversations.forwardTargets': async () => await forwardTargets(ctx),
    };
}
